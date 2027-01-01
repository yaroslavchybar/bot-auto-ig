import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'
import { retired, storedRoutine } from './retiredFields'
import { warmupActivityValidator } from './warmup/helpers'

const activityCounts = v.object({
  ...retired.counts,
  follows: v.number(),
  warmupMinutes: v.number(),
})

export default defineSchema({
  analyticsDays: defineTable({ date: v.string(), counts: activityCounts }).index('by_date', [
    'date',
  ]),
  analyticsHistory: defineTable({ startedAt: v.number(), totals: activityCounts }),
  accountProgress: defineTable({
    ...retired.accountProgress,
    profileId: v.id('profiles'),
    issue: v.optional(v.string()),
    activeDays: v.number(),
    lastActivityDate: v.optional(v.string()),
    nextRunAt: v.number(),
    updatedAt: v.number(),
  }).index('by_profile', ['profileId']),
  models: defineTable({
    name: v.string(),
    baseFullName: v.optional(v.string()),
    pauseNewProfiles: v.optional(v.boolean()),
    defaultOs: v.optional(v.union(v.literal('windows'), v.literal('macos'))),
    fullNameVariations: v.optional(v.array(v.string())),
    usernames: v.optional(v.array(v.string())),
    contentKey: v.optional(v.string()),
    createdAt: v.number(),
  }),
  modelContentCleanup: defineTable({ contentKey: v.string() }).index('by_content', ['contentKey']),

  proxies: defineTable({
    name: v.string(),
    proxy: v.string(),
    proxyType: v.string(),
    purpose: v.optional(v.union(v.literal('work'), v.literal('login'))),
    maxProfiles: v.optional(v.number()),
    country: v.optional(v.string()),
    loginCooldownUntil: v.optional(v.number()),
    loginCooldownAccountId: v.optional(v.id('igAccounts')),
    loginClaim: v.optional(
      v.object({ accountId: v.id('igAccounts'), token: v.string(), expiresAt: v.number() }),
    ),
    createdAt: v.number(),
  })
    .index('by_name', ['name'])
    .index('by_proxy', ['proxy'])
    .index('by_created', ['createdAt']),

  igAccounts: defineTable({
    ciphertext: v.string(),
    usernameHash: v.string(),
    status: v.union(
      v.literal('available'),
      v.literal('assigned'),
      v.literal('connected'),
      v.literal('invalid'),
    ),
    profileId: v.optional(v.id('profiles')),
    error: v.optional(v.string()),
    retryAfter: v.optional(v.number()),
    browserLoggedInAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_created', ['createdAt'])
    .index('by_username_hash', ['usernameHash'])
    .index('by_status', ['status'])
    .index('by_profile', ['profileId']),

  modelPostHistory: defineTable({
    profileId: v.id('profiles'), modelId: v.id('models'),
    postSourceIds: v.array(v.string()), postDates: v.array(v.string()),
  }).index('by_profile', ['profileId', 'modelId']).index('by_model', ['modelId']),
  modelSetupStates: defineTable({
    ...retired.modelSetupStates,
    profileId: v.id('profiles'),
    modelId: v.id('models'),
    startedAt: v.number(),
    targetUsername: v.optional(v.string()),
    fullName: v.optional(v.string()),
    usernameDone: v.optional(v.boolean()),
    fullNameDone: v.optional(v.boolean()),
    avatarDone: v.optional(v.boolean()),
    postSourceIds: v.array(v.string()),
    postTarget: v.optional(v.number()),
    postDates: v.array(v.string()),
    pending: v.optional(
      v.object({
        kind: v.union(
          v.literal('username'),
          v.literal('fullName'),
          v.literal('avatar'),
          v.literal('post'),
        ),
        sourceId: v.optional(v.string()),
        date: v.string(),
      }),
    ),
    error: v.optional(v.string()),
  })
    .index('by_profile', ['profileId'])
    .index('by_model', ['modelId']),
  modelSetupGroupNames: defineTable({
    modelId: v.id('models'),
    group: v.number(),
    name: v.string(),
  }).index('by_model_group', ['modelId', 'group']),

  runtimeMigrations: defineTable({ name: v.string(), cursor: v.union(v.string(), v.null()), done: v.boolean() })
    .index('by_name', ['name']),
  profileCookies: defineTable({
    ...retired.profileCookies,
    profileId: v.id('profiles'),
    cookiesJson: v.optional(v.string()),
  }).index('by_profile', ['profileId']),
  profiles: defineTable({
    ...retired.profiles,
    unreadChatCount: v.optional(v.number()),
    unreadChatsCheckedAt: v.optional(v.number()),
    paused: v.optional(v.boolean()),
    igAccountId: v.optional(v.id('igAccounts')),
    igLoggedIn: v.optional(v.boolean()),
    pendingRenameFrom: v.optional(v.string()),
    createdAt: v.number(),
    name: v.string(),
    proxy: v.optional(v.string()),
    proxyType: v.optional(v.string()),
    status: v.optional(v.string()),
    inUse: v.boolean(),
    browserSessionId: v.optional(v.string()),
    browserSessionRevision: v.optional(v.number()),
    fingerprintOs: v.optional(v.string()),
    fingerprintSeed: v.optional(v.number()),
    cookiesJson: v.optional(v.string()),
    instagramSessionId: v.optional(v.string()),
    modelId: v.optional(v.id('models')),
    lastOpenedAt: v.optional(v.number()),
  })
    .index('by_name', ['name'])
    .index('by_status', ['status'])
    .index('by_model', ['modelId'])
    .index('by_logged_in', ['igLoggedIn'])
    .index('by_rename', ['pendingRenameFrom'])
    .index('by_created', ['createdAt']),
  proxyProfileAssignments: defineTable({
    profileId: v.id('profiles'),
    name: v.string(),
    proxy: v.string(),
    proxyType: v.string(),
  })
    .index('by_profile', ['profileId'])
    .index('by_proxy', ['proxy', 'proxyType']),
  warmupStates: defineTable({
    profileId: v.id('profiles'),
    day: v.number(),
    date: v.string(),
    nextRestDate: v.optional(v.string()),
    runsToday: v.number(),
    todayMinutes: v.number(),
    minutesUsedToday: v.optional(v.number()),
    activityPlan: v.optional(warmupActivityValidator),
    activityUsed: v.optional(warmupActivityValidator),
    followAttempts: v.optional(
      v.array(v.object({ username: v.string(), runId: v.string(), confirmed: v.boolean() })),
    ),
    followBlockedDate: v.optional(v.string()),
    activeRun: v.optional(
      v.object({ id: v.string(), minutes: v.number(), restMinutes: v.number() }),
    ),
    nextRunAt: v.optional(v.number()),
    lastAutomationId: v.optional(v.string()),
    recentRunIds: v.optional(v.array(v.string())),
  })
    .index('by_profile', ['profileId'])
    .index('by_active_run', ['activeRun.id']),

  automations: defineTable({
    routine: v.optional(storedRoutine),
    name: v.string(),
    description: v.optional(v.string()),

    isActive: v.optional(v.boolean()),

    modelIds: v.optional(v.array(v.id('models'))),
    status: v.optional(
      v.union(
        v.literal('idle'),
        v.literal('pending'),
        v.literal('running'),
        v.literal('paused'),
        v.literal('completed'),
        v.literal('failed'),
        v.literal('cancelled'),
      ),
    ),
    lastRunAt: v.optional(v.number()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    error: v.optional(v.string()),

    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_status', ['status']),
})
