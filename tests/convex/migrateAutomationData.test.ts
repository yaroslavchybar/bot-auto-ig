import { expect, test, vi } from 'vite-plus/test'
import { api, internal } from '../../convex/_generated/api'
import { defaultRoutine } from '../../convex/routinePolicy'
import { createConvexTest } from './helpers'

test('migration preserves schedules, budgets, tags, cookies, post progress and activity across pages', async () => {
  vi.useFakeTimers()
  try {
    const t = createConvexTest()
    const routine = {
      ...defaultRoutine, activity: { session_min_minutes: 4 },
      interests: [{ label: 'Fishing', description: 'Angling trips' }, { label: 'Art', description: 'Art' }], warmupMinPosts: 4,
      ai: { interestMatch: { model: 'liquid/d1-ultra', prompt: 'Only fishing and art.' } },
    }
    const ids = await t.run(async ctx => {
      const modelId = await ctx.db.insert('models', { name: 'Test', createdAt: 1 })
      const profileId = await ctx.db.insert('profiles', {
        name: 'Test', inUse: false, createdAt: 1, modelId,
        hasInstagramSession: true, scraperCooldownUntil: 50, outreachReady: true,
      })
      const automation = await ctx.db.insert('automations', {
        name: 'Test', createdAt: 1, updatedAt: 1, modelIds: [modelId],
        routine: { ...routine, interests: [routine.interests[0], { label: 'Art' }],
          initialDms: 3, maxDms: 30, outreachEnabled: true, outreach: { message: 'Hi' }, ai: { ...routine.ai, profileScreening: {}, leadPostPerson: {} } },
      })
      const progress = await ctx.db.insert('accountProgress', {
        profileId, activeDays: 12, nextRunAt: 1500, updatedAt: 1, outreachUsedToday: 2, outreachAllowanceToday: 3,
      })
      const setup = await ctx.db.insert('modelSetupStates', {
        profileId, modelId, startedAt: 1, postDates: ['2026-01-01'], postSourceIds: ['s'], outreachReadyMarked: true,
      })
      const cookies = await ctx.db.insert('profileCookies', { profileId, cookiesJson: '[]', instagramSessionId: 'old' })
      const totals = { follows: 3, warmupMinutes: 6, dms: 2, scraperRequests: 7 }
      const history = await ctx.db.insert('analyticsHistory', { startedAt: 1, totals })
      for (let day = 0; day < 101; day++)
        await ctx.db.insert('analyticsDays', { date: String(day), counts: totals })
      return { automation, progress, setup, cookies, history, profileId }
    })
    expect((await t.query(api.automations.queries.list, {}))[0]?.routine).toEqual(routine)
    for (let pass = 0; pass < 2; pass++) {
      await t.mutation(internal.migrateAutomationData.run, {})
      await t.finishAllScheduledFunctions(() => vi.runAllTimers())
    }
    await t.run(async ctx => {
      expect((await ctx.db.get(ids.automation))?.routine).toEqual(routine)
      const profile = await ctx.db.get(ids.profileId)
      expect(profile).not.toHaveProperty('scraperCooldownUntil')
      expect(profile).not.toHaveProperty('outreachReady')
      const progress = await ctx.db.get(ids.progress)
      expect(progress).toMatchObject({ activeDays: 12, nextRunAt: 1500 })
      expect(progress).not.toHaveProperty('outreachUsedToday')
      const setup = await ctx.db.get(ids.setup)
      expect(setup?.postSourceIds).toEqual(['s'])
      expect(setup).not.toHaveProperty('outreachReadyMarked')
      const cookies = await ctx.db.get(ids.cookies)
      expect(cookies?.cookiesJson).toBe('[]')
      expect(cookies).not.toHaveProperty('instagramSessionId')
      const counts = { follows: 3, warmupMinutes: 6 }
      expect((await ctx.db.get(ids.history))?.totals).toEqual(counts)
      const days = await ctx.db.query('analyticsDays').collect()
      expect(days).toHaveLength(101)
      for (const day of days) expect(day.counts).toEqual(counts)
    })
  } finally {
    vi.useRealTimers()
  }
})
