import { expect, test } from 'vite-plus/test'

import { api, internal } from '../../convex/_generated/api'
import { createConvexTest, seedModel, seedProfile } from './helpers'

test('login changes preserve automatic outreach readiness and reject manual overrides', async () => {
  const t = createConvexTest()
  const profile = (await seedProfile(t))!
  await t.run(ctx => ctx.db.patch(profile._id, { outreachReady: true }))
  await t.mutation(api.profiles.mutations.setIgState, { profileId: profile._id, igLoggedIn: true })
  expect((await t.query(api.profiles.queries.getById, { profileId: profile._id }))?.outreachReady).toBe(true)
  await expect(t.mutation(api.profiles.mutations.setIgState, {
    profileId: profile._id, igLoggedIn: true, outreachReady: false,
  } as never)).rejects.toThrow()
})

test('creates profiles and exposes model membership without leaking cookies', async () => {
  const t = createConvexTest()
  const list = await seedModel(t, 'List A')
  const profile = await seedProfile(t, {
    name: 'Profile A',
    proxy: 'http://proxy',
    cookiesJson: '[{"name":"sessionid","value":"cookie-1","domain":".instagram.com","path":"/"}]',
  })

  await t.mutation(api.profiles.mutations.bulkAddToModel, {
    profileIds: [profile!._id],
    modelId: list!._id,
  })

  const available = (await t.query(api.profiles.queries.modelOptions, {})).filter(row => row.modelId === list!._id)

  expect(profile).toMatchObject({
    cookiesJson: '[{"name":"sessionid","value":"cookie-1","domain":".instagram.com","path":"/"}]',
  })
  expect(available).toHaveLength(1)
  expect(available[0]?._id).toBe(profile!._id)
  const page = await t.query(api.profiles.queries.listPage, { search: '', cursor: null, pageSize: 10 })
  expect(page.page[0]?._id).toBe(profile!._id)
  expect(page.page[0]).not.toHaveProperty('cookiesJson')
  expect(page.page[0]).not.toHaveProperty('instagramSessionId')
})

test('syncs profile status', async () => {
  const t = createConvexTest()
  const list = await seedModel(t, 'List A')
  const profile = await seedProfile(t, { name: 'Profile B' })

  await t.mutation(api.profiles.mutations.bulkAddToModel, {
    profileIds: [profile!._id],
    modelId: list!._id,
  })
  await t.mutation(internal.profiles.mutations.syncStatusInternal, {
    name: 'Profile B',
    status: 'running',
    inUse: true,
  })
  await t.mutation(internal.profiles.mutations.syncStatusInternal, {
    name: 'Profile B',
    status: 'idle',
    inUse: false,
  })

  const updated = await t.query(api.profiles.queries.getById, {
    profileId: profile!._id,
  })

  expect(updated).toMatchObject({
    status: 'idle',
    inUse: false,
  })
})

test('updates profile cookies by name and clears them when empty string is provided', async () => {
  const t = createConvexTest()
  const profile = await seedProfile(t, {
    name: 'Profile C',
    cookiesJson: '[{"name":"csrftoken","value":"abc","domain":".instagram.com","path":"/"}]',
  })

  const updated = await t.mutation(internal.profiles.mutations.updateByNameInternal, {
    oldName: (await t.run(ctx => ctx.db.get(profile!._id)))!.name,
    name: 'Profile C',
    cookiesJson: '[{"name":"sessionid","value":"updated","domain":".instagram.com","path":"/"}]',
  })
  expect(updated).toMatchObject({
    cookiesJson: '[{"name":"sessionid","value":"updated","domain":".instagram.com","path":"/"}]',
  })

  const cleared = await t.mutation(internal.profiles.mutations.updateByNameInternal, {
    oldName: (await t.run(ctx => ctx.db.get(profile!._id)))!.name,
    name: 'Profile C',
    cookiesJson: '   ',
  })
  expect(cleared?.cookiesJson).toBeUndefined()
})

test('editing other fields preserves cookies saved during browser shutdown', async () => {
  const t = createConvexTest()
  const profile = await seedProfile(t, { name: 'Live profile', cookiesJson: 'old' })
  await t.mutation(internal.profiles.mutations.updateByNameInternal, {
    oldName: profile!.name, name: profile!.name, cookiesJson: 'fresh',
  })
  const updated = await t.mutation(internal.profiles.mutations.updateByNameInternal, {
    oldName: profile!.name, name: 'Renamed profile', proxy: '',
  })
  expect(updated?.cookiesJson).toBe('fresh')
})

