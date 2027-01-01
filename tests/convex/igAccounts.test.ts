import { expect, test, vi } from 'vite-plus/test'
import { api, internal } from '../../convex/_generated/api'
import { createConvexTest, seedModel, seedProfile } from './helpers'

test('setup starts are rounded up and reject invalid times', async () => {
  const t = createConvexTest()
  const list = (await seedModel(t, 'Model'))!
  const profile = (await seedProfile(t))!
  await t.mutation(api.profiles.mutations.bulkAddToModel, {
    profileIds: [profile._id],
    modelId: list._id,
  })
  await t.mutation(internal.igAccounts.importEncryptedInternal, {
    rows: [{ usernameHash: 'f'.repeat(64), ciphertext: 'encrypted' }],
  })
  const account = (await t.query(internal.igAccounts.availableInternal, { count: 1 })).page[0]!
  await t.mutation(internal.igAccounts.assignInternal, { id: account._id, profileId: profile._id })
  const timestamp = Date.now() + 60_000.25
  for (const startedAt of [0, -1, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(
      t.mutation(internal.modelSetup.modelSetupEnrollInternal, {
        profileId: profile._id,
        modelId: list._id,
        startedAt,
      }),
    ).rejects.toThrow('Invalid setup start time')
  }
  await t.mutation(internal.modelSetup.modelSetupEnrollInternal, {
    profileId: profile._id,
    modelId: list._id,
    startedAt: timestamp,
  })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0].startedAt).toBe(
    Math.ceil(timestamp),
  )
})

test('encrypted IG credentials are deduplicated, assigned, and deleted with the profile', async () => {
  const t = createConvexTest()
  const encrypted = { usernameHash: 'a'.repeat(64), ciphertext: 'v1.encrypted-only' }
  expect(await t.mutation(internal.igAccounts.importEncryptedInternal,
    { rows: [encrypted, encrypted] })).toEqual({ imported: 1, skipped: 1 })
  const account = (await t.query(internal.igAccounts.availableInternal, { count: 1 })).page[0]!
  expect(account.ciphertext).toBe(encrypted.ciphertext)
  expect(JSON.stringify(account)).not.toContain('private-password')

  const profile = await seedProfile(t, { name: 'IG profile' })
  await t.mutation(internal.igAccounts.assignInternal, { id: account._id, profileId: profile!._id })
  expect((await t.query(internal.igAccounts.byProfileInternal, { profileId: profile!._id }))?._id)
    .toBe(account._id)
  expect((await t.query(internal.profiles.queries.getByIdInternal, { profileId: profile!._id }))?.igAccountId)
    .toBe(account._id)

  const other = await seedProfile(t, { name: 'Other profile' })
  await expect(t.mutation(internal.igAccounts.assignInternal,
    { id: account._id, profileId: other!._id })).rejects.toThrow(/not available/)
  await expect(t.mutation(internal.igAccounts.setStateInternal,
    { id: account._id, status: 'available' })).rejects.toThrow(/Release the profile/)
  expect((await t.query(internal.igAccounts.byIdInternal, { id: account._id }))?.status)
    .toBe('assigned')
  expect((await t.query(internal.profiles.queries.getByIdInternal,
    { profileId: profile!._id }))?.igAccountId).toBe(account._id)
  await t.mutation(internal.igAccounts.setStateInternal, { id: account._id, status: 'connected' })
  await t.mutation(internal.profiles.mutations.beginDeleteInternal, { name: 'IG profile' })
  await t.mutation(internal.profiles.mutations.removeByIdInternal, { profileId: profile!._id })
  expect(await t.query(internal.igAccounts.byIdInternal, { id: account._id })).toBeNull()
  expect((await t.query(internal.igAccounts.availableInternal, { count: 1 })).page).toEqual([])
})

