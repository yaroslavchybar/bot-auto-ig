import { useState, type ReactNode } from 'react'
import { useMutation } from 'convex/react'
import {
  ChevronLeft,
  ChevronRight,
  Monitor,
  Plus,
  Search,
  SlidersHorizontal,
  Users,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import type { Id } from '../../../../../convex/_generated/dataModel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Link, useNavigate } from '@/lib/router'
import { apiFetch } from '@/lib/api'
import { ProfileDetailsDialog } from '../../profiles/components/ProfileDetailsDialog'
import { BatchCreateForm } from '../../profiles/components/BatchCreateForm'
import { buildVncSessionPath, type DisplaySession } from '../../vnc/utils/liveSessions'
import { useFleet, type Member, type Group, nextActionLabel, nextLabel } from '../hooks/useFleet'
import type { Model } from '../types'

type Props = { now: number; model: Model; models: Model[]; group: Group; loading: boolean }

export function ModelProfilesPanel(props: Props) {
  const [mode, setMode] = useState<'members' | 'assign' | 'create' | 'defaults'>('members')
  const close = () => setMode('members')
  const [savingDefaults, setSavingDefaults] = useState(false)
  return (
    <div className="flex h-full min-w-0 flex-col overflow-auto">
      <ProfileTable
        {...props}
        rows={props.group.members}
        actions={
          <>
            <Button size="sm" variant="ghost" onClick={() => setMode('defaults')}>
              <SlidersHorizontal /> Profile defaults
            </Button>
            <Button size="sm" variant="outline" onClick={() => setMode('assign')}>
              <Users /> Assign existing
            </Button>
            <Button size="sm" onClick={() => setMode('create')}>
              <Plus /> Create profiles
            </Button>
          </>
        }
      />
      {mode !== 'members' && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !savingDefaults) close()
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            hideClose={savingDefaults}
            className={
              mode === 'defaults'
                ? 'sm:max-w-sm'
                : mode === 'assign'
                  ? 'flex max-h-[90dvh] min-w-0 flex-col overflow-auto sm:max-w-2xl'
                  : 'max-h-[90dvh] overflow-auto sm:max-w-2xl'
            }
          >
            <DialogHeader>
              <DialogTitle>
                {mode === 'defaults'
                  ? 'Defaults for new profiles'
                  : (mode === 'create' ? 'Create profiles for ' : 'Assign profiles to ') +
                    props.model.name}
              </DialogTitle>
            </DialogHeader>
            {mode === 'defaults' ? (
              <ProfileDefaults
                model={props.model}
                close={close}
                saving={savingDefaults}
                setSaving={setSavingDefaults}
              />
            ) : mode === 'create' ? (
              <BatchCreateForm fixedModelId={props.model.id} onCreated={close} onCancel={close} />
            ) : (
              <Available {...props} close={close} />
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

function ProfileDefaults({
  model,
  close,
  saving,
  setSaving,
}: {
  model: Model
  close: () => void
  saving: boolean
  setSaving: (saving: boolean) => void
}) {
  const [os, setOs] = useState(model.defaultOs ?? 'windows')
  const [paused, setPaused] = useState(!!model.pauseNewProfiles)
  const update = useMutation(api.models.update)
  async function save() {
    setSaving(true)
    try {
      await update({ id: model.id as Id<'models'>, defaultOs: os, pauseNewProfiles: paused })
      close()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save defaults')
    } finally {
      setSaving(false)
    }
  }
  return (
    <fieldset disabled={saving} className="grid gap-4 text-sm">
      <label className="flex items-center justify-between">
        Browser OS
        <select
          className="rounded-lg border border-line bg-field px-3 py-2"
          value={os}
          onChange={(e) => setOs(e.target.value === 'macos' ? 'macos' : 'windows')}
        >
          <option value="windows">Windows</option>
          <option value="macos">macOS</option>
        </select>
      </label>
      <label className="flex items-center justify-between">
        Start paused
        <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
      </label>
      <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
        <Button variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button onClick={() => void save()}>{saving ? 'Saving…' : 'Save defaults'}</Button>
      </div>
    </fieldset>
  )
}

function Available(props: Props & { close: () => void }) {
  const fleet = useFleet(null)
  return (
    <ProfileTable
      {...props}
      loading={fleet.loading}
      rows={fleet.members.filter((p) => !p.changing)}
      assign={props.close}
    />
  )
}

const pageSize = 50
function ProfileTable({
  now,
  model,
  models,
  rows,
  loading,
  assign,
  actions,
}: Props & { rows: Member[]; assign?: () => void; actions?: ReactNode }) {
  const [search, searchFor] = useState('')
  const [stage, setStage] = useState('')
  const [page, setPage] = useState(0)
  const [selected, select] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [details, show] = useState<Member>()
  const [target, setTarget] = useState('')
  const [confirm, setConfirm] = useState<'move' | 'remove'>()
  const manage = useMutation(api.profiles.mutations.manage)
  const navigate = useNavigate()
  const query = search.trim().toLowerCase()
  const filtered = rows.filter(
    (p) => (!stage || stage === p.stage) && p.name.toLowerCase().includes(query),
  )
  const index = Math.min(page, Math.max(0, Math.ceil(filtered.length / pageSize) - 1))
  const visible = filtered.slice(index * pageSize, (index + 1) * pageSize)
  const ids = visible.filter((p) => selected.has(p.id)).map((p) => p.id)
  const all = ids.length > 0 && ids.length === visible.length
  function reset(next = 0) {
    setPage(next)
    select(new Set())
    setConfirm(undefined)
  }

  async function run(action: 'move' | 'remove' | 'pause' | 'resume') {
    if (busy || !ids.length) return
    setBusy(true)
    try {
      await manage({
        profileIds: ids,
        from: assign ? null : (model.id as Id<'models'>),
        action,
        destination: action === 'move' ? ((assign ? model.id : target) as Id<'models'>) : undefined,
      })
      toast.success(`Updated ${ids.length} profiles`)
      reset(index)
      assign?.()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update profiles')
    } finally {
      setBusy(false)
    }
  }

  async function browser(p: Member, stop = false) {
    setBusy(true)
    try {
      if (stop || !p.inUse)
        await apiFetch(
          '/api/profiles/' + encodeURIComponent(p.name) + (stop ? '/stop' : '/start'),
          { method: 'POST' },
        )
      if (stop) return
      const displays = await apiFetch<DisplaySession[]>('/api/displays')
      const live = displays.find((item) => item.profileName === p.name)
      if (live) navigate(buildVncSessionPath(live))
      else navigate('/vnc')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not open browser')
    } finally {
      setBusy(false)
    }
  }

  if (!rows.length) {
    return (
      <div className="m-auto flex max-w-full flex-col items-center gap-3 px-4 py-8 text-center">
        <span className="grid size-12 place-items-center rounded-2xl border border-line-soft bg-panel text-muted-copy">
          <Users className="size-6" />
        </span>
        <h2 className="text-base font-semibold">
          {loading ? 'Loading profiles…' : assign ? 'No unassigned profiles' : 'No profiles yet'}
        </h2>
        {!loading && actions && (
          <div className="flex flex-wrap items-center justify-center gap-2">{actions}</div>
        )}
      </div>
    )
  }

  return (
    <div className={assign ? 'flex min-h-0 flex-col gap-2' : 'flex min-h-48 flex-1 flex-col'}>
      <div
        className={
          assign
            ? 'flex items-center gap-2'
            : 'flex shrink-0 flex-wrap items-center gap-2 border-b border-line-soft px-3 py-2'
        }
      >
        <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-copy" />
            <Input
              type="search"
              placeholder="Find a profile"
              aria-label="Find a profile"
              className="h-8 pl-8 text-xs md:text-xs"
              value={search}
              onChange={(e) => {
                searchFor(e.target.value)
                reset()
              }}
            />
          </div>
          {!assign && (
            <select
              className="h-8 max-w-[46%] rounded-lg border border-line bg-field px-2 text-xs"
              aria-label="Filter by status"
              value={stage}
              onChange={(e) => {
                setStage(e.target.value)
                reset()
              }}
            >
              <option value="">All stages</option>
              {[
                'Needs login',
                'Warming up',
                'Avatar setup',
                'Active',
                'Paused',
                'Needs attention',
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          )}
        </div>
        {actions && (
          <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">{actions}</div>
        )}
      </div>
      {ids.length > 0 && (
        <fieldset
          disabled={busy}
          className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5 border-b border-line-soft bg-panel-subtle px-3 py-1.5 text-xs"
        >
          <span className="mr-auto">{ids.length} selected</span>
          {assign ? (
            <Button onClick={() => run('move')}>Assign to {model.name}</Button>
          ) : (
            <>
              <Button size="sm" variant="outline" onClick={() => run('resume')}>
                Resume
              </Button>
              <Button size="sm" variant="outline" onClick={() => run('pause')}>
                Pause
              </Button>
              {models.length > 1 && (
                <>
                  <select
                    className="h-8 max-w-48 rounded-lg border border-line bg-field px-2"
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value)
                      setConfirm(undefined)
                    }}
                    aria-label="Destination model"
                  >
                    <option value="">Move to…</option>
                    {models
                      .filter((m) => m.id !== model.id)
                      .map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                  </select>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!target}
                    onClick={() => setConfirm('move')}
                  >
                    Move
                  </Button>
                </>
              )}
              <Button size="sm" variant="ghost" onClick={() => setConfirm('remove')}>
                Remove
              </Button>
              {confirm && (
                <div className="flex w-full flex-wrap items-center gap-2 border-t border-line pt-2">
                  <span className="mr-auto">
                    {confirm === 'move'
                      ? 'Profiles will inherit the destination model’s automation.'
                      : 'Remove from this model and keep the profiles?'}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setConfirm(undefined)}>
                    Cancel
                  </Button>
                  <Button size="sm" onClick={() => run(confirm)}>
                    Confirm {confirm}
                  </Button>
                </div>
              )}
            </>
          )}
        </fieldset>
      )}
      <div
        key={index}
        className={
          assign
            ? 'min-h-24 overflow-auto rounded-xl border border-line-soft'
            : 'min-h-24 flex-1 overflow-auto'
        }
      >
        <table className="w-full text-left text-[13px] whitespace-nowrap [&_input]:align-middle [&_td]:px-3 [&_td]:py-1.5 [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium">
          <thead className="sticky top-0 z-10 bg-table-header text-xs text-muted-copy">
            <tr>
              <th className="w-9">
                <input
                  type="checkbox"
                  aria-label="Select this page"
                  checked={all}
                  disabled={busy || !visible.length}
                  onChange={() => {
                    select(new Set(all ? [] : visible.map((p) => p.id)))
                    setConfirm(undefined)
                  }}
                />
              </th>
              <th>
                Profile{' '}
                <span className="ml-1 rounded-md bg-panel-muted px-1.5 py-0.5 text-[11px] tabular-nums">
                  {loading ? '…' : filtered.length}
                </span>
              </th>
              <th>Stage</th>
              {!assign && (
                <>
                  <th>Posts</th>
                  <th className="hidden lg:table-cell">Next action · Kyiv</th>
                  <th>Next session</th>
                  <th className="text-right">Browser</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => (
              <tr
                key={p.id}
                className={
                  selected.has(p.id)
                    ? 'border-b border-line-soft bg-panel-selected'
                    : 'border-b border-line-soft hover:bg-panel-subtle'
                }
              >
                <td>
                  <input
                    type="checkbox"
                    checked={selected.has(p.id)}
                    aria-label={'Select ' + p.name}
                    disabled={busy}
                    onChange={() => {
                      const next = new Set(selected)
                      if (next.has(p.id)) next.delete(p.id)
                      else next.add(p.id)
                      select(next)
                      setConfirm(undefined)
                    }}
                  />
                </td>
                <td>
                  <button
                    className="block max-w-52 truncate font-medium hover:underline"
                    title={p.name}
                    onClick={() => show(p)}
                  >
                    {p.name}
                  </button>
                  {!p.hasAccount && (
                    <Link className="block text-xs brand-link" to={'/resources?profileId=' + p.id}>
                      Connect account
                    </Link>
                  )}
                </td>
                <td>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={
                        'size-1.5 rounded-full ' +
                        (p.issue || (!p.loggedIn && !p.paused)
                          ? 'bg-status-warning'
                          : p.paused
                            ? 'bg-muted-copy'
                            : p.stage === 'Warming up'
                              ? 'bg-status-info'
                              : 'bg-status-success')
                      }
                    />
                    {assign ? (p.loggedIn ? 'Logged in' : 'Needs login') : p.stage}
                  </span>
                  {p.issue && (
                    <div className="max-w-52 truncate text-xs text-status-warning" title={p.issue}>
                      {p.issue}
                    </div>
                  )}
                  {p.stage === 'Warming up' && (
                    <span className="text-xs text-muted-copy"> · Day {p.day || 1}</span>
                  )}
                </td>
                {!assign && (
                  <>
                    <td className="tabular-nums">
                      {p.posts} / {p.postTarget ?? '—'}
                    </td>
                    <td className="hidden text-muted-copy lg:table-cell">{nextActionLabel(p)}</td>
                    <td className="text-muted-copy">{nextLabel(p, now)}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7"
                          disabled={busy || p.changing || p.status === 'starting'}
                          onClick={() => browser(p)}
                        >
                          <Monitor />
                          {p.inUse ? 'View' : 'Open'}
                        </Button>
                        {p.inUse && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            className="h-7"
                            onClick={() => browser(p, true)}
                          >
                            Stop
                          </Button>
                        )}
                      </div>
                    </td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {!visible.length && (
          <div className="flex items-center justify-center gap-3 p-6 text-sm text-muted-copy">
            {loading ? 'Loading profiles…' : 'No matching profiles'}
            {!loading && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  searchFor('')
                  setStage('')
                  reset()
                }}
              >
                Clear filters
              </Button>
            )}
          </div>
        )}
      </div>
      {filtered.length > pageSize && (
        <nav
          aria-label="Profile pages"
          className="flex shrink-0 items-center gap-2 border-t border-line-soft px-3 py-1.5 text-xs text-muted-copy tabular-nums"
        >
          <span className="mr-auto">
            {index * pageSize + 1}–{index * pageSize + visible.length} of {filtered.length}
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Previous page"
            disabled={!index || busy}
            onClick={() => reset(index - 1)}
          >
            <ChevronLeft />
          </Button>
          <span>
            {index + 1} / {Math.ceil(filtered.length / pageSize)}
          </span>
          <Button
            size="icon"
            variant="ghost"
            aria-label="Next page"
            disabled={(index + 1) * pageSize >= filtered.length || busy}
            onClick={() => reset(index + 1)}
          >
            <ChevronRight />
          </Button>
        </nav>
      )}
      {details && <ProfileDetailsDialog profile={details} onClose={() => show(undefined)} />}
    </div>
  )
}
