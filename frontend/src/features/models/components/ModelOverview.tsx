import { ArrowUpRight, CalendarClock, Images, UserRound, TriangleAlert } from 'lucide-react'
import { ModelContentPanel } from './ModelContentPanel'
import { ModelProfilesPanel } from './ModelProfilesPanel'
import { ModelImage } from './ModelImage'
import { useState } from 'react'
import { Link } from '@/lib/router'
import { ProfileDetailsDialog } from '../../profiles/components/ProfileDetailsDialog'
import { useModelContent } from '../hooks/useModelContent'
import { nextLabel, useFleet, type Group, type Member } from '../hooks/useFleet'
import type { Model } from '../types'
import { useModels } from '../hooks/useModels'

function Metrics({ values, loading }: { values: Record<string, number>; loading: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {Object.entries(values).map(([name, count]) => (
        <div key={name} className="rounded-2xl border border-line-soft bg-panel p-4">
          <p className="text-sm text-muted-copy">{name}</p>
          <p className="mt-2 text-2xl font-medium tabular-nums">{loading ? '…' : count}</p>
        </div>
      ))}
    </div>
  )
}

export function WorkspaceSummary() {
  const fleet = useFleet()
  const { models, loading } = useModels()
  const issues = fleet.members.filter((p) => p.issue || (!p.loggedIn && !p.paused))
  const groups = models.map((m) => ({ model: m, group: fleet.group(m.id) }))
  return (
    <>
      <Metrics
        loading={loading || fleet.loading}
        values={{
          Models: models.length,
          Profiles: fleet.members.length,
          'Published today': groups.reduce((n, item) => n + item.group.publishedToday, 0),
          'Needs attention': issues.length,
        }}
      />
      <section className="rounded-2xl border border-line-soft bg-panel p-4">
        <div className="flex justify-between text-sm font-medium">
          <h2>Model activity</h2>
          <Link className="brand-link" to="/models">
            Manage models →
          </Link>
        </div>
        {groups.map(({ model, group }) => (
          <Link
            key={model.id}
            to={'/models/' + model.id}
            className="mt-3 flex flex-wrap items-center gap-3 border-t border-line-soft pt-3 text-sm text-muted-copy hover:text-ink"
          >
            <span className="min-w-32 flex-1 truncate font-medium text-ink">{model.name}</span>
            <span>{group.automation?.isActive ? 'Enabled' : 'Off'}</span>
            <span>{group.members.length} profiles</span>
            <span>{group.publishedToday} posted today</span>
            <span className={group.attention.length ? 'text-status-warning' : ''}>
              {group.attention.length} need attention
            </span>
          </Link>
        ))}
        {!loading && !models.length && (
          <p className="mt-3 text-sm text-muted-copy">
            Create your first model to organize profiles and content.
          </p>
        )}
        {fleet.members.some((p) => !p.modelId) && (
          <Link to="/profiles" className="mt-3 block text-sm brand-link">
            {fleet.members.filter((p) => !p.modelId).length} unassigned profiles →
          </Link>
        )}
      </section>
    </>
  )
}

