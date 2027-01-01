import { expect, test } from 'vite-plus/test'

import { api, internal } from '../../convex/_generated/api'
import { createConvexTest, insertDoc, seedProfile } from './helpers'

test('TXT import normalizes proxies, skips duplicates, and defaults to three profiles', async () => {
  const t = createConvexTest()
  const result = await t.mutation(api.proxies.importMany, {
    text: '203.0.113.10:5432:demo:example\n203.0.113.10:5432:demo:example',
    proxyType: 'http',
  })
  expect(result).toEqual({ imported: 1, skipped: 1 })
  const rows = (await t.query(api.proxies.listPage, { search: '', cursor: null, pageSize: 100 })).page
  expect(rows[0]).not.toHaveProperty('country')
  expect(rows[0]).toMatchObject({ maxProfiles: 3,
    proxy: 'http://demo:example@203.0.113.10:5432' })
})

test('imported proxies keep protocol and support profile assignments', async () => {
  const t = createConvexTest()
  await t.mutation(api.proxies.importMany, {
    text: 'gate.example.com:1080:login:secret', proxyType: 'socks5',
  })
  const [saved] = (await t.query(api.proxies.listPage, { search: '', cursor: null, pageSize: 100 })).page
  expect(saved).toMatchObject({ proxyType: 'socks5',
    proxy: 'socks5://login:secret@gate.example.com:1080' })
  await seedProfile(t, { name: 'Assigned', proxy: saved.proxy, proxyType: saved.proxyType })
  const result = await t.query(api.proxies.listPage, { search: '', cursor: null, pageSize: 100 })
  expect(result.page[0].usage).toEqual({ count: 1, profileNames: ['Assigned'] })
})

test('saving a profile auto-saves its proxy once', async () => {
  const t = createConvexTest()
  await seedProfile(t, {
    name: 'Profile A',
    proxy: 'http://host-a:8080:user:pass',
    proxyType: 'http',
  })
  await seedProfile(t, {
    name: 'Profile B',
    proxy: 'http://host-a:8080:user:pass',
    proxyType: 'http',
  })

  const rows = (await t.query(api.proxies.listPage, { search: '', cursor: null, pageSize: 100 })).page
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    name: 'Profile A',
    proxy: 'http://user:pass@host-a:8080',
    proxyType: 'http',
  })
})

test('updating a profile with a new proxy auto-saves it', async () => {
  const t = createConvexTest()
  const profile = await seedProfile(t, { name: 'Profile A' })

  await t.mutation(internal.profiles.mutations.updateByNameInternal, {
    oldName: (await t.run(ctx => ctx.db.get(profile!._id)))!.name,
    name: 'Profile A',
    proxy: 'socks5://host-b:1080:user:pass',
    proxyType: 'socks5',
  })

  const rows = (await t.query(api.proxies.listPage, { search: '', cursor: null, pageSize: 100 })).page
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    proxy: 'socks5://user:pass@host-b:1080',
    proxyType: 'socks5',
  })
})


test('proxies default to a limit of 3 and accept a custom limit', async () => {
  const t = createConvexTest()
  const a = await t.mutation(api.proxies.create, {
    name: 'Proxy A',
    proxy: 'http://a:8080:user:pass',
    proxyType: 'http',
  })
  const b = await t.mutation(api.proxies.create, {
    name: 'Proxy B',
    proxy: 'http://b:8080:user:pass',
    proxyType: 'http',
    maxProfiles: 1,
  })

  expect(a).toMatchObject({ maxProfiles: 3 })
  expect(b).toMatchObject({ maxProfiles: 1 })

  await expect(
    t.mutation(api.proxies.create, {
      name: 'Proxy C',
      proxy: 'http://c:8080',
      proxyType: 'http',
      maxProfiles: 0,
    }),
  ).rejects.toThrow()
})

test('blocks assigning a proxy that reached its limit', async () => {
  const t = createConvexTest()
  await t.mutation(api.proxies.create, {
    name: 'Solo',
    proxy: 'http://solo:8080:user:pass',
    proxyType: 'http',
    maxProfiles: 1,
  })
  await seedProfile(t, {
    name: 'Profile A',
    proxy: 'http://solo:8080:user:pass',
    proxyType: 'http',
  })

  await expect(
    seedProfile(t, {
      name: 'Profile B',
      proxy: 'http://solo:8080:user:pass',
      proxyType: 'http',
    }),
  ).rejects.toThrow(/already used by 1 profile/)
})

