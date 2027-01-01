import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Locator } from 'playwright-core'
import { withAiSettings, currentAiStep } from './ai-settings.js'
import {
  AI_DEFAULTS,
  validateAiSettings,
  type AiSettings,
} from '../shared/aiSettings.js'
import { decideTopic, createTopicMatcher } from './actions/topic-intent.js'
import { BrowseSession } from './actions/session.js'

test('concurrent automations use their own prompts and models in actual decision requests', async () => {
  const requests: Array<{ model: string; questions: Record<string, { instructions: string }> }> = []
  const image = Buffer.from('fixture image')
  const run = (model: string, prompt: string) =>
    withAiSettings(
      {
        interestMatch: { model, prompt },
      },
      async () => {
        await Promise.resolve()
        const fetcher = (async (_url: unknown, init: RequestInit) => {
          const body = JSON.parse(String(init.body))
          requests.push(body)
          const question = Object.keys(body.questions)[0]
          return Response.json({ answers: { [question]: { type: 'noul', noul: 0.9 } } })
        }) as typeof fetch
        assert.equal(
          (
            await decideTopic({ topics: ['Fishing'], screenshot: image }, 5000, {
              key: 'test',
              fetcher,
            })
          ).related,
          true,
        )
      },
    )
  await Promise.all([run('liquid/d1-ultra', 'Fishing only'), run('respan/span-02', 'Cooking only')])
  assert.deepEqual(
    requests.map((body) => [body.model, Object.values(body.questions)[0].instructions]).sort(),
    [
      ['liquid/d1-ultra', 'Fishing only'],
      ['respan/span-02', 'Cooking only'],
    ],
  )
  assert.deepEqual(currentAiStep('interestMatch'), AI_DEFAULTS.interestMatch)
})

test('changing an automation prompt invalidates its cached content decision', async () => {
  let calls = 0
  const matcher = createTopicMatcher(
    async () => {
      calls++
      return { confidence: 0.9, related: true }
    },
    async () => Buffer.from('image'),
  )
  const target = { page: () => ({}) } as unknown as Locator
  const context = { text: 'Fishing', relationship: 'unknown' as const }
  const run = (prompt: string) =>
    withAiSettings({ interestMatch: { model: 'liquid/d1-ultra', prompt } }, () =>
      matcher(context, ['Fishing'], new BrowseSession(), () => {}, target),
    )
  await run('First prompt')
  await run('First prompt')
  assert.equal(calls, 1)
  await run('Changed prompt')
  assert.equal(calls, 2)
})

test('AI settings reject blank or oversized prompts, unknown steps and unsupported models', () => {
  for (const settings of [
    { interestMatch: { model: 'liquid/d1-ultra', prompt: ' ' } },
    { interestMatch: { model: 'liquid/d1-ultra', prompt: 'x'.repeat(10_001) } },
    { interestMatch: { model: 'missing/model', prompt: 'Fishing' } },
    { unexpected: { model: 'liquid/d1-ultra', prompt: 'Fishing' } },
  ])
    assert.throws(() => validateAiSettings(settings as AiSettings))
})
