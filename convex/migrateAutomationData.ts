import { internal } from './_generated/api'
import { internalMutation } from './_generated/server'
import { currentRoutine, retired } from './retiredFields'
import { SCAN_BATCH_BYTES } from '../server/shared/pagination'

const tables = [
  'models', 'modelSetupStates', 'modelSetupGroupNames', 'automations', 'accountProgress', 'profiles',
  'profileCookies', 'analyticsDays', 'analyticsHistory',
] as const

export const run = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const table of tables) {
      const name = table.startsWith('model')
        ? 'remove-model-names-v1-' + table
        : table === 'automations' ? 'restore-content-interests-v1' : 'simplify-automations-v1-' + table
      const state = await ctx.db.query('runtimeMigrations').withIndex('by_name', q => q.eq('name', name)).unique()
      if (state?.done) continue
      const batch = await ctx.db.query(table).paginate({
        cursor: state?.cursor ?? null, numItems: 100, maximumBytesRead: SCAN_BATCH_BYTES,
      })
      for (const row of batch.page) {
        if (table === 'modelSetupGroupNames') {
          await ctx.db.delete(row._id)
        } else if ('routine' in row && row.routine) {
          await ctx.db.patch(row._id, { routine: currentRoutine(row.routine) })
        } else if ('counts' in row) {
          const { follows, warmupMinutes } = row.counts
          await ctx.db.patch(row._id, { counts: { follows, warmupMinutes } })
        } else if ('totals' in row) {
          const { follows, warmupMinutes } = row.totals
          await ctx.db.patch(row._id, { totals: { follows, warmupMinutes } })
        } else if (table !== 'automations' && table !== 'analyticsDays' && table !== 'analyticsHistory') {
          const keys = Object.keys(retired[table]).filter(key => key in row)
          if ('postSourceIds' in row) {
            if (row.pending?.kind === 'username' || row.pending?.kind === 'fullName')
              keys.push('pending', 'error')
            else if (!row.pending && /^(Username is unavailable|Browser (username|fullName) )/.test(row.error ?? ''))
              keys.push('error')
          }
          if (keys.length) await ctx.db.patch(row._id, Object.fromEntries(keys.map(key => [key, undefined])))
        }
      }
      const progress = { name, cursor: batch.continueCursor, done: batch.isDone }
      if (state) await ctx.db.patch(state._id, progress)
      else await ctx.db.insert('runtimeMigrations', progress)
      if (!batch.isDone || table !== tables.at(-1)) {
        await ctx.scheduler.runAfter(0, internal.migrateAutomationData.run, {})
      }
      return
    }
  },
})
