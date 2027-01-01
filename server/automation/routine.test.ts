import { expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { runRoutineSession } from './routine.js'

test('routine passes tags to browsing, respects revoked access and records the session', async () => {
  const page = { url: () => 'https://www.instagram.com/' } as Page
  for (const stopped of [true, false]) {
    let access = true
    const records: unknown[][] = []
    const result = await runRoutineSession({
      _id: 'a', name: 'Daily', routine: {
        headless: false, activity: { session_min_minutes: 4 }, interests: [{ label: 'Fishing', description: 'Angling with a rod' }],
      },
    }, 'p', page, () => {}, () => false, {
      ready: async () => true,
      instagram: async () => {},
      session: async (_profile, _automation, settings, _page, _log, shouldStop) => {
        expect(settings).toEqual({ session_min_minutes: 4, warmup_topics: ['Angling with a rod'], warmup_labels: ['Fishing'] })
        expect(shouldStop()).toBe(false)
        access = !stopped
        return { reason: shouldStop() ? 'stopped' : 'finished', minutes: 1 }
      },
      record: async (...args) => { records.push(args) },
    }, () => access)
    expect(result).toBe(true)
    expect(records).toEqual([['a', 'p', !stopped, undefined]])
  }
})