test('all account read paths use the linked profile connection after logout and login', async () => {
  const t = createConvexTest()
  const profile = (await seedProfile(t))!
  vi.stubEnv('INTERNAL_API_KEY', 'test-bridge')
  const accountId = await t.run(async ctx => {
    const id = await ctx.db.insert('igAccounts', { usernameHash: 'connection', ciphertext: 'encrypted', status: 'connected', profileId: profile._id, createdAt: 0 })
    await ctx.db.patch(profile._id, { igAccountId: id, igLoggedIn: false })
    return id
  })
  for (const loggedIn of [false, true, false]) {
    await t.mutation(api.profiles.mutations.setIgState, { profileId: profile._id, igLoggedIn: loggedIn })
    const expected = loggedIn ? 'connected' : 'assigned'
    expect((await t.query(internal.igAccounts.byIdInternal, { id: accountId }))?.status).toBe(expected)
    expect((await t.query(internal.igAccounts.byUsernameHashInternal, { usernameHash: 'connection' }))?.status).toBe(expected)
    expect((await t.query(internal.igAccounts.byProfileInternal, { profileId: profile._id }))?.status).toBe(expected)
    expect((await t.query(internal.igAccounts.pageInternal, { cursor: null, count: 10 })).page[0].status).toBe(expected)
    const work = await t.query(api.igAccounts.setupWork, { bridgeToken: 'test-bridge', cursor: null })
    expect(work.rows).toHaveLength(loggedIn ? 1 : 0)
    expect(JSON.stringify(work)).not.toContain('ciphertext')
  }
})

test('allocation can scan past unreadable available credentials', async () => {
  const t = createConvexTest()
  await t.mutation(internal.igAccounts.importEncryptedInternal, { rows: [
    { usernameHash: 'c'.repeat(64), ciphertext: 'v1.corrupt' },
    { usernameHash: 'd'.repeat(64), ciphertext: 'v1.valid' },
  ] })
  const first = await t.query(internal.igAccounts.availableInternal, { count: 1 })
  expect(first.page).toHaveLength(1)
  expect((await t.query(internal.igAccounts.availableInternal,
    { count: 1, cursor: first.continueCursor })).page).toHaveLength(1)
})

