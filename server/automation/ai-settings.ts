import { AsyncLocalStorage } from 'node:async_hooks'
import {
  aiStepSettings,
  profileScreeningSettings,
  validateAiSettings,
  type AiSettings,
  type AiStep,
  type ProfileScreeningSettings,
} from '../shared/aiSettings.js'

const settings = new AsyncLocalStorage<AiSettings>()

export function withAiSettings<T>(
  value: AiSettings | undefined,
  run: () => Promise<T>,
): Promise<T> {
  validateAiSettings(value)
  return settings.run(value ?? {}, run)
}

export const currentAiStep = (step: AiStep) => aiStepSettings(step, settings.getStore())

export const currentScreeningSettings = (): ProfileScreeningSettings =>
  profileScreeningSettings(settings.getStore())
