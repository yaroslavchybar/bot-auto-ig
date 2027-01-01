import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function ModelCreateForm({
  initialName,
  saving,
  onSave,
  onCancel,
}: {
  initialName: string
  saving: boolean
  onSave: (name: string) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(initialName)
  const disabled = saving || !name.trim() || name.trim() === initialName
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!disabled) onSave(name.trim())
      }}
    >
      <Label className="grid gap-2 text-xs text-muted-copy">
        Model name
        <Input value={name} disabled={saving} onChange={(event) => setName(event.target.value)} />
      </Label>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button disabled={disabled}>
          {saving ? 'Saving…' : initialName ? 'Rename' : 'Create model'}
        </Button>
      </div>
    </form>
  )
}
