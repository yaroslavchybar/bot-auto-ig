import { afterEach, expect, test, vi } from 'vite-plus/test';
import { api, internal } from '../../convex/_generated/api';
import { defaultRoutine, dayKey, validateRoutine } from '../../convex/routinePolicy';
import { ROUTINE_RETRY_MS } from '../../convex/routineErrors';
import { advanceTestClock, createConvexTest, seedModel, seedProfile } from './helpers';
import type { Doc } from '../../convex/_generated/dataModel';
import type { MutationCtx } from '../../convex/_generated/server';
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test('routine settings accept plain-English topic descriptions up to 1,000 characters', () => {
  expect(() => validateRoutine({ ...defaultRoutine, activity: { warmup_topics: 'x'.repeat(1000) } })).not.toThrow();
  expect(() => validateRoutine({ ...defaultRoutine, activity: { warmup_topics: 'x'.repeat(1001) } })).toThrow('Invalid activity setting');
});

async function setup() {
  const t = createConvexTest();
  const list = (await seedModel(t))!,
    profile = (await seedProfile(t))!;
  await t.mutation(api.profiles.mutations.bulkAddToModel, {
    profileIds: [profile._id],
    modelId: list._id, });
  const automation = (await t.mutation(api.automations.mutations.create, {
    name: "Daily",
    modelIds: [list._id],
    routine: defaultRoutine, }))!;
  await t.mutation(api.automations.mutations.setActive, {
    id: automation._id,
    isActive: true, });
  const args = { automationId: automation._id, profileId: profile._id };
  await t.run(ctx => putWarmup(ctx, { profileId: profile._id, day: 8, date: dayKey(), runsToday: 1,
    todayMinutes: 30, minutesUsedToday: 0, }));
  await t.run(async ctx => {
    await ctx.db.insert('accountProgress', {
      profileId: profile._id, activeDays: 0,
      nextRunAt: 0, updatedAt: Date.now(),
    });
  });
  const loggedIn = async () => {
    await t.mutation(api.profiles.mutations.setIgState, {
      profileId: profile._id,
      igLoggedIn: true, });
  };
  return { t, list, profile, automation, args, loggedIn };
}

async function putWarmup(ctx: MutationCtx, value: Omit<Doc<'warmupStates'>, '_id' | '_creationTime'>) {
  const existing = await ctx.db.query('warmupStates').withIndex('by_profile', q => q.eq('profileId', value.profileId)).unique();
  if (existing) { await ctx.db.patch(existing._id, value); return existing._id; }
  return ctx.db.insert('warmupStates', value);
}

test('browser login starts warmup the next Kyiv day and maintenance after seven warmup days', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-26T20:30:00Z'));
  const { t, profile, args } = await setup();
  const accountId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('igAccounts', {
      ciphertext: 'encrypted', usernameHash: 'account-for-routine', status: 'assigned',
      profileId: profile._id, createdAt: Date.now(), });
    const warmup=(await ctx.db.query('warmupStates').unique())!;await ctx.db.patch(warmup._id,{day:2});
    await ctx.db.patch(profile._id, { igAccountId: id, igLoggedIn: true });
    return id;
  });
  expect(await t.query(internal.routines.ready, { ...args, checkpoint: true })).toBe(false);
  await t.run((ctx) => ctx.db.patch(accountId, { browserLoggedInAt: Date.now() }));
  expect(await t.query(internal.routines.ready, args)).toBe(false);
  expect(await t.query(internal.routines.ready, { ...args, checkpoint: true })).toBe(false);
  expect((await t.query(api.routines.accounts, { automationId: args.automationId }))[0]?.stage)
    .toBe('Browser logged in');

  vi.setSystemTime(new Date('2026-09-26T21:30:00Z'));
  expect(await t.query(internal.routines.ready, args)).toBe(true);
  expect(await t.query(internal.routines.ready, { ...args, checkpoint: true })).toBe(true);
  expect((await t.query(api.routines.accounts, { automationId: args.automationId }))[0])
    .toMatchObject({ stage: 'Warm-up' });

  const session = await t.mutation(internal.warmup.mutations.beginRunInternal, {
    profileId: profile._id, automationId: String(args.automationId), runId: 'day-two',
    minMinutes: 30, maxMinutes: 60, sessionMinMinutes: 5, sessionMaxMinutes: 10,
    restMinMinutes: 60, restMaxMinutes: 120, });
  expect(session.minutes).toBeGreaterThanOrEqual(5);
  expect(session.minutes).toBeLessThanOrEqual(10);
  expect(session.remainingMinutes).toBeGreaterThanOrEqual(30);
  await t.run(async ctx=>{const warmup=(await ctx.db.query('warmupStates').unique())!;await ctx.db.patch(warmup._id,{day:8});});
  expect(await t.query(internal.routines.ready, { ...args, checkpoint: true })).toBe(true);
  expect((await t.query(api.routines.accounts, { automationId: args.automationId }))[0].stage).toBe('Maintenance');
});

