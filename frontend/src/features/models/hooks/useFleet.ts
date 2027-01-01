import { useEffect, useMemo } from 'react'
import { useNow } from '@/hooks/use-now'
import { usePaginatedQuery, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import {
  afterDays,
  modelAction,
  modelDay,
  modelMidnight,
} from '../../../../../server/shared/modelSchedule'
import type { Automation } from '../../automations/types'

type Row = FunctionReturnType<typeof api.models.profiles>['page'][number]
export type Member = ReturnType<typeof describe>
export type Fleet = ReturnType<typeof useFleet>
export type Group = ReturnType<typeof summarize>

export function describe(row: Row, automation: Automation | undefined, now: number) {
  const activity = automation?.routine?.activity ?? {}
  const browsing = activity.warmup_enabled !== false
  const action = modelAction(row, activity)
  const today = modelDay(now)
  const setup = action?.name === 'Avatar setup' && action.date <= today
  const stage = !row.modelId
    ? 'Unassigned'
    : row.issue
      ? 'Needs attention'
      : row.paused
        ? 'Paused'
        : !row.loggedIn
          ? 'Needs login'
          : setup
            ? 'Avatar setup'
            : browsing && row.day < 8
              ? 'Warming up'
              : 'Active'
  const budgetReset =
    row.budgetDate === new Date(now).toISOString().slice(0, 10)
      ? Date.parse(row.budgetDate) + 86400000
      : 0
  const ready = Boolean(
    automation?.isActive && !row.issue && !row.paused && row.loggedIn && !row.changing,
  )
  const firstSession = row.loggedInAt ? modelMidnight(afterDays(modelDay(row.loggedInAt), 1)) : 0
  const due = browsing ? budgetReset : action && modelMidnight(action.date)
  const nextAt =
    ready && !row.inUse && due !== undefined
      ? Math.max(row.nextRunAt, firstSession, due)
      : undefined
  return { ...row, stage, ready, action, nextAt }
}

export function summarize(members: Member[], automation: Automation | undefined, today: string) {
  const attention = members.filter((p) => p.issue || (!p.loggedIn && !p.paused))
  return {
    members,
    automation,
    attention,
    warming: members.filter((p) => p.stage === 'Warming up').length,
    active: members.filter((p) => p.stage === 'Active').length,
    published: members.reduce((total, p) => total + p.posts, 0),
    publishedToday: members.filter((p) => p.lastPost === today).length,
    paused: members.filter((p) => p.paused).length,
  }
}

export function useFleet(modelId?: string | null, includeMembers = true) {
  const now = useNow(60_000)
  const automations = useQuery(api.automations.queries.list, {})
  const { results, loadMore, status } = usePaginatedQuery(
    api.models.profiles,
    !includeMembers
      ? 'skip'
      : modelId === undefined
        ? {}
        : { modelId: modelId as Id<'models'> | null },
    { initialNumItems: 100 },
  )
  useEffect(() => {
    if (status === 'CanLoadMore') loadMore(100)
  }, [status, loadMore])
  return useMemo(() => {
    const owners = new Map<string, Automation>()
    for (const a of automations ?? [])
      if (a.routine && a.modelIds?.length === 1) owners.set(a.modelIds[0], a)
    const rows = new Map<string, Member[]>()
    const members = results.map((row) => {
      const id = row.modelId ?? ''
      const member = describe(row, owners.get(id), now)
      const group = rows.get(id)
      if (group) group.push(member)
      else rows.set(id, [member])
      return member
    })
    const today = modelDay(now)
    return {
      now,
      members,
      loading: (includeMembers && status !== 'Exhausted') || !automations,
      group: (id: string) => summarize(rows.get(id) ?? [], owners.get(id), today),
    }
  }, [now, results, status, automations, includeMembers])
}

export function nextActionLabel(p: Member) {
  if (!p.ready) return '—'
  return p.action ? p.action.name + ' · ' + p.action.date.slice(5) : 'Browsing'
}

export function nextLabel(p: Member, now: number) {
  if (p.inUse) return 'Browser open'
  if (p.nextAt === undefined) return '—'
  return p.nextAt <= now
    ? 'Ready'
    : new Date(p.nextAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })
}