test('bare host:port values dedup against canonical rows', async () => {
  const t = createConvexTest()
  await seedProfile(t, {
    name: 'Profile A',
    proxy: 'host-a:8080:user:pass',
    proxyType: 'http',
  })
  await seedProfile(t, {
    name: 'Profile B',
    proxy: 'http://host-a:8080:user:pass',
    proxyType: 'http',
  })

  const rows = (await t.query(api.proxies.listPage, { search: '', cursor: null, pageSize: 100 })).page
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({
    proxy: 'http://user:pass@host-a:8080',
    proxyType: 'http',
  })
})

test('edits that keep the current proxy pass even at the limit', async () => {
  const t = createConvexTest()
  let firstId: unknown
  for (const name of ['Legacy A', 'Legacy B']) {
    const row = await insertDoc(t, 'profiles', {
      createdAt: Date.now(),
      name,
      proxy: 'http://legacy:8080:user:pass',
      proxyType: 'http',
      status: 'idle',
      inUse: false,
    })
    firstId ??= row!._id
  }
  await t.mutation(api.proxies.create, {
    name: 'Legacy proxy',
    proxy: 'http://legacy:8080:user:pass',
    proxyType: 'http',
    maxProfiles: 1,
  })

  const updated = await t.mutation(internal.profiles.mutations.updateByNameInternal, {
    oldName: 'Legacy A',
    name: 'Legacy A renamed',
  })
  expect(updated).toMatchObject({ name: 'Legacy A renamed' })
})

test('migration merges both proxy categories without changing assignments or limits', async () => {
  const t = createConvexTest()
  const profile = (await seedProfile(t, { name: 'Existing', proxy: 'http://used.test:8080', proxyType: 'http' }))!
  const accountId = await t.run(async ctx => {
    const id = await ctx.db.insert('igAccounts', {
      profileId: profile._id, usernameHash: 'user', ciphertext: 'stored', createdAt: 1,
      status: 'assigned', retryAfter: 5000, error: 'Old retry',
    })
    const saved = (await ctx.db.query('proxies').unique())!
    await ctx.db.insert('runtimeMigrations', { name: 'manual-login-v1-proxies', cursor: '', done: true })
    await ctx.db.patch(saved._id, { purpose: 'work', maxProfiles: 1 })
    await ctx.db.insert('proxies', {
      name: 'Second', proxy: 'http://free.test:8080', proxyType: 'http', country: 'us',
      maxProfiles: 2, createdAt: 1, purpose: 'login',
      loginClaim: { accountId: id, token: 'old', expiresAt: 1 },
      loginCooldownUntil: 5000, loginCooldownAccountId: id,
    })
    return id
  })
  for (const table of ['proxies', 'igAccounts'] as const) {
    await t.mutation(internal.igAccounts.migrateLoginFields, { table })
    await t.mutation(internal.igAccounts.migrateLoginFields, { table })
  }
  const account = await t.run(ctx => ctx.db.get(accountId))
  expect(account).toMatchObject({ status: 'assigned', profileId: profile._id, ciphertext: 'stored' })
  expect(account).not.toHaveProperty('retryAfter')
  expect(account).not.toHaveProperty('error')
  const rows = await t.run(ctx => ctx.db.query('proxies').collect())
  expect(rows).toHaveLength(2)
  for (const row of rows)
    for (const field of ['country', 'purpose', 'loginClaim', 'loginCooldownUntil', 'loginCooldownAccountId'])
      expect(row).not.toHaveProperty(field)
  const result = await t.query(api.proxies.listPage, { search: '', cursor: null, pageSize: 100 })
  expect(result.page.find(p => p.proxy === 'http://used.test:8080')).toMatchObject({
    maxProfiles: 1, usage: { count: 1, profileNames: ['Existing'] },
  })
  expect(result.page.find(p => p.name === 'Second')).toMatchObject({
    maxProfiles: 2, usage: { count: 0 },
  })
})
