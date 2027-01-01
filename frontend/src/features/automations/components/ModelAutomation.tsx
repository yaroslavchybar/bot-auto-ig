import {
  browsingNumbers,
  browsingFlags,
  type BrowsingNumberKey,
  type BrowsingFlagKey,
} from '../../../../../server/shared/browsingSettings'
import { routineDraft, routinePayload, routineProblem } from '../routineDraft'
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useMutation } from 'convex/react'
import { toast } from 'sonner'
import { BrainCircuit, Flame, Heart, Settings2, CalendarDays } from 'lucide-react'
import { api } from '../../../../../convex/_generated/api'
import type { Doc, Id } from '../../../../../convex/_generated/dataModel'
import { warmupPostRange, type RoutinePolicy } from '../../../../../convex/routinePolicy'
import type { Model } from '../../models/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RoutineAi } from './RoutineAi'
import { RoutineInterests } from './RoutineInterests'
import { Field, RangeField, SettingsGroup, ToggleRow } from './RoutineFields'
import { cn } from '@/lib/utils'

const tabs = [
  { id: 'general', label: 'General', icon: Settings2 },
  { id: 'warmup', label: 'Warm-up', icon: Flame, flag: 'warmup_enabled' },
  { id: 'posting', label: 'Posting', icon: CalendarDays, flag: 'posting_enabled' },
  { id: 'interests', label: 'Interests', icon: Heart },
  { id: 'ai', label: 'AI settings', icon: BrainCircuit },
] as const

type TabId = (typeof tabs)[number]['id']

function visibleTabs(policy: RoutinePolicy) {
  return tabs.filter((tab) =>
    'flag' in tab ? (policy.activity[tab.flag] ?? browsingFlags[tab.flag]) : true,
  )
}

