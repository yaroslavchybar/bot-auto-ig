import { afterEach, expect, test, vi } from 'vite-plus/test'
import { api } from '../../convex/_generated/api'
import { createConvexTest } from './helpers'
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

test('maintenance includes only deleting and renaming profiles', async () => {
  vi.stubEnv('INTERNAL_API_KEY', 'test-bridge')
  const t = createConvexTest()
  const args = { bridgeToken: 'test-bridge' }
  const [deleting, renaming] = await t.run(async (ctx) => {
    await ctx.db.insert('profiles', { name: 'idle', inUse: false, createdAt: 0 })
    return Promise.all([
      ctx.db.insert('profiles', {
        name: 'delete',
        inUse: false,
        createdAt: 0,
        status: 'deleting',
      }),
      ctx.db.insert('profiles', {
        name: 'rename',
        inUse: false,
        createdAt: 0,
        pendingRenameFrom: 'old',
      }),
    ])
  })
  expect(new Set((await t.query(api.profiles.queries.maintenanceWork, args)).profileIds)).toEqual(
    new Set([deleting, renaming]),
  )
  await t.run(async (ctx) => {
    await ctx.db.delete(deleting)
    await ctx.db.patch(renaming, { pendingRenameFrom: undefined })
  })
  expect(await t.query(api.profiles.queries.maintenanceWork, args)).toEqual({
    profileIds: [],
    contentKeys: [],
  })
})
