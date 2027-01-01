import { browsingNumbers, browsingFlags, type BrowsingNumberKey, type BrowsingFlagKey } from '../../../../../server/shared/browsingSettings'
import { routineDraft, routinePayload, routineProblem } from '../routineDraft'
import { useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useMutation, useQuery } from 'convex/react'
import { toast } from 'sonner'
import { BrainCircuit, Flame, Heart, Settings2, Users } from 'lucide-react'
import { api } from '../../../../../convex/_generated/api'
import type { Doc, Id } from '../../../../../convex/_generated/dataModel'
import {
  warmupPostRange,
  type RoutinePolicy,
} from '../../../../../convex/routinePolicy'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { getAutomationDisplayStatus, getStatusColor, getStatusLabel } from '../types'
import { RoutineProfiles } from './RoutineProfiles'
import { RoutineAi } from './RoutineAi'
import { RoutineInterests } from './RoutineInterests'
import {
  Field,
  RangeField,
  SettingsGroup,
  ToggleRow,
} from './RoutineFields'
import { cn } from '@/lib/utils'

const tabs = [
  { id: 'general', label: 'General', icon: Settings2 },
  { id: 'warmup', label: 'Warm-up', icon: Flame },
  { id: 'profiles', label: 'Profiles', icon: Users },
  { id: 'interests', label: 'Interests', icon: Heart },
  { id: 'ai', label: 'AI settings', icon: BrainCircuit },
] as const

type TabId = (typeof tabs)[number]['id']

