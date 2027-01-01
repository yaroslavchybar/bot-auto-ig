import { connectionStatus } from './accountConnection'
import { setProfilePaused } from './profilePause'
import { v } from "convex/values";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { dayKey } from './routinePolicy'
import { requireServerBridgeAuth } from "./serverBridgeAuth";
import { isRetryableRoutineIssue, isRoutineLoginIssue, ROUTINE_RETRY_MS, routineRetryState,
} from './routineErrors';

const progress = (ctx: QueryCtx, profileId: Id<"profiles">) =>
  ctx.db
    .query("accountProgress")
    .withIndex("by_profile", (q) => q.eq("profileId", profileId))
    .unique();

export function kyivDateKey(timestamp: number): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv',
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(timestamp);
  const get = (kind: string) => parts.find((part) => part.type === kind)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export async function assertAssignments(
  ctx: QueryCtx,
  candidate?: Doc<"automations">) {
  const automations = (await ctx.db.query("automations").collect()).filter(
    (a) => a._id !== candidate?._id,
  );
  if (candidate) automations.push(candidate);
  const owners = new Map<Id<'models'>, string>()
  for (const automation of automations) {
    if (automation.isActive === false) continue
    for (const modelId of new Set(automation.modelIds ?? [])) {
      const previous = owners.get(modelId)
      if (previous !== undefined) {
        const profile = await ctx.db.query('profiles').withIndex('by_model', q => q.eq('modelId', modelId)).first()
        if (profile) throw new Error(`${profile.name} belongs to multiple enabled automations: ${previous}, ${automation.name}`)
      }
      owners.set(modelId, automation.name)
    }
  }
}

async function ensureProgress(ctx: MutationCtx, profileId: Id<"profiles">) {
  const existing = await progress(ctx, profileId);
  if (existing) return existing;
  if (!await ctx.db.get(profileId)) throw new Error('Profile not found');
  const id = await ctx.db.insert("accountProgress", {
    profileId,
    activeDays: 0,
    nextRunAt: 0,
    updatedAt: Date.now(),
  });
  return (await ctx.db.get(id))!;
}

async function eligibility(
  ctx: QueryCtx,
  automationId: Id<"automations">,
  profileId: Id<"profiles">,
) {
  const a = await ctx.db.get(automationId),
    p = await ctx.db.get(profileId),
    savedState = await progress(ctx, profileId);
  const state = savedState ? { ...savedState, ...routineRetryState(savedState) } : null;
  if (
    !a?.routine ||
    !a.isActive ||
    !p ||
    p.paused ||
    p.status === "deleting" ||
    p.pendingRenameFrom
  )
    return null;
  const account = p.igAccountId ? await ctx.db.get(p.igAccountId) : null;
  const igAccount = account ? { ...account, status: connectionStatus(account, p) } : null;
  const warmup = await ctx.db.query('warmupStates').withIndex('by_profile', (q) => q.eq('profileId', profileId)).unique();
  if (p.igAccountId && (igAccount?.status !== 'connected' ||
    (account?.status === 'assigned' && !account.browserLoggedInAt)))
    return null;
  if (!(a.modelIds ?? []).some((id) => p.modelId === id))
    return null;
  const matches = (await ctx.db.query("automations").collect()).filter(
    (other) =>
      other.isActive !== false &&
      (other.modelIds ?? []).some((id) => p.modelId === id),
  );
  if (matches.length !== 1 || !p.igLoggedIn || state?.issue)
    return null;
  return {
    state,
    automation: a,
    igAccount,
    warmup,
  };
}

export const setAccount = mutation({
  args: {
    profileId: v.id("profiles"),
    paused: v.optional(v.boolean()),
    clearIssue: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.profileId)))
      throw new Error("Profile not found");
    const state = await ensureProgress(ctx, args.profileId);
    if (args.paused !== undefined) await setProfilePaused(ctx, args.profileId, args.paused)
    await ctx.db.patch(state._id, {
      ...(args.clearIssue ? { issue: undefined } : {}),
      updatedAt: Date.now(),
    });
  },
});

export const access = query({
  args: {
    bridgeToken: v.string(),
    automationId: v.id("automations"),
    profileId: v.id("profiles"),
  },
  handler: async (ctx, args) => {
    requireServerBridgeAuth(args.bridgeToken);
    return Boolean(await eligibility(ctx, args.automationId, args.profileId));
  },
});

async function accountSummary(ctx: QueryCtx, p: Doc<'profiles'>) {
  const savedState = await progress(ctx, p._id);
  const state = savedState ? { ...savedState, ...routineRetryState(savedState) } : null;
  const igAccount = p.igAccountId ? await ctx.db.get(p.igAccountId) : null;
  const date = dayKey();
  const warmup = await ctx.db.query('warmupStates').withIndex('by_profile', q => q.eq('profileId', p._id)).unique();
  return {
    profileId: p._id, name: p.name,
    paused: p.paused === true, issue: state?.issue,
    stage: !p.igLoggedIn ? 'Not logged in'
      : igAccount?.browserLoggedInAt && kyivDateKey(Date.now()) <= kyivDateKey(igAccount.browserLoggedInAt)
        ? 'Browser logged in' : (warmup?.day ?? 0) < 8 ? 'Warm-up' : 'Maintenance',
    activeDays: state?.activeDays ?? 0,
    budgetExhausted: warmup?.date === date && (warmup.minutesUsedToday ?? 0) >= warmup.todayMinutes,
    dailyBudget: warmup?.date === date ? {
      date,
      total: warmup.todayMinutes,
      remaining: Math.max(0, warmup.todayMinutes - (warmup.minutesUsedToday ?? 0)),
      running: Boolean(warmup.activeRun),
    } : null,
    nextRunAt: Math.max(state?.nextRunAt ?? 0, warmup?.nextRunAt ?? 0),
  };
}

