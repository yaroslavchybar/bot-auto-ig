import {
  defaultRoutine,
  validateRoutine,
  type RoutinePolicy,
} from '../../../../convex/routinePolicy'
import type { Id } from '../../../../convex/_generated/dataModel'
import { isBrowsingSetting } from '../../../../server/shared/browsingSettings'

export function routineDraft(saved?: RoutinePolicy): RoutinePolicy {
  const initial = saved ?? defaultRoutine
  const { warmup_topics, ...activity } = initial.activity
  return {
    headless: initial.headless,
    warmupMinPosts: initial.warmupMinPosts,
    warmupMaxPosts: initial.warmupMaxPosts,
    activity: Object.fromEntries(
      Object.entries(activity).filter(([key]) => isBrowsingSetting(key)),
    ),
    interests:
      initial.interests?.map(({ label }) => ({ label })) ??
      (typeof warmup_topics === 'string' && warmup_topics.trim()
        ? [{ label: warmup_topics.trim().slice(0, 300) }]
        : []),
  }
}

export function routinePayload(name: string, modelIds: Id<'models'>[], policy: RoutinePolicy) {
  validateRoutine(policy)
  return { name: name.trim(), modelIds, routine: policy }
}

export function routineProblem(policy: RoutinePolicy) {
  try {
    validateRoutine(policy)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}
