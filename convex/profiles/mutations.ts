import { internal } from '../_generated/api'
import { v } from "convex/values";
import { internalMutation } from "../_generated/server";
import { mutation } from "../_generated/server";
import { DomainError } from '../errors';
import { proxyKey, resolveMaxProfiles } from '../proxies';
import { setProfilePaused } from '../profilePause'

export const setPaused = mutation({
  args: { profileId: v.id('profiles'), paused: v.boolean() },
  handler: async (ctx, { profileId, paused }) => setProfilePaused(ctx, profileId, paused),
})

export const saveUnreadChatsInternal = internalMutation({
  args: { profileId: v.id('profiles'), count: v.number(), checkedAt: v.number() },
  handler: async (ctx, { profileId, count, checkedAt }) => {
    if (!Number.isSafeInteger(count) || count < 0 || count > 1_000_000
      || !Number.isSafeInteger(checkedAt) || checkedAt < 0 || checkedAt > Date.now() + 60_000)
      throw new DomainError('VALIDATION', 'Invalid unread chat count')
    const profile = await ctx.db.get(profileId)
    if (!profile || profile.status === 'deleting' || (profile.unreadChatsCheckedAt ?? -1) > checkedAt) return
    await ctx.db.patch(profileId, { unreadChatCount: count, unreadChatsCheckedAt: checkedAt })
  },
})

export const setIgState = mutation({
  args: {
    profileId: v.id('profiles'),
    igLoggedIn: v.boolean(),
  },
  handler: async (ctx, { profileId, igLoggedIn }) => {
    const profile = await ctx.db.get(profileId)
    if (!profile || profile.status === 'deleting') throw new Error('Profile unavailable')
    if (profile.igLoggedIn !== igLoggedIn) await ctx.db.patch(profileId, { igLoggedIn })
    if (!igLoggedIn || !profile.igAccountId) return
    const account = await ctx.db.get(profile.igAccountId)
    if (account?.profileId === profileId && account.status === 'assigned') {
      await ctx.db.patch(account._id, {
        status: 'connected',
        browserLoggedInAt: account.browserLoggedInAt ?? Date.now(),
        error: undefined,
      })
    }
  },
})

export const beginDeleteInternal = internalMutation({
  args: { name: v.string() },
  handler: async (ctx, { name }) => {
    const profile = await ctx.db
      .query('profiles')
      .withIndex('by_name', (q) => q.eq('name', name))
      .first()
    if (!profile) return null
    await ctx.db.patch(profile._id, { status: 'deleting' })
    return { ...profile, status: 'deleting' }
  },
})

export const finishRenameInternal = internalMutation({
	args: { profileId: v.id('profiles') },
	handler: async (ctx, { profileId }) => {
		const profile = await ctx.db.get(profileId);
		if (!profile) return;
		if (profile.status === 'deleting') throw new DomainError('CONFLICT', 'Profile is being deleted');
		await ctx.db.patch(profileId, { pendingRenameFrom: undefined });
	},
});
import { saveCookies, createProfileRow, insertProfileRow, updateProfileByNameRow, removeProfileByIdRow, syncProfileStatusRow, bulkAddProfilesToModelRow, bulkRemoveProfilesFromModelRow } from "./helpers";

