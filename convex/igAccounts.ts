import { connectionStatus, withConnectionStatus } from './accountConnection'
import { v } from 'convex/values'
import { internal } from './_generated/api'
import {
  internalMutation,
  internalQuery,
  query,
} from './_generated/server'
import { DomainError } from './errors'
import { requireServerBridgeAuth } from './serverBridgeAuth'
import { MAX_PAGE_SIZE, SCAN_BATCH_BYTES } from '../server/shared/pagination'

const status = v.union(
  v.literal('available'),
  v.literal('assigned'),
  v.literal('connected'),
  v.literal('invalid'),
)

export const migrateLoginFields = internalMutation({
  args: { table: v.union(v.literal('proxies'), v.literal('igAccounts')) },
  handler: async (ctx, { table }) => {
    const name = table === 'proxies' ? 'proxy-cleanup-v2' : 'manual-login-v1-igAccounts'
    const state = await ctx.db.query('runtimeMigrations').withIndex('by_name', q => q.eq('name', name)).unique()
    if (state?.done) return
    const batch = await ctx.db.query(table).paginate({
      cursor: state?.cursor ?? null, numItems: 100, maximumBytesRead: SCAN_BATCH_BYTES,
    })
    for (const row of batch.page) {
      if ('usernameHash' in row) {
        if (row.retryAfter !== undefined) {
          await ctx.db.patch(row._id, {
            retryAfter: undefined,
            error: row.status === 'assigned' ? undefined : row.error,
          })
        }
      } else if (row.country !== undefined || row.purpose || row.loginClaim || row.loginCooldownUntil !== undefined || row.loginCooldownAccountId) {
        await ctx.db.patch(row._id, {
          country: undefined, purpose: undefined, loginClaim: undefined,
          loginCooldownUntil: undefined, loginCooldownAccountId: undefined,
        })
      }
    }
    const progress = { name, cursor: batch.continueCursor, done: batch.isDone }
    if (state) await ctx.db.patch(state._id, progress)
    else await ctx.db.insert('runtimeMigrations', progress)
    if (!batch.isDone) await ctx.scheduler.runAfter(0, internal.igAccounts.migrateLoginFields, { table })
  },
})

export const pageInternal = internalQuery({
  args: {
    cursor: v.union(v.string(), v.null()),
    count: v.number(),
    profileId: v.optional(v.id('profiles')),
  },
  handler: async (ctx, { cursor, count, profileId }) => {
    if (!Number.isInteger(count) || count < 1 || count > MAX_PAGE_SIZE)
      throw new DomainError('VALIDATION', 'Invalid page size')
    const rows = ctx.db.query('igAccounts').withIndex('by_created')
    const page = await (
      profileId
        ? rows.filter((q) =>
            q.or(q.eq(q.field('status'), 'available'), q.eq(q.field('profileId'), profileId)),
          )
        : rows
    ).paginate({
      cursor,
      numItems: count,
      maximumRowsRead: MAX_PAGE_SIZE,
      maximumBytesRead: SCAN_BATCH_BYTES,
    })
    return {
      ...page,
      page: await Promise.all(page.page.map((account) => withConnectionStatus(ctx, account))),
    }
  },
})

export const availableCountInternal = internalQuery({
  args: {},
  handler: async (ctx) => {
    const limit = 100
    const rows = await ctx.db
      .query('igAccounts')
      .withIndex('by_status', (q) => q.eq('status', 'available'))
      .take(limit + 1)
    return {
      available: Math.min(rows.length, limit),
      ...(rows.length > limit ? { capped: true } : {}),
    }
  },
})

export const byIdInternal = internalQuery({
  args: { id: v.id('igAccounts') },
  handler: async (ctx, { id }) => {
    const account = await ctx.db.get(id)
    return account ? withConnectionStatus(ctx, account) : null
  },
})

export const byUsernameHashInternal = internalQuery({
  args: { usernameHash: v.string() },
  handler: async (ctx, { usernameHash }) => {
    const account = await ctx.db
      .query('igAccounts')
      .withIndex('by_username_hash', (q) => q.eq('usernameHash', usernameHash))
      .first()
    return account ? withConnectionStatus(ctx, account) : null
  },
})

export const byProfileInternal = internalQuery({
  args: { profileId: v.id('profiles') },
  handler: async (ctx, { profileId }) => {
    const account = await ctx.db.query('igAccounts')
      .withIndex('by_profile', q => q.eq('profileId', profileId)).first()
    return account ? withConnectionStatus(ctx, account) : null
  },
})