export function RoutinePopup({
  automation,
  onClose,
}: {
  automation?: Doc<'automations'>
  onClose: () => void
}) {
  const [tab, setTab] = useState<TabId>('general')
  const [name, setName] = useState(automation?.name ?? '')
  const [modelIds, setListIds] = useState<Id<'models'>[]>(automation?.modelIds ?? [])
  const [policy, setPolicy] = useState(() => routineDraft(automation?.routine))
  const [saving, setSaving] = useState(false)
  const [interestPending, setInterestPending] = useState(false)
  const lists = useQuery(api.models.list, {})
  const automations = useQuery(api.automations.queries.list, {})
  const accountProfiles = useQuery(api.routines.accounts,
    tab === 'profiles' && automation ? { automationId: automation._id } : 'skip')
  const create = useMutation(api.automations.mutations.create)
  const update = useMutation(api.automations.mutations.update)

  const locked =
    automation?.isActive === true ||
    automation?.status === 'running' ||
    automation?.status === 'pending'
  const formDisabled = locked || saving
  const snapshot = JSON.stringify({ name, modelIds, policy })
  const [savedSnapshot] = useState(snapshot)
  const dirty = snapshot !== savedSnapshot
  const blocker = !name.trim()
    ? 'Add a name'
    : modelIds.length !== 1
      ? 'Choose a model'
      : interestPending ? 'Add or discard the interest draft' : routineProblem(policy)
  const canSave = !blocker && dirty && !locked && !saving
  const displayStatus = automation ? getAutomationDisplayStatus(automation) : undefined
  const footerNote = locked
    ? automation?.isActive
      ? 'Turn off to edit'
      : 'Wait for the run to stop'
    : blocker || (dirty ? 'Unsaved changes' : '')

  const change = <K extends keyof RoutinePolicy>(key: K, value: RoutinePolicy[K]) =>
    setPolicy((p) => ({ ...p, [key]: value }))
  const num = (key: BrowsingNumberKey) => Number(policy.activity[key] ?? browsingNumbers[key].default)
  const flag = (key: BrowsingFlagKey) => Boolean(policy.activity[key] ?? browsingFlags[key])
  const setActivity = (patch: Record<string, number | boolean | string>) =>
    change('activity', { ...policy.activity, ...patch })

  const [postsMin, postsMax] = warmupPostRange(policy)
  const warmupSummary = `Browse ${span(num('warmup_min_minutes'), num('warmup_max_minutes'))} min a day in ${span(num('session_min_minutes'), num('session_max_minutes'))} min sessions, resting ${span(num('rest_min_minutes'), num('rest_max_minutes'))} min between them. Posting continues to the ${span(postsMin, postsMax)} post target.`

  const rangeSetting = (label: string, minKey: BrowsingNumberKey, maxKey: BrowsingNumberKey, unit?: string) => (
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
      const data = routinePayload(name, modelIds, policy)
      if (automation) await update({ id: automation._id, ...data })
      else await create(data)
      toast.success('Automation saved')
      onClose()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault()
      if (tab !== 'profiles') void save()
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        onKeyDown={handleKeyDown}
        className="flex h-[min(90dvh,44rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
      >
        <DialogHeader className="shrink-0 flex-row items-center gap-3 space-y-0 border-b border-line-soft px-6 py-4 pr-12">
          <DialogTitle className="min-w-0 truncate page-title-gradient">
            {automation?.name ?? 'New automation'}
          </DialogTitle>
          {automation && displayStatus && (
            <Badge variant={getStatusColor(displayStatus)} className="shrink-0">
              {getStatusLabel(displayStatus)}
            </Badge>
          )}
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav
            aria-label="Automation settings"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-line-soft p-2 md:w-44 md:flex-col md:border-r md:border-b-0 md:p-3"
          >
            {tabs.map(({ id, label, icon: Icon }) => (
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
                <Field id="routine-name" label="Name">
                  <Input
                    id="routine-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="My automation"
                    className="h-9 brand-focus border-line bg-field text-ink"
                  />
                </Field>
                <Field id="routine-model" label="Model">
                  {lists === undefined ? (
                    <p className="text-sm text-subtle-copy">Loading…</p>
                  ) : lists.length === 0 ? (
                    <p className="text-sm text-subtle-copy">No models yet.</p>
                  ) : (
                    <Select
                      value={modelIds[0] ?? ''}
                      onValueChange={(id) => {
                        setListIds([id as Id<'models'>])
                      }}
                    >
                      <SelectTrigger
                        id="routine-model"
                        className="h-9 brand-focus border-line bg-field text-ink"
                      >
                        <SelectValue placeholder="Choose a model" />
                      </SelectTrigger>
                      <SelectContent className="panel-dropdown">
                        {lists.map((list) => {
                          const inUse = automations?.some(
                            (row) =>
                              row._id !== automation?._id &&
                              row.routine &&
                              row.modelIds?.includes(list._id),
                          )
                          return (
                            <SelectItem key={list._id} value={list._id} disabled={inUse}>
                              {inUse ? `${list.name} (in use)` : list.name}
                            </SelectItem>
                          )
                        })}
                      </SelectContent>
                    </Select>
                  )}
                </Field>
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
                  {rangeSetting(
                    'Daily browsing',
                    'warmup_min_minutes',
                    'warmup_max_minutes',
                    'min',
                  )}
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
                  <RangeField
                    id="warmup-posts"
                    label="Post target"
                    unit="posts"
                    limits={{ min: 3, max: 100 }}
                    minValue={postsMin}
                    maxValue={postsMax}
                    onChange={(warmupMinPosts, warmupMaxPosts) =>
                      setPolicy(current => ({ ...current, warmupMinPosts, warmupMaxPosts }))}
                  />
                </SettingsGroup>
                <SettingsGroup title="Stories" collapsible defaultOpen={false}>
                  <ToggleRow
                    wide
                    label="Watch stories before feed"
                    checked={flag('watch_stories')}
                    onChange={(checked) => setActivity({ watch_stories: checked })}
                  />
                  <p className="text-sm text-muted-copy sm:col-span-2">Watch unseen stories for 1–3 minutes. Skip when none are available.</p>
                </SettingsGroup>
              </fieldset>
            )}

            <div hidden={tab !== 'interests'}>
              <RoutineInterests value={policy.interests ?? []} disabled={formDisabled}
                onPendingChange={setInterestPending} onChange={value => change('interests', value)} />
            </div>

            {tab === 'ai' && <RoutineAi value={policy.ai} disabled={formDisabled} onChange={value => change('ai', value)} />}

            {tab === 'profiles' &&
              (automation ? (
                <RoutineProfiles profiles={accountProfiles} enabled={automation.isActive !== false} />
              ) : (
                <p className="text-sm text-subtle-copy">Save the automation to see its profiles.</p>
              ))}
          </div>
        </div>

        {tab !== 'profiles' && (
          <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-line-soft px-6 py-3">
            <p className="min-w-0 truncate text-xs text-subtle-copy">{footerNote}</p>
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="ghost" onClick={onClose} disabled={saving}>
                Cancel
              </Button>
              <Button
                onClick={() => void save()}
                disabled={!canSave}
                className="brand-button font-medium"
              >
                {saving ? 'Saving…' : automation ? 'Save changes' : 'Create automation'}
              </Button>
            </div>
          </footer>
        )}
      </DialogContent>
    </Dialog>
  )
}

function span(min: number, max: number) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return '?'
  return min === max ? String(min) : `${min}–${max}`
}