test('model setup in Convex resets outreach on moves and opens it after three posts', async () => {
  const t = createConvexTest()
  const first = (await seedModel(t, 'First model'))!
  const second = (await seedModel(t, 'Second model'))!
  const profile = (await seedProfile(t, { name: 'model profile' }))!
  await t.mutation(api.profiles.mutations.bulkAddToModel,
    { profileIds: [profile._id], modelId: first._id })
  await t.mutation(internal.modelSetup.modelSetupEnrollInternal,
    { profileId: profile._id, modelId: first._id, startedAt: 1 })
  for (const postSourceIds of ['123456789', Array.from({ length: 9 }, (_, i) => i)]) {
    await expect(t.mutation(internal.modelSetup.modelSetupPatchInternal,
      { profileId: profile._id, modelId: first._id, patch: { postSourceIds }, clear: [] }))
      .rejects.toThrow('Invalid model setup update')
  }
  await expect(t.mutation(internal.modelSetup.modelSetupPatchInternal,
    { profileId: profile._id, modelId: first._id, patch: { postDates: ['2026-09-27', 1] }, clear: [] }))
    .rejects.toThrow('Invalid model setup update')
  expect((await t.query(internal.profiles.queries.getByIdInternal,
    { profileId: profile._id }))?.outreachReady).toBe(false)
  await t.mutation(internal.modelSetup.modelSetupPatchInternal, {
    profileId: profile._id, modelId: first._id, patch: { postSourceIds: Array.from({ length: 9 }, (_, i) => `post-${i}`) }, clear: [],
  })
  expect((await t.query(internal.profiles.queries.getByIdInternal,
    { profileId: profile._id }))?.outreachReady).toBe(false)
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.outreachReadyMarked)
    .toBeUndefined()
  await expect(t.mutation(internal.modelSetup.modelSetupPatchInternal,
    { profileId: profile._id, modelId: first._id, patch: { outreachReadyMarked: true }, clear: [] }))
    .rejects.toThrow('3 recorded posts')
  await t.mutation(internal.modelSetup.modelSetupPatchInternal, { profileId: profile._id, modelId: first._id,
    patch: { postDates: Array.from({ length: 9 }, (_, i) => `2026-09-${String(i + 1).padStart(2, '0')}`) },
    clear: [] })
  expect((await t.query(internal.profiles.queries.getByIdInternal,
    { profileId: profile._id }))?.outreachReady).toBe(true)

  await t.mutation(api.profiles.mutations.bulkAddToModel,
    { profileIds: [profile._id], modelId: second._id })
  expect((await t.query(internal.profiles.queries.getByIdInternal,
    { profileId: profile._id }))?.outreachReady).toBe(false)
  await expect(t.mutation(internal.modelSetup.modelSetupPatchInternal,
    { profileId: profile._id, modelId: first._id, patch: { outreachReadyMarked: true }, clear: [] }))
    .rejects.toThrow('moved to another model')

  await t.mutation(internal.modelSetup.modelSetupEnrollInternal,
    { profileId: profile._id, modelId: second._id, startedAt: 2 })
  const state = (await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]!
  expect(state).toMatchObject({ modelId: second._id, postSourceIds: [], startedAt: 2 })
  expect((await t.query(internal.profiles.queries.getByIdInternal,
    { profileId: profile._id }))?.outreachReady).toBe(false)
  await t.mutation(internal.modelSetup.modelSetupPatchInternal, { profileId: profile._id, modelId: second._id,
    patch: { targetUsername: 'first_name', pending: { kind: 'username', date: '2026-09-27' } },
    clear: [] })
  await t.mutation(internal.modelSetup.modelSetupReconcileInternal,
    { profileId: profile._id, resolution: 'completed' })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0])
    .toMatchObject({ usernameDone: true, targetUsername: 'first_name', postSourceIds: [] })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.pending).toBeUndefined()
  await t.mutation(internal.modelSetup.modelSetupPatchInternal, { profileId: profile._id, modelId: second._id,
    patch: { targetUsername: 'new_name', pending: { kind: 'username', date: '2026-09-27' } },
    clear: [] })
  await t.mutation(internal.modelSetup.modelSetupReconcileInternal,
    { profileId: profile._id, resolution: 'completed' })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0])
    .toMatchObject({ usernameDone: true, targetUsername: 'new_name' })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.fullNameDone)
    .toBeUndefined()
  await t.mutation(internal.modelSetup.modelSetupPatchInternal, { profileId: profile._id, modelId: second._id,
    patch: { fullName: 'New Name', pending: { kind: 'fullName', date: '2026-09-27' } }, clear: [] })
  await t.mutation(internal.modelSetup.modelSetupReconcileInternal,
    { profileId: profile._id, resolution: 'completed' })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0])
    .toMatchObject({ usernameDone: true, fullNameDone: true, fullName: 'New Name' })
  await t.mutation(internal.modelSetup.modelSetupPatchInternal,
    { profileId: profile._id, modelId: second._id, patch: { pending: { kind: 'avatar', date: '2026-09-27' } }, clear: [] })
  await t.mutation(internal.modelSetup.modelSetupReconcileInternal,
    { profileId: profile._id, resolution: 'failed' })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.pending).toBeUndefined()
  await t.mutation(internal.modelSetup.modelSetupPatchInternal,
    { profileId: profile._id, modelId: second._id, patch: { pending: { kind: 'avatar', date: '2026-09-27' } }, clear: [] })
  await t.mutation(internal.modelSetup.modelSetupReconcileInternal,
    { profileId: profile._id, resolution: 'completed' })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.avatarDone).toBe(true)
  await expect(t.mutation(internal.modelSetup.modelSetupReconcileInternal,
    { profileId: profile._id, resolution: 'completed' })).rejects.toThrow('No active model setup action')

  await t.mutation(internal.modelSetup.modelSetupPatchInternal, { profileId: profile._id, modelId: second._id,
    patch: { postSourceIds: Array.from({ length: 8 }, (_, i) => `source-${i}`),
      postDates: Array.from({ length: 8 }, (_, i) => `2026-09-${String(i + 1).padStart(2, '0')}`),
      pending: { kind: 'post', sourceId: 'source-8', date: '2026-09-27' } }, clear: [] })
  await t.mutation(internal.modelSetup.modelSetupReconcileInternal,
    { profileId: profile._id, resolution: 'completed' })
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.postSourceIds).toHaveLength(9)
  expect((await t.query(internal.profiles.queries.getByIdInternal,
    { profileId: profile._id }))?.outreachReady).toBe(true)
})

