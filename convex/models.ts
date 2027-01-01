import { paginationOptsValidator } from 'convex/server'
import { routineRetryState } from './routineErrors'
import { DomainError } from './errors'
import { v } from 'convex/values'
import { internalMutation, mutation, query } from './_generated/server'

export const list = query({
  args: {},
  handler: async (ctx) =>
    (await ctx.db.query('models').collect()).sort((a, b) => a.createdAt - b.createdAt),
})

const defaults = {
  pauseNewProfiles: v.optional(v.boolean()),
  defaultOs: v.optional(v.union(v.literal('windows'), v.literal('macos'))),
}

export const create = mutation({
  args: { name: v.string(), ...defaults },
  handler: async (ctx, args) => {
    const name = args.name.trim()
    if (!name) throw new DomainError('VALIDATION', 'name is required')
    const id = await ctx.db.insert('models', {
      name,
      defaultOs: args.defaultOs,
      pauseNewProfiles: args.pauseNewProfiles,
      createdAt: Date.now(),
    })
    await ctx.db.patch(id, { contentKey: String(id) })
    return ctx.db.get(id)
  },
})

export const update = mutation({
  args: { id: v.id('models'), name: v.optional(v.string()), ...defaults },
  handler: async (ctx, args) => {
    const name = args.name?.trim()
    if (name === '') throw new DomainError('VALIDATION', 'name cannot be empty')
    await ctx.db.patch(args.id, {
      ...(name !== undefined && { name }),
      ...(args.defaultOs !== undefined && { defaultOs: args.defaultOs }),
      ...(args.pauseNewProfiles !== undefined && { pauseNewProfiles: args.pauseNewProfiles }),
    })
    if (name === undefined) return ctx.db.get(args.id)
    for (const row of await ctx.db.query('automations').collect()) {
      if (row.routine && row.modelIds?.includes(args.id) && row.name !== name)
        await ctx.db.patch(row._id, { name })
    }
    return ctx.db.get(args.id)
  },
})

export const remove = mutation({
  args: { id: v.id('models') },
  handler: async (ctx, { id }) => {
    const model = await ctx.db.get(id)
    if (!model) return true
    const profiles = await ctx.db
      .query('profiles')
      .withIndex('by_model', (q) => q.eq('modelId', id))
      .collect()
    const automations = (await ctx.db.query('automations').collect()).filter((a) =>
      a.modelIds?.includes(id),
    )
    const states = await ctx.db
      .query('modelSetupStates')
      .withIndex('by_model', (q) => q.eq('modelId', id))
      .collect()
    if (states.some((s) => s.pending))
      throw new DomainError(
        'CONFLICT',
        'Resolve pending model setup actions before deleting the model',
      )
    if (
      profiles.some(
        (p) =>
          p.inUse ||
          ['running', 'starting', 'deleting'].includes(p.status ?? '') ||
          p.pendingRenameFrom,
      ) ||
      automations.some((a) => a.status === 'running' || (a.routine && a.isActive))
    )
      throw new DomainError(
        'CONFLICT',
        'Disable the automation and stop profiles before deleting the model',
      )
    for (const profile of profiles)
      await ctx.db.patch(profile._id, {
        modelId: undefined,
      })
    for (const automation of automations) await ctx.db.delete(automation._id)
    for (const entry of await ctx.db
      .query('modelPostHistory')
      .withIndex('by_model', (q) => q.eq('modelId', id))
      .collect())
      await ctx.db.delete(entry._id)
    for (const state of states) await ctx.db.delete(state._id)
    await ctx.db.delete(id)
    await ctx.db.insert('modelContentCleanup', { contentKey: model.contentKey ?? String(id) })
    return true
  },
})

export const finishContentCleanupInternal = internalMutation({
  args: { contentKey: v.string() },
  handler: async (ctx, { contentKey }) => {
    for (const row of await ctx.db
      .query('modelContentCleanup')
      .withIndex('by_content', (q) => q.eq('contentKey', contentKey))
      .collect())
      await ctx.db.delete(row._id)
  },
})

