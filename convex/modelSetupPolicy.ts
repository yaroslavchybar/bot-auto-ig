import type { Id } from './_generated/dataModel'
import type { MutationCtx, QueryCtx } from './_generated/server'
import { randomInRange, warmupPostRange, type RoutinePolicy } from './routinePolicy'

export async function modelRoutine(ctx: QueryCtx, modelId: Id<'models'>) {
  return (await ctx.db.query('automations').collect())
    .find(row => row.routine && row.modelIds?.includes(modelId))?.routine
}

export async function updateWarmupPostTargets(ctx: MutationCtx, modelId: Id<'models'>, policy: RoutinePolicy) {
  const states = await ctx.db.query('modelSetupStates')
    .withIndex('by_model', q => q.eq('modelId', modelId)).collect()
  for (const state of states) {
    if (state.postSourceIds.length >= (state.postTarget ?? 9)) continue
    const profile = await ctx.db.get(state.profileId)
    if (profile?.modelId !== modelId) continue
    const postTarget = randomInRange(warmupPostRange(policy))
    await ctx.db.patch(state._id, { postTarget })
  }
}
