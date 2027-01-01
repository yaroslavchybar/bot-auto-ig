import { useState } from 'react'
import { useMutation } from 'convex/react'
import { Play, Pause } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../../../../../convex/_generated/api'
import type { Automation } from '../../automations/types'
import { getAutomationDisplayStatus, getStatusLabel } from '../../automations/types'
import { Button } from '@/components/ui/button'
import { useNavigate } from '@/lib/router'

export function ModelRun({
  id,
  automation,
  disabled,
  editing,
}: {
  id: string
  automation?: Automation
  disabled?: boolean
  editing?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const toggle = useMutation(api.automations.mutations.setActive)
  const navigate = useNavigate()
  const active = automation?.isActive
  const stopping = !active && automation?.status === 'running'
  async function change() {
    if (!automation) return navigate('/models/' + id + '/automation')
    setBusy(true)
    try {
      await toggle({ id: automation._id, isActive: !active })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not change automation')
    } finally {
      setBusy(false)
    }
  }
  const status = automation && getAutomationDisplayStatus(automation)
  return (
    <div className="flex shrink-0 items-center gap-3">
      <span role="status" className="hidden items-center gap-1.5 text-xs text-muted-copy sm:flex">
        <span
          className={`size-2 rounded-full ${status === 'failed' ? 'bg-status-danger' : active ? 'bg-status-success' : 'bg-subtle-copy'}`}
        />
        {disabled && !automation
          ? 'Loading…'
          : stopping
            ? 'Stopping'
            : !automation
              ? 'Not configured'
              : status === 'failed'
                ? 'Failed'
                : !active
                  ? 'Paused'
                  : status
                    ? getStatusLabel(status)
                    : 'Enabled'}
      </span>
      {(!editing || automation) && (
        <Button
          size="sm"
          variant={active ? 'outline' : 'default'}
          className={active ? 'button-panel' : 'brand-button'}
          disabled={disabled || busy || stopping}
          onClick={change}
        >
          {active ? <Pause /> : <Play />}
          {!automation ? 'Configure' : active ? 'Pause all' : 'Start'}
        </Button>
      )}
    </div>
  )
}