test('a copied model automation needs a different model before enabling', async () => {
  const { t, automation, list } = await setup();
  const copy = await t.mutation(api.automations.mutations.duplicate, { id: automation._id });
  expect(copy?.modelIds).toEqual([]);
  await expect(t.mutation(api.automations.mutations.setActive, {
    id: copy!._id, isActive: true, })).rejects.toThrow('Select exactly one model');
  const other = (await seedModel(t, 'Other model'))!;
  await expect(t.mutation(api.automations.mutations.update, {
    id: copy!._id, modelIds: [list._id, other._id], })).rejects.toThrow('Select exactly one model');
  await t.mutation(api.automations.mutations.update, { id: copy!._id, modelIds: [other._id] });
  expect((await t.mutation(api.automations.mutations.setActive, {
    id: copy!._id, isActive: true, }))?.isActive).toBe(true);
});

test("one automation owns each model; moving a profile changes its automation", async () => {
  const { t, list, profile } = await setup();
  const secondList = (await seedModel(t, "Second"))!;
  await expect(t.mutation(api.automations.mutations.create, {
    name: "Duplicate model", modelIds: [list._id], routine: defaultRoutine, })).rejects.toThrow('already has an automation');
  const second = (await t.mutation(api.automations.mutations.create, {
    name: "Second",
    modelIds: [secondList._id],
    routine: defaultRoutine, }))!;
  await expect(t.mutation(api.automations.mutations.update, {
    id: second._id, modelIds: [list._id], })).rejects.toThrow('already has an automation');
  await t.mutation(api.automations.mutations.setActive, {
    id: second._id,
    isActive: true, });
  await t.mutation(api.profiles.mutations.bulkAddToModel, {
    profileIds: [profile._id],
    modelId: secondList._id, });
  const moved = await t.run(async (ctx) => ctx.db.get(profile._id));
  expect(moved?.modelId).toBe(secondList._id);
});

test('moving between models preserves account progress and warm-up budgets', async () => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-10-11T10:00:00Z'));
  const { t, args, profile, list, automation, loggedIn } = await setup();
  await loggedIn();
  const restUntil = Date.now() + 60 * 60_000;
  const ids = await t.run(async ctx => {
    const progress = (await ctx.db.query('accountProgress').withIndex('by_profile', q => q.eq('profileId', profile._id)).unique())!;
    await ctx.db.patch(progress._id, { activeDays: 18, nextRunAt: restUntil });
    const warmup = await putWarmup(ctx, {
      profileId: profile._id, day: 18, date: dayKey(), runsToday: 2,
      todayMinutes: 30, minutesUsedToday: 12, nextRunAt: restUntil,
      recentRunIds: ['completed-run'], lastAutomationId: automation._id, });
    return { progress: progress._id, warmup };
  });
  const snapshot = () => t.run(async ctx => ({
    progress: await ctx.db.get(ids.progress), warmup: await ctx.db.get(ids.warmup) }));
  const before = await snapshot();
  const destination = (await seedModel(t, 'Destination model'))!;
  const next = (await t.mutation(api.automations.mutations.create, {
    name: 'Destination automation', modelIds: [destination._id], routine: automation.routine, }))!;
  await t.mutation(api.automations.mutations.setActive, { id: next._id, isActive: true });
  await t.mutation(api.profiles.mutations.bulkRemoveFromModel, { profileIds: [profile._id], modelId: list._id });
  expect(await snapshot()).toEqual(before);
  await t.mutation(api.profiles.mutations.bulkAddToModel, { profileIds: [profile._id], modelId: destination._id });
  await t.mutation(internal.modelSetup.modelSetupEnrollInternal, { profileId: profile._id, modelId: destination._id, startedAt: Date.now() });
  expect(await snapshot()).toEqual(before);
  await loggedIn();
  const nextArgs = { ...args, automationId: next._id };
  expect((await t.query(api.routines.accounts, { automationId: next._id }))[0]).toMatchObject({ activeDays: 18, nextRunAt: restUntil });
  expect(await t.query(internal.routines.ready, nextArgs)).toBe(false);
  expect(await t.mutation(internal.warmup.mutations.beginRunInternal, {
    profileId: profile._id, automationId: next._id, runId: 'destination-run', minMinutes: 30, maxMinutes: 30,
    sessionMinMinutes: 5, sessionMaxMinutes: 5, restMinMinutes: 60, restMaxMinutes: 60, })).toEqual({ date: dayKey(), minutes: 0 });
  expect(await snapshot()).toEqual(before);
});

