import { test, expect } from 'vite-plus/test'
import { api, internal } from '../../convex/_generated/api'
import { defaultRoutine, validateRoutine } from '../../convex/routinePolicy'
import { createConvexTest, seedModel, seedProfile } from './helpers'
import { afterDays, modelAction, modelDay, modelMidnight } from '../../server/shared/modelSchedule'

test('managed profiles inherit creation defaults and bulk changes require current membership', async () => {
  const t = createConvexTest()
  const model = (await t.mutation(api.models.create, {
    name: 'Team',
    pauseNewProfiles: true,
    defaultOs: 'macos',
  }))!
  await t.mutation(api.proxies.create, { name: 'A', proxy: '1.2.3.4:8080', proxyType: 'http' })
  await t.mutation(internal.igAccounts.importEncryptedInternal, {
    rows: [{ usernameHash: 'a'.repeat(64), ciphertext: 'encrypted-data' }],
  })
  const [account] = (await t.query(internal.igAccounts.availableInternal, { count: 1 })).page
  const [{ profileId }] = await t.mutation(internal.profiles.mutations.createForModelInternal, {
    modelId: model._id,
    accounts: [{ id: account._id, username: 'test' }],
  })
  expect(await t.run((ctx) => ctx.db.get(profileId))).toMatchObject({
    paused: true,
    fingerprintOs: 'macos',
    igAccountId: account._id,
  })
  const args = { profileIds: [profileId], from: model._id }
  await t.mutation(api.profiles.mutations.manage, { ...args, action: 'resume' })
  const { page } = await t.query(api.models.profiles, {
    modelId: model._id,
    paginationOpts: { numItems: 50, cursor: null },
  })
  expect(page[0]).toMatchObject({ paused: false, loggedIn: false, hasAccount: true })
  expect(JSON.stringify(page)).not.toMatch(/encrypted-data|1\.2\.3\.4/)
  await t.mutation(api.profiles.mutations.manage, { ...args, action: 'remove' })
  await expect(
    t.mutation(api.profiles.mutations.manage, { ...args, action: 'pause' }),
  ).rejects.toThrow(/assignment changed/)
  expect(
    (
      await t.query(api.models.profiles, {
        modelId: null,
        paginationOpts: { numItems: 50, cursor: null },
      })
    ).page[0]?.id,
  ).toBe(profileId)
})

test('a profile returning from another model retains its publications and cadence', async () => {
  const t = createConvexTest()
  const modelId = (await seedModel(t))!._id
  const other = (await seedModel(t, 'Other'))!._id
  const profileId = (await seedProfile(t))!._id
  const automation = await t.mutation(api.automations.mutations.create, {
    modelIds: [modelId],
    name: 'Team',
    routine: { ...defaultRoutine, activity: { post_interval_days: 3, setup_enabled: false } },
  })
  const startedAt = Date.now() - 10 * 86400000
  const enroll = (id: typeof modelId) =>
    t.mutation(internal.modelSetup.modelSetupEnrollInternal, { profileId, modelId: id, startedAt })
  const move = (from: typeof modelId | null, destination: typeof modelId) =>
    t.mutation(api.profiles.mutations.manage, {
      profileIds: [profileId],
      from,
      action: 'move',
      destination,
    })
  await move(null, modelId)
  await enroll(modelId)
  const yesterday = afterDays(modelDay(Date.now()), -1)
  await t.mutation(internal.modelSetup.modelSetupPatchInternal, {
    profileId,
    modelId,
    patch: { postSourceIds: ['image'], postDates: [yesterday] },
    clear: [],
  })
  await move(modelId, other)
  await enroll(other)
  const history = await t.query(api.models.publications, {
    modelId,
    sourceId: 'image',
    archived: true,
    paginationOpts: { numItems: 10, cursor: null },
  })
  expect(history.page[0]).toMatchObject({ profileId, date: yesterday })
  await move(other, modelId)
  await enroll(modelId)
  expect(await t.query(internal.modelSetup.modelSetupByProfile, { profileId })).toMatchObject({
    postSourceIds: ['image'],
    postDates: [yesterday],
    postingDue: false,
    setupEnabled: false,
  })
  await t.mutation(api.models.remove, { id: modelId })
  expect(await t.run((ctx) => ctx.db.get(automation!._id))).toBeNull()
  expect(await t.run((ctx) => ctx.db.query('modelPostHistory').collect())).toEqual([])
})

test('model actions use Kyiv calendar dates and respect disabled features and limits', () => {
  const startedAt = Date.parse('2026-03-26T22:30:00Z')
  const p = { startedAt, posts: 0, postTarget: 3 }
  expect(modelAction(p, {})).toEqual({ name: 'Profile setup', date: '2026-03-29' })
  expect(modelAction(p, { setup_enabled: false })).toEqual({
    name: 'Publish photo',
    date: '2026-03-30',
  })
  expect(modelMidnight('2026-03-30')).toBe(Date.parse('2026-03-29T21:00:00Z'))
  expect(modelAction({ ...p, avatarDone: true, posts: 3 }, {})).toBeUndefined()
  expect(modelAction({ ...p, avatarDone: true }, { posting_enabled: false })).toBeUndefined()
  for (const value of [0, 1.5, 366])
    expect(() =>
      validateRoutine({ ...defaultRoutine, activity: { post_interval_days: value } }),
    ).toThrow()
})