export function ModelAutomation({
  automation,
  model,
}: {
  automation?: Doc<'automations'>
  model: Model
}) {
  const [tab, setTab] = useState<TabId>('general')
  const [policy, setPolicy] = useState(() => routineDraft(automation?.routine))
  const [saving, setSaving] = useState(false)
  const [interestPending, setInterestPending] = useState(false)
  const create = useMutation(api.automations.mutations.create)
  const update = useMutation(api.automations.mutations.update)

  const locked =
    automation?.isActive === true ||
    automation?.status === 'running' ||
    automation?.status === 'pending'
  const formDisabled = locked || saving
  const snapshot = JSON.stringify(policy)
  const [savedSnapshot, setSavedSnapshot] = useState(snapshot)
  const dirty = snapshot !== savedSnapshot
  const blocker = interestPending ? 'Add or discard the interest draft' : routineProblem(policy)
  const canSave = !blocker && (!automation || dirty) && !locked && !saving
  const footerNote = locked
    ? automation?.isActive
      ? 'Pause to edit'
      : 'Wait for the run to stop'
    : blocker || (dirty ? 'Unsaved changes' : '')

  const change = <K extends keyof RoutinePolicy>(key: K, value: RoutinePolicy[K]) =>
    setPolicy((p) => ({ ...p, [key]: value }))
  const num = (key: BrowsingNumberKey) =>
    Number(policy.activity[key] ?? browsingNumbers[key].default)
  const flag = (key: BrowsingFlagKey) => Boolean(policy.activity[key] ?? browsingFlags[key])
  const setActivity = (patch: Record<string, number | boolean | string>) =>
    change('activity', { ...policy.activity, ...patch })

  function reset() {
    const saved = routineDraft(automation?.routine)
    setPolicy(saved)
    if (!visibleTabs(saved).some(({ id }) => id === tab)) setTab('general')
  }

  const [postsMin, postsMax] = warmupPostRange(policy)
  const warmupSummary = `Browse ${span(num('warmup_min_minutes'), num('warmup_max_minutes'))} min a day in ${span(num('session_min_minutes'), num('session_max_minutes'))} min sessions, resting ${span(num('rest_min_minutes'), num('rest_max_minutes'))} min between them.`

  const rangeSetting = (
    label: string,
    minKey: BrowsingNumberKey,
    maxKey: BrowsingNumberKey,
    unit?: string,
  ) => (
    <RangeField
      id={minKey}
      label={label}
      unit={unit}
      limits={{
        min: browsingNumbers[minKey].min,
        max: browsingNumbers[maxKey].max,
      }}
      minValue={num(minKey)}
      maxValue={num(maxKey)}
      onChange={(min, max) => setActivity({ [minKey]: min, [maxKey]: max })}
    />
  )
  async function save() {
    if (!canSave) return
    setSaving(true)
    try {
      const data = routinePayload(model.name, [model.id as Id<'models'>], policy)
      if (automation) await update({ id: automation._id, ...data })
      else await create(data)
      toast.success('Automation saved')
      setSavedSnapshot(snapshot)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      void save()
    }
  }

  return (
    <div onKeyDown={handleKeyDown} className="flex h-full flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <nav
          aria-label="Automation settings"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-line-soft p-2 md:w-44 md:flex-col md:border-r md:border-b-0 md:p-3"
        >
          {visibleTabs(policy).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === tab ? 'page' : undefined}
              onClick={() => setTab(id)}
              className={cn(
                'inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-3 text-[13px] font-medium transition-colors',
                id === tab
                  ? 'bg-panel-selected text-ink'
                  : 'text-muted-copy hover:bg-panel-hover hover:text-ink',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {label}
            </button>
          ))}
        </nav>

        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-6 py-5">
          {tab === 'general' && (
            <fieldset disabled={formDisabled} className="grid gap-5 sm:grid-cols-2">
              <p className="text-sm text-muted-copy sm:col-span-2">
                Applies to all profiles of {model.name}.
              </p>
              <ToggleRow
                label="Warm-up"
                checked={flag('warmup_enabled')}
                onChange={(v) => setActivity({ warmup_enabled: v })}
              />
              <ToggleRow
                label="Engagement"
                checked={flag('engagement_enabled')}
                onChange={(v) => setActivity({ engagement_enabled: v })}
              />
              <ToggleRow
                label="Avatar setup"
                checked={flag('setup_enabled')}
                onChange={(v) => setActivity({ setup_enabled: v })}
              />
              <ToggleRow
                label="Posting"
                checked={flag('posting_enabled')}
                onChange={(v) => setActivity({ posting_enabled: v })}
              />
              <p className="text-xs text-muted-copy sm:col-span-2">
                Engagement runs during warm-up. Avatar setup uses the content bank from day four.
              </p>
              <ToggleRow
                wide
                label="Run without visible browser"
                checked={policy.headless}
                onChange={(checked) => change('headless', checked)}
              />
            </fieldset>
          )}

          {tab === 'warmup' && (
            <fieldset disabled={formDisabled} className="space-y-6">
              <p className="rounded-lg bg-panel-muted px-3 py-2 text-[13px] leading-5 text-copy">
                {warmupSummary}
              </p>
              <SettingsGroup title="Browsing">
                <ToggleRow
                  wide
                  label="Home feed"
                  checked={flag('browse_home_feed')}
                  onChange={(checked) => setActivity({ browse_home_feed: checked })}
                />
                <ToggleRow
                  wide
                  label="Reels scroll"
                  checked={flag('scroll_reels')}
                  onChange={(checked) => setActivity({ scroll_reels: checked })}
                />
              </SettingsGroup>
              <SettingsGroup title="Schedule">
                {rangeSetting('Daily browsing', 'warmup_min_minutes', 'warmup_max_minutes', 'min')}
                {rangeSetting(
                  'Session length',
                  'session_min_minutes',
                  'session_max_minutes',
                  'min',
                )}
                {rangeSetting(
                  'Rest between sessions',
                  'rest_min_minutes',
                  'rest_max_minutes',
                  'min',
                )}
              </SettingsGroup>
              <SettingsGroup title="Stories" collapsible defaultOpen={false}>
                <ToggleRow
                  wide
                  label="Watch stories before feed"
                  checked={flag('watch_stories')}
                  onChange={(checked) => setActivity({ watch_stories: checked })}
                />
                <p className="text-sm text-muted-copy sm:col-span-2">
                  Watch unseen stories for 1–3 minutes. Skip when none are available.
                </p>
              </SettingsGroup>
            </fieldset>
          )}

          {tab === 'posting' && (
            <fieldset disabled={formDisabled}>
              <SettingsGroup title="Posting schedule">
                <p className="text-sm text-muted-copy sm:col-span-2">
                  One photo per interval from day four, Kyiv time.
                </p>
                <Field id="post-interval" label="Days between posts">
                  <Input
                    type="number"
                    id="post-interval"
                    min={1}
                    max={365}
                    step={1}
                    value={Number(policy.activity.post_interval_days ?? 1)}
                    onChange={(e) => setActivity({ post_interval_days: Number(e.target.value) })}
                  />
                </Field>
                <RangeField
                  id="warmup-posts"
                  label="Post target"
                  unit="posts"
                  limits={{ min: 3, max: 100 }}
                  minValue={postsMin}
                  maxValue={postsMax}
                  onChange={(warmupMinPosts, warmupMaxPosts) =>
                    setPolicy((current) => ({ ...current, warmupMinPosts, warmupMaxPosts }))
                  }
                />
              </SettingsGroup>
            </fieldset>
          )}
          <div hidden={tab !== 'interests'}>
            <RoutineInterests
              value={policy.interests ?? []}
              disabled={formDisabled}
              onPendingChange={setInterestPending}
              onChange={(value) => change('interests', value)}
            />
          </div>

          {tab === 'ai' && (
            <RoutineAi
              value={policy.ai}
              disabled={formDisabled}
              onChange={(value) => change('ai', value)}
            />
          )}
        </div>
      </div>
      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line-soft px-6 py-3">
        <p className="min-w-0 truncate text-xs text-subtle-copy">{footerNote}</p>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" disabled={!dirty || formDisabled} onClick={reset}>
            Reset
          </Button>
          <Button
            onClick={() => void save()}
            disabled={!canSave}
            className="brand-button font-medium"
          >
            {saving ? 'Saving…' : automation ? 'Save changes' : 'Save automation'}
          </Button>
        </div>
      </footer>
    </div>
  )
}

function span(min: number, max: number) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return '?'
  return min === max ? String(min) : `${min}–${max}`
}