test.each(['post', 'avatar', 'username'] as const)('pending %s prevents model changes until resolved', async kind => {
  const t = createConvexTest()
  const first = (await seedModel(t, 'First'))!
  const second = (await seedModel(t, 'Second'))!
  const profile = (await seedProfile(t))!
  await t.mutation(api.profiles.mutations.bulkAddToModel, { profileIds: [profile._id], modelId: first._id })
  await t.mutation(internal.modelSetup.modelSetupEnrollInternal, { profileId: profile._id, modelId: first._id, startedAt: 1 })
  await t.mutation(internal.modelSetup.modelSetupPatchInternal, {
    profileId: profile._id, modelId: first._id, patch: { pending: { kind, date: '2026-10-10' } }, clear: [],
  })
  await expect(t.mutation(api.profiles.mutations.bulkAddToModel, { profileIds: [profile._id], modelId: second._id }))
    .rejects.toThrow('pending model setup action')
  await expect(t.mutation(api.profiles.mutations.bulkRemoveFromModel, { profileIds: [profile._id], modelId: first._id }))
    .rejects.toThrow('pending model setup action')
  await expect(t.mutation(api.models.remove, { id: first._id })).rejects.toThrow('pending model setup actions')
  await t.run(ctx => ctx.db.patch(profile._id, { modelId: second._id }))
  await expect(t.mutation(internal.modelSetup.modelSetupEnrollInternal, { profileId: profile._id, modelId: second._id, startedAt: 1 }))
    .rejects.toThrow('pending model setup action')
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.pending?.kind).toBe(kind)
  await t.run(ctx => ctx.db.patch(profile._id, { modelId: first._id }))
  await t.mutation(internal.modelSetup.modelSetupReconcileInternal, { profileId: profile._id, resolution: 'failed' })
  await t.mutation(api.profiles.mutations.bulkAddToModel, { profileIds: [profile._id], modelId: second._id })
  await t.mutation(internal.modelSetup.modelSetupEnrollInternal, { profileId: profile._id, modelId: second._id, startedAt: 1 })
  await expect(t.mutation(internal.modelSetup.modelSetupPatchInternal, {
    profileId: profile._id, modelId: first._id, patch: { pending: { kind, date: '2026-10-10' } }, clear: [],
  })).rejects.toThrow('moved to another model')
  expect((await t.query(internal.modelSetup.modelSetupListInternal, {}))[0]?.pending).toBeUndefined()
})

test('assigned accounts wait for manual login and preserve their first login time', async () => {
  vi.stubEnv('INTERNAL_API_KEY', 'test-bridge')
  const t = createConvexTest()
  await t.mutation(internal.igAccounts.importEncryptedInternal, {
    rows: [{ usernameHash: 'b'.repeat(64), ciphertext: 'encrypted' }],
  })
  const account = (await t.query(internal.igAccounts.availableInternal, { count: 1 })).page[0]!
  const profile = (await seedProfile(t, { name: 'scheduled' }))!
  await t.mutation(internal.igAccounts.assignInternal, { id: account._id, profileId: profile._id })
  const work = () => t.query(api.igAccounts.setupWork, { bridgeToken: 'test-bridge', cursor: null })
  await expect(t.query(api.igAccounts.setupWork, { bridgeToken: 'wrong', cursor: null })).rejects.toThrow('Unauthorized')
  expect((await work()).rows).toHaveLength(0)
  expect((await t.run(ctx => ctx.db.get(account._id)))?.browserLoggedInAt).toBeUndefined()
  const mark = (igLoggedIn: boolean) => t.mutation(api.profiles.mutations.setIgState, { profileId: profile._id, igLoggedIn })
  await mark(true)
  const linked = await t.run(ctx => ctx.db.get(account._id))
  expect(linked?.status).toBe('connected')
  const browserLoggedInAt = linked?.browserLoggedInAt
  expect(browserLoggedInAt).toBeGreaterThan(0)
  expect((await t.query(internal.igAccounts.byIdInternal, { id: account._id }))?.browserLoggedInAt)
    .toBe(browserLoggedInAt)
  await t.mutation(internal.igAccounts.assignInternal, { id: account._id, profileId: profile._id })
  expect((await work()).rows).toHaveLength(1)
  await mark(false)
  expect((await work()).rows).toHaveLength(0)
  await mark(true)
  expect((await t.query(internal.igAccounts.byIdInternal, { id: account._id }))?.browserLoggedInAt).toBe(browserLoggedInAt)
  await t.mutation(internal.profiles.mutations.beginDeleteInternal, { name: 'scheduled' })
  await t.mutation(internal.profiles.mutations.removeByIdInternal, { profileId: profile._id })
  expect(await t.query(internal.igAccounts.byIdInternal, { id: account._id })).toBeNull()
  vi.unstubAllEnvs()
})
