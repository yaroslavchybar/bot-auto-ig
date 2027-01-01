import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Monitor, Plus, Users } from 'lucide-react'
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
import { useFleet, type Member, type Group } from '../hooks/useFleet'
import { nextLabel } from '../hooks/useFleet'
import type { Model } from '../types'

type Props = { now: number; model: Model; models: Model[]; group: Group; loading: boolean }

export function ModelProfilesPanel(props: Props & { inline?: boolean }) {
  const [mode, setMode] = useState<'members' | 'assign' | 'create'>('members')
  const close = () => setMode('members')
  return (
    <div className={props.inline ? 'p-4' : 'h-full overflow-auto p-4'}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-sm font-semibold">
          {props.inline ? 'Add profiles' : 'Profiles · ' + props.group.members.length}
        </h2>
        <Button
          size="sm"
          variant={props.inline ? 'ghost' : 'outline'}
          onClick={() => setMode('assign')}
        >
          <Users /> Assign existing
        </Button>
        {!props.inline && (
          <Button className="brand-button" onClick={() => setMode('create')}>
            <Plus /> Create profiles
          </Button>
        )}
      </div>
      {props.inline ? (
        <BatchCreateForm inline fixedModelId={props.model.id} onCreated={close} onCancel={close} />
      ) : (
        <ProfileTable {...props} rows={props.group.members} />
      )}
      {mode !== 'members' && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) close()
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-auto border-line bg-panel text-ink sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {mode === 'create' ? 'Create profiles for ' : 'Assign profiles to '}
                {props.model.name}
              </DialogTitle>
            </DialogHeader>
            {mode === 'create' ? (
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
}: Props & { rows: Member[]; assign?: () => void }) {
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
  const filtered = rows.filter(
    (p) =>
      (!stage || stage === p.stage) && p.name.toLowerCase().includes(search.trim().toLowerCase()),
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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Find a profile"
          aria-label="Find a profile"
          className="max-w-64 bg-field"
          value={search}
          onChange={(e) => {
            searchFor(e.target.value)
            reset()
          }}
        />
        {!assign && (
          <select
            className="rounded-md border border-line bg-field p-2 text-sm"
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
              'Profile setup',
              'Active',
              'Paused',
              'Needs attention',
            ].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {loading && <span className="text-xs text-muted-copy">Loading profiles…</span>}
      </div>
      {ids.length > 0 && (
        <fieldset
          disabled={busy}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-panel-muted p-3 text-sm"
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
                    className="max-w-48 rounded-md border border-line bg-field p-2"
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
      <div className="overflow-auto rounded-xl border border-line-soft bg-panel">
        <table className="w-full text-left text-sm">
          <thead className="bg-panel-muted text-xs text-muted-copy">
            <tr>
              <th className="w-10 p-3">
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
              <th className="p-3">Profile</th>
              <th className="p-3">Stage</th>
              {!assign && (
                <>
                  <th className="p-3">Posts</th>
                  <th className="p-3">Next session</th>
                  <th className="p-3 text-right">Browser</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => (
              <tr key={p.id} className="border-t border-line-soft hover:bg-panel-hover">
                <td className="p-3">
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
                <td className="p-3">
                  <button className="font-medium hover:underline" onClick={() => show(p)}>
                    {p.name}
                  </button>
                  {!p.hasAccount && (
                    <Link className="block text-xs brand-link" to={'/resources?profileId=' + p.id}>
                      Connect account
                    </Link>
                  )}
                </td>
                <td className="p-3">
                  {assign ? (p.loggedIn ? 'Logged in' : 'Needs login') : p.stage}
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
                    <td className="p-3 tabular-nums">
                      {p.posts} / {p.postTarget ?? '—'}
                    </td>
                    <td className="p-3 text-muted-copy">{nextLabel(p, now)}</td>
                    <td className="p-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="outline"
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
          <p className="p-8 text-center text-sm text-subtle-copy">
            {loading ? 'Loading…' : 'No matching profiles.'}
          </p>
        )}
      </div>
      <div className="flex items-center justify-end gap-3 text-xs text-muted-copy">
        <span>
          {filtered.length} profiles · Page {index + 1}
        </span>
        <Button
          size="sm"
          variant="outline"
          disabled={!index || busy}
          onClick={() => reset(index - 1)}
        >
          Previous
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={(index + 1) * pageSize >= filtered.length || busy}
          onClick={() => reset(index + 1)}
        >
          Next
        </Button>
      </div>
      {details && <ProfileDetailsDialog profile={details} onClose={() => show(undefined)} />}
    </div>
  )
}
