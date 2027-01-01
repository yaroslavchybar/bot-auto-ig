import { AsyncLocalStorage } from 'node:async_hooks'
import {
  aiStepSettings,
  validateAiSettings,
  type AiSettings,
  type AiStep,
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