export function ModelOverview(props: {
  model: Model
  models: Model[]
  group: Group
  now: number
  loading: boolean
}) {
  const { model, group, now, loading } = props
  const { items, loading: loadingContent, error, reload } = useModelContent(model.id)
  const [selected, select] = useState<Member>()
  const base = '/models/' + model.id
  const activity = group.automation?.routine?.activity
  const upcoming = group.members
    .filter((p) => p.nextAt !== undefined || p.inUse)
    .sort((a, b) => (a.nextAt ?? -1) - (b.nextAt ?? -1))
  const empty = !group.members.length
  const content =
    !items.length && !error ? (
      <ModelContentPanel model={model} compact />
    ) : (
      <div className="p-4 text-sm">
        <Link
          className="mb-3 flex items-center justify-between font-semibold hover:underline"
          to={base + '/content'}
        >
          Content bank <ArrowUpRight className="size-4 text-muted-copy" />
        </Link>
        {error ? (
          <button onClick={() => void reload().catch(() => {})}>Retry loading content</button>
        ) : (
          <div className="space-y-2">
            {(['posts', 'avatars'] as const).map((kind) => {
              const rows = items.filter((item) => item.kind === kind)
              const left = rows.reduce(
                (sum, row) => sum + Math.max(0, row.variantCount - row.usedCount),
                0,
              )
              const needed = group.members.filter(
                (p) =>
                  !p.paused &&
                  (kind === 'posts'
                    ? activity?.posting_enabled !== false && p.posts < (p.postTarget ?? 9)
                    : activity?.setup_enabled !== false && !p.avatarDone),
              ).length
              const Icon = kind === 'posts' ? Images : UserRound
              const cover = rows.at(-1)
              return (
                <Link
                  key={kind}
                  to={base + '/content'}
                  className="flex items-center gap-2 rounded-lg hover:bg-panel-hover"
                >
                  <span className="grid size-9 place-items-center overflow-hidden rounded-lg bg-panel-muted">
                    {cover ? (
                      <ModelImage item={cover} modelId={model.id} className="size-9 object-cover" />
                    ) : (
                      <Icon className="size-4 text-muted-copy" />
                    )}
                  </span>
                  <span className="flex-1">
                    {rows.length} {kind}
                  </span>
                  <span
                    className={
                      left < needed ? 'text-xs text-status-warning' : 'text-xs text-muted-copy'
                    }
                  >
                    {left < needed && 'Low · '}
                    {left} copies left
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    )
  const issues = group.automation?.status === 'failed' || group.attention.length > 0
  const profiles = upcoming.length ? upcoming : group.members
  if (loading && empty) return <p className="p-4 text-sm text-muted-copy">Loading…</p>
  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-3 text-sm md:p-4">
      {!empty && (
        <div className="grid shrink-0 grid-cols-3 divide-x divide-line-soft rounded-xl border border-line-soft bg-panel py-2 sm:grid-cols-6">
          {Object.entries({
            Profiles: group.members.length,
            Active: group.active,
            Warming: group.warming,
            Paused: group.paused,
            'Posted today': group.publishedToday,
            Published: group.published,
          }).map(([key, value]) => (
            <div
              key={key}
              className="flex flex-wrap items-baseline justify-between gap-x-2 px-3 py-1"
            >
              <span className="text-xs text-muted-copy">{key}</span>
              <span className="text-lg font-semibold tabular-nums">{value}</span>
            </div>
          ))}
        </div>
      )}
      <div
        className={
          empty
            ? 'grid gap-3 md:grid-cols-2'
            : 'grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(310px,30%)]'
        }
      >
        {empty ? (
          <section className="rounded-xl border border-line-soft bg-panel">
            <ModelProfilesPanel {...props} inline />
          </section>
        ) : (
          <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-line-soft bg-panel">
            <Link
              to={base + '/profiles'}
              className="flex items-center gap-2 border-b border-line-soft px-4 py-3 font-semibold hover:underline"
            >
              <CalendarClock className="size-4 text-muted-copy" />
              {upcoming.length ? 'Upcoming sessions' : 'Profiles'}
              <ArrowUpRight className="ml-auto size-4 text-muted-copy" />
            </Link>
            <div className="min-h-0 overflow-auto">
              <div className="sticky top-0 grid grid-cols-[1.1fr_1fr_1fr] gap-2 bg-panel-subtle px-4 py-2 text-xs text-muted-copy md:grid-cols-[1.1fr_1fr_1.2fr_1fr]">
                <span>Profile</span>
                <span>Stage</span>
                <span className="hidden md:block">Next action · Kyiv</span>
                <span className="text-right">Session · Local</span>
              </div>
              {profiles.slice(0, 100).map((p) => (
                <button
                  key={p.id}
                  onClick={() => select(p)}
                  className="grid w-full grid-cols-[1.1fr_1fr_1fr] items-center gap-2 border-t border-line-soft px-4 py-2.5 text-left text-[13px] hover:bg-panel-hover md:grid-cols-[1.1fr_1fr_1.2fr_1fr]"
                >
                  <span className="truncate font-medium">{p.name}</span>
                  <span>{p.stage}</span>
                  <span className="hidden text-xs text-muted-copy md:block">
                    {!p.ready
                      ? '—'
                      : p.action
                        ? p.action.name + ' · ' + p.action.date.slice(5)
                        : 'Browsing'}
                  </span>
                  <span className="text-right text-xs text-muted-copy">{nextLabel(p, now)}</span>
                </button>
              ))}
              {profiles.length > 100 && (
                <Link to={base + '/profiles'} className="block p-3 text-center brand-link">
                  All profiles →
                </Link>
              )}
            </div>
          </section>
        )}
        <div className="flex min-h-0 flex-col gap-3">
          <section className="shrink-0 rounded-xl border border-line-soft bg-panel">
            {loadingContent ? <p className="p-4 text-muted-copy">Loading…</p> : content}
          </section>
          {issues && (
            <section className="overflow-auto rounded-xl border border-line-soft bg-panel">
              <Link
                to={base + '/profiles'}
                className="flex items-center gap-2 px-4 py-3 font-semibold hover:underline"
              >
                <TriangleAlert className="size-4 text-status-warning" />
                Needs attention
                <ArrowUpRight className="ml-auto size-4 text-muted-copy" />
              </Link>
              {group.automation?.status === 'failed' && (
                <p className="px-4 pb-3 text-status-danger">
                  {group.automation.error || 'Automation failed'}
                </p>
              )}
              {group.attention.slice(0, 50).map((p) => (
                <button
                  key={p.id}
                  onClick={() => select(p)}
                  className="flex w-full justify-between gap-3 border-t border-line-soft px-4 py-2.5 text-left text-[13px] hover:bg-panel-hover"
                >
                  <span className="truncate">{p.name}</span>
                  <span
                    className="max-w-[60%] truncate text-xs text-status-warning"
                    title={p.issue}
                  >
                    {p.issue || 'Needs login'}
                  </span>
                </button>
              ))}
            </section>
          )}
        </div>
      </div>
      {selected && <ProfileDetailsDialog profile={selected} onClose={() => select(undefined)} />}
    </div>
  )
}
