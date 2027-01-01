import type { Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'

export async function deleteProfileData(ctx: MutationCtx, profileId: Id<'profiles'>) {
  const accounts = await ctx.db
    .query('igAccounts')
    .withIndex('by_profile', (q) => q.eq('profileId', profileId))
    .collect()
  for (const account of accounts) await ctx.db.delete(account._id)
  for (const table of [
    'accountProgress',
    'warmupStates',
    'modelSetupStates',
    'modelPostHistory',
    'profileCookies',
    'proxyProfileAssignments',
  ] as const) {
    const rows = await ctx.db
      .query(table)
      .withIndex('by_profile', (q) => q.eq('profileId', profileId))
      .collect()
    for (const row of rows) await ctx.db.delete(row._id)
  }
}