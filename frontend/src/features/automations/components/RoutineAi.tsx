import { RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Field } from './RoutineFields'
import {
  aiStepSettings,
  MAX_AI_PROMPT_LENGTH,
  DECISION_MODELS,
  type AiSettings,
} from '../../../../../server/shared/aiSettings'

function ModelSelect({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string
  value: string
  disabled: boolean
  onChange: (model: string) => void
}) {
  return (
    <Select value={value} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full border-line bg-field text-ink">
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="panel-dropdown">
        {DECISION_MODELS.map((model) => (
          <SelectItem key={model} value={model}>
            {model}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function PromptField({
  id,
  label,
  hint,
  value,
  disabled,
  rows = 5,
  onChange,
}: {
  id: string
  label: string
  hint?: string
  value: string
  disabled: boolean
  rows?: number
  onChange: (value: string) => void
}) {
  return (
    <Field id={id} label={label}>
      <Textarea
        id={id}
        rows={rows}
        value={value}
        disabled={disabled}
        maxLength={MAX_AI_PROMPT_LENGTH}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint && <p className="text-xs text-muted-copy">{hint}</p>}
    </Field>
  )
}

export function RoutineAi({
  value = {},
  disabled,
  onChange,
}: {
  value?: AiSettings
  disabled: boolean
  onChange: (value: AiSettings) => void
}) {
  const settings = aiStepSettings('interestMatch', value)
  const update = (patch: Partial<typeof settings>) =>
    onChange({ interestMatch: { ...settings, ...patch } })
  return (
    <section
      className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain rounded-xl border border-line-soft p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold text-ink">Interest matching</h4>
        <Button
          type="button"
          variant="ghost"
          className="h-8 px-2 text-xs"
          disabled={disabled || !value.interestMatch}
          onClick={() => onChange({})}
        >
          <RotateCcw className="size-3.5" />
          Reset
        </Button>
      </div>
      <Field id="ai-interestMatch-model" label="AI model">
        <ModelSelect
          id="ai-interestMatch-model"
          value={settings.model}
          disabled={disabled}
          onChange={(model) => update({ model })}
        />
      </Field>
      <PromptField
        id="ai-interestMatch-prompt"
        label="Prompt"
        rows={9}
        value={settings.prompt}
        disabled={disabled}
        onChange={(prompt) => update({ prompt })}
      />
    </section>
  )
}
