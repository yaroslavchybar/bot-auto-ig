import { v } from 'convex/values'
import { routineValidator, type RoutinePolicy } from './routinePolicy'

const oldNumber = v.optional(v.number())
const oldString = v.optional(v.string())
const oldFlag = v.optional(v.boolean())

export const retired = {
  profiles: {
    hasInstagramSession: oldFlag,
    outreachReady: oldFlag,
    scraperRateLimitCount: oldNumber,
    scraperCooldownUntil: oldNumber,
  },
  profileCookies: { instagramSessionId: oldString },
  models: {
    baseFullName: oldString,
    fullNameVariations: v.optional(v.array(v.string())),
    usernames: v.optional(v.array(v.string())),
  },
  modelSetupStates: {
    outreachReadyMarked: oldFlag,
    targetUsername: oldString,
    fullName: oldString,
    usernameDone: oldFlag,
    fullNameDone: oldFlag,
  },
  accountProgress: {
    outreachIncrease: oldNumber,
    outreachQuotaDate: oldString,
    lastFollowDate: oldString,
    sentToday: oldNumber,
    dmCountDate: oldString,
    followedToday: oldNumber,
    lastOutreachDate: oldString,
    lastNotificationsDate: oldString,
    lastNotificationsAt: oldNumber,
    lastLikerScanDate: oldString,
    likerScanPendingAt: oldNumber,
    outreachUsedToday: oldNumber,
    outreachAllowanceToday: oldNumber,
  },
  counts: { dms: oldNumber, scraperRequests: oldNumber },
}

export const storedRoutine = v.object({
  ...routineValidator.fields,
  interests: v.optional(v.array(v.object({ label: v.string(), description: v.optional(v.string()) }))),
  allowedCategories: v.optional(v.array(v.string())),
  initialDms: oldNumber,
  maxDms: oldNumber,
  outreachEnabled: oldFlag,
  followingEnabled: oldFlag,
  notificationDmsEnabled: oldFlag,
  outreach: v.optional(v.record(v.string(), v.any())),
  ai: v.optional(v.object({
    ...routineValidator.fields.ai.fields,
    profileScreening: v.optional(v.any()),
    leadPostPerson: v.optional(v.any()),
  })),
  unfollowMinDays: oldNumber,
  unfollowMaxDays: oldNumber,
})

export function currentRoutine(policy: typeof storedRoutine.type): RoutinePolicy {
  const { activity, headless, ai, interests, warmupMinPosts, warmupMaxPosts } = policy
  return {
    activity,
    headless,
    ...(ai && { ai: ai.interestMatch ? { interestMatch: ai.interestMatch } : {} }),
    ...(interests && { interests: interests.map(({ label, description }) => ({ label, description: description?.trim() || label })) }),
    ...(warmupMinPosts !== undefined && { warmupMinPosts }),
    ...(warmupMaxPosts !== undefined && { warmupMaxPosts }),
  }
}