test('session progress preserves fractional stored rest deadlines as integer milliseconds', async () => {
  const { t, args, profile } = await setup();
  const nextRunAt = Date.now() + 60_000.25;
  await t.run(ctx => putWarmup(ctx, {
    profileId: profile._id, day: 1, date: dayKey(), runsToday: 1,
    todayMinutes: 30, minutesUsedToday: 5, nextRunAt, }));
  await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false });
  const state = await t.run(ctx => ctx.db.query('accountProgress').withIndex('by_profile', q => q.eq('profileId', profile._id)).unique());
  expect(state?.nextRunAt).toBe(Math.ceil(nextRunAt));
});

test.each([
  'goto: Timeout 45000ms exceeded.',
  'Network timeout',
  'page.goto: net::ERR_PROXY_CONNECTION_FAILED',
  'page.goto: net::ERR_PROXY_CONNECTION_FAILED at https://www.instagram.com/accounts/login/',
  'goto: Timeout 45000ms exceeded.\nCall log:\n  - navigating to "https://www.instagram.com/accounts/login/", waiting until "domcontentloaded"',
  'page.goto: net::ERR_CONNECTION_RESET',
  'fetch failed',
  'Element "<ElementHandle>" failed visible check: element is not visible',
  'Element "<ElementHandle>" failed attached check: element not found in DOM',
  'Element "<ElementHandle>" failed pointer_events check: element is covered by <div>',
  'elementHandle.click: Element is not attached to the DOM',
  'locator.click: <div id="overlay"> intercepts pointer events',
  'Element is not attached to the DOM',
  'Action target is detached or missing',
])('transient session failure retries after a cooldown: %s', async issue => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-10-10T10:00:00Z'));
    const { t, args, profile, loggedIn } = await setup();
    await loggedIn();
    await t.run(ctx => putWarmup(ctx, {
      profileId: profile._id, day: 16, date: '2026-10-08', runsToday: 3,
      todayMinutes: 25, minutesUsedToday: 25, nextRunAt: Date.now() - 60_000, }));
    const retryAt = await advanceTestClock(t) + ROUTINE_RETRY_MS;
    await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false, issue });
    const row = (await t.query(api.routines.accounts, { automationId: args.automationId }))[0];
    expect(row.issue).toBeUndefined();
    expect(row.nextRunAt).toBe(retryAt);
    expect(await t.query(internal.routines.ready, args)).toBe(false);
    vi.setSystemTime(retryAt - 1);
    expect(await t.query(internal.routines.ready, args)).toBe(false);
    vi.setSystemTime(retryAt);
    expect(await t.query(internal.routines.ready, args)).toBe(true);
    expect((await t.run(ctx => ctx.db.get(profile._id)))?.igLoggedIn).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

test('retry cooldown preserves a longer rest and resets after another failure', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-10-10T10:00:00Z'));
    const { t, args, profile, loggedIn } = await setup();
    await loggedIn();
    const restAt = Date.now() + 60 * 60_000;
    await t.run(ctx => putWarmup(ctx, {
      profileId: profile._id, day: 1, date: dayKey(), runsToday: 1,
      todayMinutes: 25, minutesUsedToday: 5, nextRunAt: restAt, }));
    await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false, issue: 'Network timeout' });
    expect((await t.query(api.routines.accounts, { automationId: args.automationId }))[0].nextRunAt).toBe(restAt);
    vi.setSystemTime(restAt);
    await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false, issue: 'Network timeout' });
    expect((await t.query(api.routines.accounts, { automationId: args.automationId }))[0].nextRunAt).toBe(restAt + ROUTINE_RETRY_MS);
  } finally {
    vi.useRealTimers();
  }
});