export const queueContentCleanupInternal = internalMutation({
  args: { contentKey: v.string() },
  handler: async (ctx, { contentKey }) => {
    if (!/^[a-zA-Z0-9_-]{4,100}$/.test(contentKey))
      throw new DomainError('VALIDATION', 'Invalid content key')
    if (
      (await ctx.db.query('models').collect()).some(
        (model) => (model.contentKey ?? String(model._id)) === contentKey,
      )
    )
      return
    if (
      !(await ctx.db
        .query('modelContentCleanup')
        .withIndex('by_content', (q) => q.eq('contentKey', contentKey))
        .first())
    )
      await ctx.db.insert('modelContentCleanup', { contentKey })
  },
})

export const profiles = query({
  args: {
    modelId: v.optional(v.union(v.id('models'), v.null())),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { modelId, paginationOpts }) => {
    const rows =
      modelId === undefined
        ? ctx.db.query('profiles')
        : ctx.db
            .query('profiles')
            .withIndex('by_model', (q) => q.eq('modelId', modelId ?? undefined))
    const batch = await rows.paginate(paginationOpts)
    const page = await Promise.all(
      batch.page.map(async (p) => {
        const [state, warmup, setup, account] = await Promise.all([
          ctx.db
            .query('accountProgress')
            .withIndex('by_profile', (q) => q.eq('profileId', p._id))
            .unique(),
          ctx.db
            .query('warmupStates')
            .withIndex('by_profile', (q) => q.eq('profileId', p._id))
            .unique(),
          ctx.db
            .query('modelSetupStates')
            .withIndex('by_profile', (q) => q.eq('profileId', p._id))
            .first(),
          p.igAccountId ? ctx.db.get(p.igAccountId) : null,
        ])
        const progress = routineRetryState(state)
        const current = setup && setup.modelId === p.modelId ? setup : null
        const issue =
          progress.issue ||
          current?.error ||
          (current?.pending && !p.inUse
            ? 'Review pending ' + current.pending.kind
            : ['error', 'failed'].includes(p.status ?? '')
              ? 'Browser failed'
              : !p.proxy
                ? 'Missing proxy'
                : account?.status === 'invalid'
                  ? 'Invalid Instagram account'
                  : undefined)
        return {
          id: p._id,
          name: p.name,
          modelId: p.modelId,
          loggedIn: !!p.igLoggedIn,
          paused: !!p.paused,
          inUse: p.inUse,
          status: p.status,
          changing: !!p.pendingRenameFrom || p.status === 'deleting',
          issue,
          hasAccount: !!account,
          loggedInAt: account?.browserLoggedInAt,
          startedAt: current?.startedAt ?? account?.browserLoggedInAt,
          day: warmup?.day ?? 0,
          avatarDone: !!current?.avatarDone,
          nextRunAt: Math.max(progress.nextRunAt, warmup?.nextRunAt ?? 0),
          budgetDate:
            warmup && (warmup.minutesUsedToday ?? 0) >= warmup.todayMinutes
              ? warmup.date
              : undefined,
          posts: current?.postSourceIds.length ?? 0,
          postTarget: current?.postTarget,
          lastPost: current?.postDates.at(-1),
        }
      }),
    )
    return { ...batch, page }
  },
})

export const publications = query({
  args: {
    modelId: v.id('models'),
    sourceId: v.string(),
    archived: v.boolean(),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { modelId, sourceId, archived, paginationOpts }) => {
    const batch = await ctx.db
      .query(archived ? 'modelPostHistory' : 'modelSetupStates')
      .withIndex('by_model', (q) => q.eq('modelId', modelId))
      .paginate(paginationOpts)
    const page = await Promise.all(
      batch.page
        .filter((state) => state.postSourceIds.includes(sourceId))
        .map(async (state) => ({
          profileId: state.profileId,
          name: (await ctx.db.get(state.profileId))?.name ?? 'Removed profile',
          date: state.postDates[state.postSourceIds.indexOf(sourceId)] ?? '',
        })),
    )
    return { ...batch, page }
  },
})
