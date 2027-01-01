import { validateBrowsingRanges } from '../server/shared/browsingSettings'
import { v } from 'convex/values'
import { validateInterests } from '../server/shared/interests'
import { validateAiSettings } from '../server/shared/aiSettings'

export const routineValidator = v.object({
  activity: v.record(v.string(), v.union(v.number(), v.boolean(), v.string())),
  interests: v.optional(v.array(v.object({ label: v.string(), description: v.string() }))),
  ai: v.optional(v.object({
    interestMatch: v.optional(v.object({ model: v.string(), prompt: v.string() })),
  })),
  headless: v.boolean(),
  warmupMinPosts: v.optional(v.number()),
  warmupMaxPosts: v.optional(v.number()),
})

export type RoutinePolicy = typeof routineValidator.type
export const defaultRoutine: RoutinePolicy = {
  activity: {},
  headless: false,
  warmupMinPosts: 9,
  warmupMaxPosts: 9,
}

export const warmupPostRange = (p?: Pick<RoutinePolicy, 'warmupMinPosts' | 'warmupMaxPosts'>) =>
  [p?.warmupMinPosts ?? 9, p?.warmupMaxPosts ?? 9] as const
export const randomInRange = ([min, max]: readonly [number, number]) =>
  min + Math.floor(Math.random() * (max - min + 1))

export function validateRoutine(p: RoutinePolicy) {
  validateAiSettings(p.ai)
  validateInterests(p.interests ?? [])
  const [min, max] = warmupPostRange(p)
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 3 || max < min || max > 100)
    throw new Error('Post target must be 3–100, with min no greater than max')
  for (const [key, value] of Object.entries(p.activity)) {
    if (typeof value === 'string' && (key !== 'warmup_topics' || value.length > 1000))
      throw new Error(`Invalid activity setting: ${key}`)
    if (typeof value === 'number' && (!Number.isFinite(value) || value < 0 || value > 1440))
      throw new Error(`Invalid activity setting: ${key}`)
  }
  validateBrowsingRanges(p.activity)
}

export const dayKey = (now = Date.now()) => new Date(now).toISOString().slice(0, 10)