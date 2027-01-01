import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isSessionDecision } from './sessionDecision.js'

test('public decisions reject invalid scores and profile decisions', () => {
  const result = { kind: 'interest', status: 'complete', confidence: 0.87, related: true }
  assert.equal(isSessionDecision(result), true)
  for (const confidence of [NaN, Infinity, -0.1, 1.1, '0.8', null])
    assert.equal(isSessionDecision({ ...result, confidence }), false)
  assert.equal(isSessionDecision({ ...result, kind: 'profile' }), false)
  assert.equal(isSessionDecision({ ...result, related: 'yes' }), false)
})