export const createForModelInternal = internalMutation({
  args: { modelId: v.id('models'), accounts: v.array(v.object({ id: v.id('igAccounts'), username: v.string() })) },
  handler: async (ctx, { modelId, accounts }) => {
    const usernames = accounts.map(account => account.username);
    const model = await ctx.db.get(modelId)
    if (!model) throw new DomainError('NOT_FOUND', 'Model not found');
    if (!usernames.length || usernames.length > 100) throw new DomainError('VALIDATION', 'Create 1–100 profiles');
    if (new Set(accounts.map(account => account.id)).size !== accounts.length)
      throw new DomainError('VALIDATION', 'Duplicate credentials');
    for (const account of accounts) {
      const stored = await ctx.db.get(account.id);
      if (!stored || stored.status !== 'available') throw new DomainError('CONFLICT', 'Credential is not available');
    }
    if (new Set(usernames).size !== usernames.length || usernames.some(name => !/^[a-zA-Z0-9._]{1,30}$/.test(name)))
      throw new DomainError('VALIDATION', 'Invalid or duplicate account usernames');
    const profiles = await ctx.db.query('profiles').collect();
    const names = new Set(profiles.flatMap(profile => [profile.name, profile.pendingRenameFrom]
      .filter((name): name is string => Boolean(name)).map(name => name.toLowerCase())));
    if (new Set(usernames.map(name => name.toLowerCase())).size !== usernames.length ||
      usernames.some(name => name === '.' || name === '..' || names.has(name.toLowerCase())))
      throw new DomainError('CONFLICT', 'An account username already has a profile');
    const owners = (await ctx.db.query('automations').collect())
      .filter(automation => automation.isActive !== false &&
        (automation.modelIds ?? []).some(id => id === modelId));
    if (owners.length > 1)
      throw new DomainError('CONFLICT', 'Model belongs to multiple enabled automations');
    const proxies = await ctx.db.query('proxies').collect();
    const counts = new Map<string, number>();
    for (const profile of profiles) {
      const key = proxyKey(profile.proxy, profile.proxyType);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const selected: typeof proxies = [];
    for (const _ of usernames) {
      const free = proxies.find(proxy => {
        const key = proxyKey(proxy.proxy, proxy.proxyType);
        return key !== null &&
          (counts.get(key) ?? 0) < resolveMaxProfiles(proxy);
      });
      if (!free) throw new DomainError('VALIDATION', 'Not enough proxy capacity for this batch');
      selected.push(free);
      const key = proxyKey(free.proxy, free.proxyType);
      if (!key) throw new DomainError('VALIDATION', 'Saved proxy is invalid');
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ids = [];
    for (let i = 0; i < usernames.length; i++) {
      const proxy = selected[i];
      const id = await insertProfileRow(ctx, { name: usernames[i], proxy: proxy.proxy,
        proxyType: proxy.proxyType, fingerprintOs: model.defaultOs ?? 'windows', paused: model.pauseNewProfiles, modelId,
        igAccountId: accounts[i].id });
      await ctx.db.patch(accounts[i].id, { status: 'assigned', profileId: id,
        error: undefined, browserLoggedInAt: undefined });
      ids.push(id);
    }
    return ids.map((id, index) => ({ profileId: id, username: usernames[index] }));
  },
});

const profileArgsShape = {
	name: v.string(),
	proxy: v.optional(v.string()),
	proxyType: v.optional(v.string()),
	fingerprintOs: v.optional(v.string()),
	fingerprintSeed: v.optional(v.number()),
	cookiesJson: v.optional(v.string()),
};

export const createInternal = internalMutation({
	args: profileArgsShape,
	handler: async (ctx, args) => {
		return await createProfileRow(ctx, args);
	},
});

const updateByNameArgsShape = {
	oldName: v.string(),
	browserSessionId: v.optional(v.string()),
	...profileArgsShape,
};

export const updateByNameInternal = internalMutation({
	args: updateByNameArgsShape,
	handler: async (ctx, args) => {
		return await updateProfileByNameRow(ctx, args);
	},
});

export const removeByIdInternal = internalMutation({
	args: { profileId: v.id("profiles") },
	handler: async (ctx, args) => {
		return await removeProfileByIdRow(ctx, args.profileId);
	},
});

export const syncStatusInternal = internalMutation({
	args: { name: v.string(), status: v.string(), inUse: v.optional(v.boolean()), browserSessionId: v.optional(v.string()),
		profileId: v.optional(v.id('profiles')), previousBrowserSessionRevision: v.optional(v.number()) },
	handler: async (ctx, args) => {
		return await syncProfileStatusRow(ctx, args.name, args.status, args.inUse, args.browserSessionId,
			args.previousBrowserSessionRevision !== undefined ? { profileId: args.profileId, previousBrowserSessionRevision: args.previousBrowserSessionRevision } : undefined);
	},
});

export const bulkAddToModel = mutation({
	args: { profileIds: v.array(v.id("profiles")), modelId: v.id("models") },
	handler: async (ctx, args) => {
		return await bulkAddProfilesToModelRow(ctx, args.profileIds, args.modelId);
	},
});

export const bulkRemoveFromModel = mutation({
	args: { profileIds: v.array(v.id("profiles")), modelId: v.id("models") },
	handler: async (ctx, args) => {
		return await bulkRemoveProfilesFromModelRow(ctx, args.profileIds, args.modelId);
	},
});

export const migrateRuntime = internalMutation({
  args: {},
  handler: async (ctx) => {
    const name = 'separate-cookies-v1'
    const state = await ctx.db.query('runtimeMigrations').withIndex('by_name', q => q.eq('name', name)).unique()
    if (state?.done) return
    const batch = await ctx.db.query('profiles').paginate({
      cursor: state?.cursor ?? null, numItems: 50, maximumBytesRead: 2_000_000,
    })
    for (const row of batch.page) {
      if (row.cookiesJson === undefined && row.instagramSessionId === undefined) continue
      if (row.cookiesJson) await saveCookies(ctx, row._id, row.cookiesJson)
      await ctx.db.patch(row._id, { cookiesJson: undefined, instagramSessionId: undefined })
    }
    const progress = { name, cursor: batch.continueCursor, done: batch.isDone }
    if (state) await ctx.db.patch(state._id, progress)
    else await ctx.db.insert('runtimeMigrations', progress)
    if (!batch.isDone) await ctx.scheduler.runAfter(0, internal.profiles.mutations.migrateRuntime, {})
  },
})

export const manage = mutation({
  args: {
    profileIds: v.array(v.id('profiles')), from: v.union(v.id('models'), v.null()),
    action: v.union(v.literal('pause'), v.literal('resume'), v.literal('move'), v.literal('remove')),
    destination: v.optional(v.id('models')),
  },
  handler: async (ctx, { profileIds, from, action, destination }) => {
    const ids = [...new Set(profileIds)]
    if (!ids.length || ids.length > 100) throw new DomainError('VALIDATION', 'Select up to 100 profiles at once')
    for (const id of ids) {
      const profile = await ctx.db.get(id)
      if (!profile || (profile.modelId ?? null) !== from) throw new DomainError('CONFLICT', 'Profile assignment changed. Select profiles again.')
    }
    if (action === 'move') {
      if (!destination || destination === from) throw new DomainError('VALIDATION', 'Choose another model')
      return bulkAddProfilesToModelRow(ctx, ids, destination)
    }
    if (action === 'remove') {
      if (!from) throw new DomainError('VALIDATION', 'Select assigned profiles')
      return bulkRemoveProfilesFromModelRow(ctx, ids, from)
    }
    for (const id of ids) await setProfilePaused(ctx, id, action === 'pause')
    return true
  },
})