export const setupWork = query({
  args: { bridgeToken: v.string(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { bridgeToken, cursor }) => {
    requireServerBridgeAuth(bridgeToken)
    const page = await ctx.db.query('profiles')
      .withIndex('by_logged_in', q => q.eq('igLoggedIn', true))
      .paginate({ cursor, numItems: 100 })
    const owners = new Set((await ctx.db.query('automations').collect())
      .flatMap(a => a.routine && a.isActive && a.modelIds?.length === 1 ? a.modelIds : []))
    const rows = await Promise.all(page.page.map(async p => {
      if (p.status === 'deleting' || p.pendingRenameFrom) return null
      const account = await ctx.db.query('igAccounts').withIndex('by_profile', q => q.eq('profileId', p._id)).first()
      if (!account || connectionStatus(account, p) !== 'connected') return null
      const model = p.modelId && !p.paused && owners.has(p.modelId) ? p.modelId : undefined
      const state = model ? await ctx.db.query('modelSetupStates').withIndex('by_profile', q => q.eq('profileId', p._id)).first() : null
      return {
        id: p._id,
        name: !p.inUse && p.status !== 'running' ? p.name : undefined,
        usernameHash: account.usernameHash,
        retryName: account.error?.startsWith('Profile name sync failed: ') ?? false,
        enroll: model && state?.modelId !== model && !state?.pending ? model : undefined,
      }
    }))
    return { rows: rows.filter(row => row !== null), next: page.isDone ? null : page.continueCursor }
  },
})

export const availableInternal = internalQuery({
  args: { count: v.number(), cursor: v.optional(v.string()) },
  handler: async (ctx, { count, cursor }) => {
    if (!Number.isInteger(count) || count < 1 || count > 100)
      throw new DomainError('VALIDATION', 'Invalid account count')
    return ctx.db
      .query('igAccounts')
      .withIndex('by_status', (q) => q.eq('status', 'available'))
      .paginate({ cursor: cursor ?? null, numItems: count })
  },
})

export const importEncryptedInternal = internalMutation({
  args: { rows: v.array(v.object({ usernameHash: v.string(), ciphertext: v.string() })) },
  handler: async (ctx, { rows }) => {
    if (!rows.length || rows.length > 100)
      throw new DomainError('VALIDATION', 'Import 1–100 accounts per batch')
    const seen = new Set<string>()
    let imported = 0
    for (const row of rows) {
      if (
        !/^[0-9a-f]{64}$/.test(row.usernameHash) ||
        row.ciphertext.length > 8192 ||
        !row.ciphertext
      )
        throw new DomainError('VALIDATION', 'Invalid encrypted credential')
      if (seen.has(row.usernameHash)) continue
      seen.add(row.usernameHash)
      const existing = await ctx.db
        .query('igAccounts')
        .withIndex('by_username_hash', (q) => q.eq('usernameHash', row.usernameHash))
        .first()
      if (existing) continue
      await ctx.db.insert('igAccounts', { ...row, status: 'available', createdAt: Date.now() })
      imported++
    }
    return { imported, skipped: rows.length - imported }
  },
})

export const removeInternal = internalMutation({
  args: { id: v.id('igAccounts'), profileId: v.optional(v.id('profiles')) },
  handler: async (ctx, { id, profileId }) => {
    const account = await ctx.db.get(id)
    if (!account) return
    if (account.profileId !== profileId)
      throw new DomainError('CONFLICT', 'Account assignment changed. Refresh and try again.')
    if (profileId) {
      const profile = await ctx.db.get(profileId)
      if (profile && (!profile.igAccountId || profile.igAccountId === id)) {
        if (profile.inUse || profile.status === 'running' || profile.status === 'starting' ||
          profile.status === 'deleting' || profile.pendingRenameFrom)
          throw new DomainError('CONFLICT', 'Stop the linked profile and wait for any changes to finish.')
        await ctx.db.patch(profileId, { igAccountId: undefined, paused: true })
      }
    }
    await ctx.db.delete(id)
  },
})

export const assignInternal = internalMutation({
  args: { id: v.id('igAccounts'), profileId: v.id('profiles') },
  handler: async (ctx, { id, profileId }) => {
    const account = await ctx.db.get(id)
    const profile = await ctx.db.get(profileId)
    if (!account || !profile || profile.status === 'deleting')
      throw new DomainError('NOT_FOUND', 'Credential or profile not found')
    if (
      account.profileId === profileId &&
      (account.status === 'assigned' || account.status === 'connected')
    )
      return
    if (account.status !== 'available')
      throw new DomainError('CONFLICT', 'Credential is not available')
    const existing = await ctx.db
      .query('igAccounts')
      .withIndex('by_profile', (q) => q.eq('profileId', profileId))
      .first()
    if ((existing && existing._id !== id) || (profile.igAccountId && profile.igAccountId !== id))
      throw new DomainError('CONFLICT', 'Profile already has a credential')
    await ctx.db.patch(id, {
      status: 'assigned',
      profileId,
      error: undefined,
      browserLoggedInAt: undefined,
    })
    await ctx.db.patch(profileId, { igAccountId: id })
  },
})

export const setStateInternal = internalMutation({
  args: {
    id: v.id('igAccounts'),
    status,
    error: v.optional(v.string()),
  },
  handler: async (ctx, { id, status, error }) => {
    const account = await ctx.db.get(id)
    if (!account) throw new DomainError('NOT_FOUND', 'Credential not found')
    if (status === 'available')
      throw new DomainError(
        'VALIDATION',
        'Release the profile before making a credential available',
      )
    if ((status === 'assigned' || status === 'connected') && !account.profileId)
      throw new DomainError('CONFLICT', 'Credential has no profile')
    if (account.status !== status || account.error !== error)
      await ctx.db.patch(id, { status, error })
  },
})
