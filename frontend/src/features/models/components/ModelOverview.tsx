import {
  ArrowUpRight,
  CalendarClock,
  Images,
  UserRound,
  Users,
  Send,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Link } from '@/lib/router'
import { ProfileDetailsDialog } from '../../profiles/components/ProfileDetailsDialog'
import { useModelContent } from '../hooks/useModelContent'
import { nextActionLabel, nextLabel, useFleet, type Group, type Member } from '../hooks/useFleet'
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

function Stat({
  label,
  value,
  detail,
  icon: Icon,
  to,
  warning,
}: {
  label: string
  value: number | undefined
  detail: string
  icon: LucideIcon
  to: string
  warning?: boolean
}) {
  return (
    <Link
      to={to}
      className="group rounded-xl border border-line-soft bg-panel p-3 transition-colors hover:border-line-strong sm:p-4"
    >
      <div className="flex items-center gap-2 text-xs font-medium text-muted-copy">
        <Icon className="size-4 shrink-0" />
        {label}
        <ArrowUpRight className="ml-auto size-3.5 shrink-0 text-subtle-copy group-hover:text-ink" />
      </div>
      <p className="my-1.5 text-2xl font-semibold tracking-tight tabular-nums">{value ?? '…'}</p>
      <p className={warning ? 'text-xs text-status-warning' : 'text-xs text-muted-copy'}>
        {value !== undefined && detail}
      </p>
    </Link>
  )
}

export function ModelOverview(props: {
  model: Model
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
  const issues = group.automation?.status === 'failed' || group.attention.length > 0
  const profiles = upcoming.length ? upcoming : group.members
  return (
    <div className="flex h-full flex-col gap-3 overflow-auto p-3 text-sm md:p-4">
      <section
        aria-label="Model statistics"
        className="grid shrink-0 grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <Stat
          label="Profiles"
          icon={Users}
          to={base + '/profiles'}
          value={loading ? undefined : group.members.length}
          detail={
            group.active + ' active · ' + group.warming + ' warming · ' + group.paused + ' paused'
          }
        />
        <Stat
          label="Published posts"
          icon={Send}
          to={base + '/profiles'}
          value={loading ? undefined : group.published}
          detail={group.publishedToday + ' posted today'}
        />
        {error ? (
          <button
            className="col-span-2 rounded-xl border border-line-soft bg-panel p-3 text-muted-copy hover:text-ink"
            onClick={() => void reload().catch(() => {})}
          >
            Retry loading content
          </button>
        ) : (
          (['posts', 'avatars'] as const).map((kind) => {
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
            const low = !loading && left < needed
            return (
              <Stat
                key={kind}
                label={kind === 'posts' ? 'Post images' : 'Avatars'}
                icon={kind === 'posts' ? Images : UserRound}
                to={base + '/content'}
                value={loadingContent ? undefined : rows.length}
                detail={(low ? 'Low · ' : '') + left + (left === 1 ? ' copy left' : ' copies left')}
                warning={low}
              />
            )
          })
        )}
      </section>
      <div
        className={
          issues && profiles.length
            ? 'grid gap-3 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(310px,30%)]'
            : 'grid gap-3 lg:max-h-full lg:min-h-0'
        }
      >
        {profiles.length > 0 && (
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
                    {nextActionLabel(p)}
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
                <span className="max-w-[60%] truncate text-xs text-status-warning" title={p.issue}>
                  {p.issue || 'Needs login'}
                </span>
              </button>
            ))}
          </section>
        )}
      </div>
      {selected && <ProfileDetailsDialog profile={selected} onClose={() => select(undefined)} />}
    </div>
  )
}
