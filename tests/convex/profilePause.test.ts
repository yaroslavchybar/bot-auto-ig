import { afterEach, expect, test, vi } from 'vite-plus/test'
import { api, internal } from '../../convex/_generated/api'
import { createConvexTest, seedAutomation } from './helpers'
import { defaultRoutine } from '../../convex/routinePolicy'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})

async function setup() {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-10-12T12:00:00Z'))
  vi.stubEnv('INTERNAL_API_KEY', 'test')
  const t = createConvexTest()
  const ids = await t.run(async (ctx) => {
    const modelId = await ctx.db.insert('models', { name: 'model', createdAt: 0 })
    const profileId = await ctx.db.insert('profiles', {
      name: 'profile',
      inUse: false,
      igLoggedIn: true,
      createdAt: 0,
      proxy: 'http://proxy.test:8000',
      proxyType: 'http',
      modelId: modelId,
    })
    return { profileId, modelId }
  })
  const automation = (await seedAutomation(t, { modelIds: [ids.modelId], routine: defaultRoutine }))!
  const pause = (paused: boolean) =>
    t.mutation(api.profiles.mutations.setPaused, { profileId: ids.profileId, paused })
  return { t, ...ids, automation, pause }
}

test('pause blocks automation and warm-up while preserving login', async () => {
  const s = await setup()
  const args = { bridgeToken: 'test', automationId: s.automation._id, profileId: s.profileId }
  expect(await s.t.query(api.routines.access, args)).toBe(true)
  await s.pause(true)
  expect(await s.t.query(api.routines.access, args)).toBe(false)
  expect(
    await s.t.mutation(internal.warmup.mutations.beginRunInternal, {
      profileId: s.profileId,
      automationId: String(s.automation._id),
      runId: 'paused-run',
      minMinutes: 10,
      maxMinutes: 20,
      sessionMinMinutes: 5,
      sessionMaxMinutes: 10,
      restMinMinutes: 60,
      restMaxMinutes: 120,
    }),
  ).toMatchObject({ minutes: 0 })
  expect(await s.t.run((ctx) => ctx.db.query('warmupStates').unique())).toBeNull()
  expect(
    (await s.t.query(api.profiles.queries.listPage, { search: '', cursor: null, pageSize: 25 }))
      .page[0].paused,
  ).toBe(true)
  await s.pause(false)
  expect(await s.t.query(api.routines.access, args)).toBe(true)
})

test('automation pause controls and the profile menu share one persistent flag', async () => {
  const s = await setup()
  await s.t.mutation(api.routines.setAccount, { profileId: s.profileId, paused: true })
  expect((await s.t.run((ctx) => ctx.db.get(s.profileId)))?.paused).toBe(true)
  await s.pause(false)
  expect(await s.t.run(ctx => ctx.db.query('accountProgress').unique())).not.toHaveProperty('paused')
  await s.pause(true)
  await s.t.mutation(api.routines.setAccount, { profileId: s.profileId, paused: false })
  expect((await s.t.run((ctx) => ctx.db.get(s.profileId)))?.paused).toBe(false)
})
