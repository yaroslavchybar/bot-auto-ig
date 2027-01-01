import { expect, test } from 'vite-plus/test'
import { internal } from '../_generated/api'
import { defaultRoutine } from '../routinePolicy'
import { createConvexTest, seedModel, seedProfile } from '../../tests/convex/helpers'

test('profile deletion removes all owned state and preserves other profiles', async () => {
  const t = createConvexTest()
  const profile = (await seedProfile(t, { name: 'Delete' }))!
  const other = (await seedProfile(t, { name: 'Keep' }))!
  const model = (await seedModel(t))!
  const rows = await t.run(async (ctx) => {
    const result = []
    for (const p of [profile, other]) {
      const id = p._id
      const ids = [
        await ctx.db.insert('accountProgress', {
          profileId: id,

          activeDays: 4,
          nextRunAt: 0,
          updatedAt: 1, }),
        await ctx.db.insert('warmupStates', {
          profileId: id,
          day: 4,
          date: '',
          runsToday: 1,
          todayMinutes: 20,
          activeRun: { id: 'run', minutes: 5, restMinutes: 10 }, }),
        await ctx.db.insert('modelSetupStates', {
          profileId: id,
          modelId: model._id,
          startedAt: 1,
          postSourceIds: [],
          postDates: [], }),
        await ctx.db.insert('modelSetupStates', {
          profileId: id,
          modelId: model._id,
          startedAt: 2,
          postSourceIds: [],
          postDates: [], }),
        await ctx.db.insert('proxyProfileAssignments', {
          profileId: id,
          name: p.name,
          proxy: '127.0.0.1:8080',
          proxyType: 'http', }),
      ]
      result.push(ids)
    }
    return result
  })
  const automationId = await t.run(async (ctx) =>
    ctx.db.insert('automations', {
      name: 'Automation',
      createdAt: 1,
      updatedAt: 1,
      routine: defaultRoutine,
    }),
  )
  const remove = () => t.mutation(internal.profiles.mutations.removeByIdInternal, { profileId: profile._id })
  await expect(remove()).rejects.toThrow(/Begin profile deletion/)
  await t.mutation(internal.profiles.mutations.beginDeleteInternal, { name: profile.name })
  expect(await t.run((ctx) => ctx.db.get(rows[0]![0]!))).not.toBeNull()
  await remove()
  await remove()
  for (const id of rows[0]!) expect(await t.run((ctx) => ctx.db.get(id))).toBeNull()
  for (const id of rows[1]!) expect(await t.run((ctx) => ctx.db.get(id))).not.toBeNull()
  expect(await t.run((ctx) => ctx.db.get(automationId))).not.toBeNull()
  expect(await t.run((ctx) => ctx.db.get(model._id))).not.toBeNull()
  expect(await t.run((ctx) => ctx.db.get(profile._id))).toBeNull()
})

test('deletion removes linked accounts and preserves saved proxies', async () => {
  const t = createConvexTest()
  const profile = (await seedProfile(t))!
  const { proxyId, accountId } = await t.run(async (ctx) => {
    const accountId = await ctx.db.insert('igAccounts', {
      profileId: profile._id,
      status: 'assigned',
      usernameHash: 'test',
      ciphertext: 'encrypted',
      createdAt: 1, })
    const proxyId = await ctx.db.insert('proxies', {
      name: 'Shared proxy',
      proxy: '127.0.0.1:8080',
      proxyType: 'http',
      createdAt: 1,
    })
    return { proxyId, accountId }
  })
  await t.mutation(internal.profiles.mutations.beginDeleteInternal, { name: profile.name })
  await t.mutation(internal.profiles.mutations.removeByIdInternal, { profileId: profile._id })
  const proxy = await t.run((ctx) => ctx.db.get(proxyId))
  expect(proxy).toMatchObject({ name: 'Shared proxy' })
  expect(await t.run((ctx) => ctx.db.get(accountId))).toBeNull()
})

test('retrying deletion by id also removes state left by an already deleted profile', async () => {
  const t = createConvexTest()
  const profile = (await seedProfile(t))!
  const id = await t.run(async (ctx) => {
    await ctx.db.delete(profile._id)
    return ctx.db.insert('warmupStates', {
      profileId: profile._id,
      day: 1,
      date: '',
      runsToday: 0,
      todayMinutes: 10, })
  })
  await t.mutation(internal.profiles.mutations.removeByIdInternal, { profileId: profile._id })
  expect(await t.run((ctx) => ctx.db.get(id))).toBeNull()
})