test('model batch creation assigns distinct proxy slots and is atomic when capacity is short', async () => {
  const t = createConvexTest()
  const model = await seedModel(t, 'Model A')
  await t.run(ctx => ctx.db.insert('proxies', { name: 'Malformed', proxy: 'http://bad/path',
    proxyType: 'http', createdAt: 1 }))
  await t.mutation(api.proxies.create, { name: 'P1', proxy: '1.2.3.4:8080:user:pass', proxyType: 'http' })
  await t.mutation(internal.igAccounts.importEncryptedInternal, { rows:
    ['one', 'two', 'three', 'four'].map((_, index) => ({
      usernameHash: String(index + 1).repeat(64), ciphertext: `v1.encrypted-${index}`,
    })) })
  const accounts = (await t.query(internal.igAccounts.availableInternal, { count: 4 })).page
  const created = await t.mutation(internal.profiles.mutations.createForModelInternal,
    { modelId: model!._id, accounts: accounts.slice(0, 3).map((account, index) =>
      ({ id: account._id, username: ['one', 'two', 'three'][index] })) })
  expect(created).toHaveLength(3)
  const rows = await t.query(internal.profiles.queries.listInternal, {})
  expect(rows).toHaveLength(3)
  expect(rows.every(row => row.modelId === model!._id)).toBe(true)
  expect(rows.map(row => row.igAccountId)).toEqual(accounts.slice(0, 3).map(account => account._id))
  expect((await t.query(api.profiles.queries.modelOptions, {})).filter(row => row.modelId === model!._id))
    .toHaveLength(3)
  expect((await t.query(internal.igAccounts.availableInternal, { count: 4 })).page).toHaveLength(1)
  await expect(t.mutation(internal.profiles.mutations.createForModelInternal,
    { modelId: model!._id, accounts: [{ id: accounts[3]._id, username: 'four' }] })).rejects.toThrow(/capacity/)
  expect(await t.query(internal.profiles.queries.listInternal, {})).toHaveLength(3)
  expect((await t.query(internal.igAccounts.availableInternal, { count: 4 })).page).toHaveLength(1)
})

test('model batch creation can use a previously login-only proxy', async () => {
  const t = createConvexTest()
  const model = await seedModel(t, 'Model B')
  await t.run(ctx => ctx.db.insert('proxies', { name: 'Imported', proxy: 'http://example.test:8080', proxyType: 'http', purpose: 'login', country: 'us', createdAt: 1 }))
  await t.mutation(internal.igAccounts.importEncryptedInternal, { rows: [
    { usernameHash: 'f'.repeat(64), ciphertext: 'v1.encrypted' },
  ] })
  const [account] = (await t.query(internal.igAccounts.availableInternal, { count: 1 })).page
  const [assigned] = await t.mutation(internal.profiles.mutations.createForModelInternal, {
    modelId: model!._id, accounts: [{ id: account._id, username: 'model_account' }],
  })
  const profile = await t.run(ctx => ctx.db.get(assigned.profileId))
  expect(profile?.proxy).toBe('http://example.test:8080')
})

test('migration preserves existing jars and session ownership and never restores cleared cookies', async () => {
  const t = createConvexTest()
  const cookiesJson = '[{"name":"sessionid","domain":".instagram.com","value":"saved"}]'
  const profileId = await t.run(ctx => ctx.db.insert('profiles', {
    name: 'moving', createdAt: 1, inUse: false, cookiesJson, instagramSessionId: 'saved',
    browserSessionRevision: 7,
  }))
  const internalRead = () => t.query(internal.profiles.queries.getByIdInternal, { profileId })
  expect(await internalRead()).toMatchObject({ cookiesJson, instagramSessionId: 'saved' })
  await t.mutation(internal.profiles.mutations.migrateRuntime, {})
  const row = await t.run(ctx => ctx.db.get(profileId))
  expect(row).not.toHaveProperty('cookiesJson')
  expect(row).not.toHaveProperty('instagramSessionId')
  expect(row).toMatchObject({ hasInstagramSession: true, browserSessionRevision: 7 })
  expect(await internalRead()).toMatchObject({ cookiesJson, instagramSessionId: 'saved' })
  const editor = await t.query(api.profiles.queries.getById, { profileId })
  expect(editor?.cookiesJson).toBe(cookiesJson)
  expect(editor).not.toHaveProperty('instagramSessionId')
  await t.mutation(internal.profiles.mutations.updateByNameInternal, { name: 'moving', oldName: 'moving', cookiesJson: '' })
  await t.mutation(internal.profiles.mutations.migrateRuntime, {})
  expect(await t.run(ctx => ctx.db.query('profileCookies').unique())).toBeNull()
  expect((await internalRead())?.hasInstagramSession).toBe(false)
})
