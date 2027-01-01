import test from 'node:test'
import assert from 'node:assert/strict'
import { loadFullRuntimeSnapshot } from './readiness.js'

test('runtime expansion uses the latest duplicate rows', async () => {
  const first = { automation: {}, profiles: [{ id: 'p', paused: false }], warmups: [{ profileId: 'p', nextRunAt: 0 }], progress: [] }
  const result = await loadFullRuntimeSnapshot('a', ['m'], first, async () => ({
    profiles: [{ id: 'p', paused: true }], warmups: [{ profileId: 'p', nextRunAt: 50 }],
    progress: [], isDone: true, nextCursor: null,
  }))
  assert.deepEqual(result.profiles, [{ id: 'p', paused: true }])
  assert.equal(result.warmups?.[0].nextRunAt, 50)
})

for (const kind of ['missing page', 'missing cursor', 'repeated cursor', 'cursor cycle', 'empty pages'] as const) {
  test(`runtime expansion rejects ${kind} instead of reporting a complete snapshot`, async () => {
    let pages = 0
    const fetch = async () => {
      pages++
      if (kind === 'missing page') return null
      return { profiles: [], isDone: false, nextCursor: kind === 'missing cursor' ? null
        : kind === 'repeated cursor' ? 'repeat' : kind === 'cursor cycle' ? String(pages % 2) : String(pages) }
    }
    await assert.rejects(loadFullRuntimeSnapshot('a', ['m'], null, fetch), /Runtime/)
    assert.ok(pages <= 500)
  })
}

test('models can span more than 500 runtime pages', async () => {
  let count = 0
  const snapshot = await loadFullRuntimeSnapshot('a', ['m'], null, async () => ({
    profiles: [{ id: String(++count) }], isDone: count === 501, nextCursor: String(count),
  }))
  assert.equal(snapshot.profiles?.length, 501)
})