test.each(['goto: Timeout 45000ms exceeded.',
  'Element "<ElementHandle>" failed visible check: element is not visible',
  'Element "<ElementHandle>" failed attached check: element not found in DOM',
  'Element "<ElementHandle>" failed pointer_events check: element is covered by <div>',
  'Browser worker stopped', 'Rust disconnected before granting the resource',
  'Rust resource connection failed', 'Display startup failed: Display process exited during startup (exit status: 1)'])(
  'saved navigation failures recover through HTTP readiness and runtime snapshots: %s', async issue => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-10-10T10:00:00Z'));
    vi.stubGlobal('process', { env: { INTERNAL_API_KEY: 'bridge-secret' } });
    const { t, args, profile, list, loggedIn } = await setup();
    await loggedIn();
    const retryAt = await advanceTestClock(t) + ROUTINE_RETRY_MS;
    await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false });
    await t.run(async ctx => {
      const state = (await ctx.db.query('accountProgress').withIndex('by_profile', q => q.eq('profileId', profile._id)).unique())!;
      await ctx.db.patch(state._id, { issue, nextRunAt: Date.now() - 60_000 });
    });
    const snapshot = await t.query(api.automations.queries.runtimeSnapshot, {
      bridgeToken: 'bridge-secret', id: args.automationId, modelIds: [String(list._id)], });
    expect(snapshot?.progress?.[0]).toMatchObject({ nextRunAt: retryAt });
    expect(snapshot?.progress?.[0].issue).toBeUndefined();
    expect(await t.query(internal.routines.ready, args)).toBe(false);
    vi.setSystemTime(retryAt);
    expect(await t.query(internal.routines.ready, args)).toBe(true);
    await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false });
    const saved = await t.run(ctx => ctx.db.query('accountProgress').withIndex('by_profile', q => q.eq('profileId', profile._id)).unique());
    expect(saved?.issue).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  'Login required',
  'Login required: Network timeout',
  'Challenge required',
  'Checkpoint required',
  'Delivery needs review: Timeout 15000ms exceeded.',
  'Unexpected application error',
  'Element "<ElementHandle>" failed enabled check: element is disabled',
  'Login required: Element "<ElementHandle>" failed visible check: element is not visible',
  'page.goto: net::ERR_CERT_AUTHORITY_INVALID at https://www.instagram.com/',
  'page.goto: net::ERR_CERT_DATE_INVALID',
  'page.goto: net::ERR_CERT_COMMON_NAME_INVALID',
  'page.goto: net::ERR_SSL_PROTOCOL_ERROR',
])('account, delivery, and unknown issues remain blocked: %s', async issue => {
  const { t, args, loggedIn } = await setup();
  await loggedIn();
  await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false, issue });
  expect((await t.query(api.routines.accounts, { automationId: args.automationId }))[0].issue).toBe(issue);
  expect(await t.query(internal.routines.ready, { ...args, now: Date.now() + 24 * 60 * 60_000 })).toBe(false);
});

test.each(['Login required', 'Challenge required', 'Checkpoint required', 'Network timeout'])('session issue updates login eligibility: %s', async issue => {
  const { t, args, loggedIn, profile } = await setup();
  await loggedIn();
  await t.mutation(internal.routines.recordSession, { ...args, activityCompleted: false, issue });
  const needsLogin = issue !== 'Network timeout';
  expect((await t.run(ctx => ctx.db.get(profile._id)))?.igLoggedIn).toBe(!needsLogin);
  await loggedIn();
});

test("completed daily browsing advances once; removing and readding profiles preserves progress", async () => {
  const { t, args, profile, list, loggedIn } = await setup();
  await loggedIn();
  await t.run((ctx) =>
    putWarmup(ctx, {
      profileId: profile._id,
      day: 1,
      date: dayKey(),
      runsToday: 1,
      todayMinutes: 30,
      minutesUsedToday: 5, }),
  );
  await t.mutation(internal.routines.recordSession, {
    ...args,
    activityCompleted: true, });
  expect(
    (
      await t.query(api.routines.accounts, { automationId: args.automationId })
    )[0].activeDays,
  ).toBe(0);
  await t.run(async (ctx) => {
    const w = (await ctx.db.query("warmupStates").collect())[0];
    await ctx.db.patch(w._id, { minutesUsedToday: 30 });
  });
  await t.mutation(internal.routines.recordSession, {
    ...args,
    activityCompleted: true, });
  await t.mutation(internal.routines.recordSession, {
    ...args,
    activityCompleted: true, });
  await t.mutation(api.profiles.mutations.bulkRemoveFromModel, {
    profileIds: [profile._id],
    modelId: list._id, });
  await t.mutation(api.profiles.mutations.bulkAddToModel, {
    profileIds: [profile._id],
    modelId: list._id, });
  expect(
    (
      await t.query(api.routines.accounts, { automationId: args.automationId })
    )[0].activeDays,
  ).toBe(1);
  expect(await t.query(internal.routines.ready, args)).toBe(false);
});