export const profileDetails = query({
  args: { profileId: v.id('profiles') },
  handler: async (ctx, { profileId }) => {
    const profile = await ctx.db.get(profileId);
    if (!profile) return null;
    const assigned = (await ctx.db.query('automations').collect()).filter(a =>
      a.routine && (a.modelIds ?? []).some(id => profile.modelId === id));
    const automation = assigned.find(a => a.isActive !== false) ?? assigned[0] ?? null;
    const setup = (await ctx.db.query('modelSetupStates').withIndex('by_profile', q => q.eq('profileId', profileId)).collect())
      .find(row => profile.modelId === row.modelId) ?? null;
    const modelId = profile.modelId;
    const model = modelId ? await ctx.db.get(modelId) : null;
    return {
      ...await accountSummary(ctx, profile),
      browserStatus: profile.inUse ? 'Active' : profile.status ?? 'idle',
      igLoggedIn: profile.igLoggedIn === true,
      changing: profile.status === 'deleting' || Boolean(profile.pendingRenameFrom),
      model: model ? { name: model.name } : null,
      automation: automation ? { name: automation.name, enabled: automation.isActive !== false, status: automation.status } : null,
      setup: setup ? {
        usernameDone: setup.usernameDone, fullNameDone: setup.fullNameDone, avatarDone: setup.avatarDone,
        postsDone: setup.postSourceIds.length, postTarget: setup.postTarget,
        pending: setup.pending, error: setup.error,
      } : null,
    };
  },
});

export const accounts = query({
  args: { automationId: v.id("automations") },
  handler: async (ctx, { automationId }) => {
    const a = await ctx.db.get(automationId);
    if (!a) return [];
    const profiles = (await ctx.db.query("profiles").collect()).filter((p) =>
      (a.modelIds ?? []).some((id) => p.modelId === id),
    );
    return Promise.all(profiles.map(p => accountSummary(ctx, p)));
  },
});

export const ready = internalQuery({
  args: {
    automationId: v.id("automations"),
    profileId: v.id("profiles"),
    checkpoint: v.optional(v.boolean()),
    now: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const result = await eligibility(ctx, args.automationId, args.profileId);
    if (!result) return false;
    const now = args.now ?? Date.now();
    if (result.igAccount?.browserLoggedInAt &&
      kyivDateKey(now) <= kyivDateKey(result.igAccount.browserLoggedInAt)) return false;
    if (args.checkpoint) return true;
    if (result.automation.routine?.activity.warmup_enabled === false) return (result.state?.nextRunAt ?? 0) <= now;
    const date = dayKey(now);
    const warmup = result.warmup;
    return (
      (result.state?.nextRunAt ?? 0) <= now &&
      (warmup?.nextRunAt ?? 0) <= now &&
      (!warmup ||
        warmup.date !== date ||
        (!warmup.activeRun &&
          (warmup.minutesUsedToday ?? 0) < warmup.todayMinutes))
    );
  },
});

export const recordSession = internalMutation({
  args: {
    automationId: v.id("automations"),
    profileId: v.id("profiles"),
    activityCompleted: v.boolean(),
    issue: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const a = await ctx.db.get(args.automationId);
    if (!a?.routine || !(await ctx.db.get(args.profileId))) return;
    const state = await ensureProgress(ctx, args.profileId);
    const warmup = await ctx.db
      .query("warmupStates")
      .withIndex("by_profile", (q) => q.eq("profileId", args.profileId))
      .unique();
    const date = warmup?.date ?? dayKey();
    const dailyCompleted =
      args.activityCompleted &&
      !!warmup &&
      (warmup.minutesUsedToday ?? 0) >= warmup.todayMinutes;
    const now = Date.now();
    const retryable = isRetryableRoutineIssue(args.issue);
    const issue = state.issue && !isRetryableRoutineIssue(state.issue)
      ? state.issue : retryable ? undefined : args.issue;
    await ctx.db.patch(state._id, {
      activeDays:
        state.activeDays +
        (dailyCompleted && state.lastActivityDate !== date ? 1 : 0),
      ...(dailyCompleted ? { lastActivityDate: date } : {}),
      issue,
      nextRunAt: Math.ceil(retryable
        ? Math.max(state.nextRunAt, warmup?.nextRunAt ?? 0, now + ROUTINE_RETRY_MS)
        : (a.routine.activity.warmup_enabled === false ? now + 60 * 60_000 : warmup?.nextRunAt ?? now + 60 * 60_000),
      ),
      updatedAt: now,
    });
    if (isRoutineLoginIssue(args.issue)) {
      await ctx.db.patch(args.profileId, { igLoggedIn: false });
    }
  },
})