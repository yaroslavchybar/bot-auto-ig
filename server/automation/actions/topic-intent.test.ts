import { test, expect } from 'bun:test'
import { topicContentMatches } from './topic-intent.js'
import { BrowseSession } from './session.js'

test('topics match whole words and phrases locally', async () => {
  const matches = (text: string) => topicContentMatches({ text, relationship: 'unknown' }, ['art', 'Trail running'], new BrowseSession())
  expect(await matches('Party')).toBe(false)
  expect(await matches('Modern #Art')).toBe(true)
  expect(await matches('trail-running')).toBe(true)
  expect(await matches('')).toBe(false)
})
