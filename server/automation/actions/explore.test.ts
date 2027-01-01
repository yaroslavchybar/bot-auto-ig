import { test } from 'node:test'
import assert from 'node:assert/strict'
import { errors, type Page } from 'playwright-core'
import { visibleActionGeometry } from './action-locator.test-support.js'
import { openTopicResults } from './explore.js'
import { BrowseSession, SessionEnded } from './session.js'

function fixture(options: { missing?: boolean; checkpoint?: boolean; suggestedTag?: boolean } = {}) {
  let url = 'https://www.instagram.com/'
  const calls: string[] = []
  const control = (name: string) => ({ ...visibleActionGeometry,
    filter() { return this }, first() { return this }, isVisible: async () => true,
    waitFor: async () => { if (name === 'result' && options.missing) throw new errors.TimeoutError('Missing result') },
    hover: async () => { calls.push(`hover:${name}`) }, fill: async (value: string) => { calls.push(`type:${value}`) }, click: async () => {
      calls.push(`click:${name}`)
      if (name === 'result') url = 'https://www.instagram.com/explore/search/keyword/?q=%23strengthtraining'
    },
  })
  const page = { url: () => url,
    goto: async () => { throw new Error('Direct URL navigation is forbidden') },
    locator: (selector: string) => {
      if (selector.includes('[role="alert"]')) return { filter: () => ({ evaluateAll: async () => null }) }
      if (selector === 'a:has(svg[aria-label="Search"])') return control('search')
      if (selector === 'main header' || selector.startsWith('main a[href*=')) return control('loaded')
      if (selector === 'main a[href^="/explore/tags/"]') return { ...control('result'), evaluateAll: async () => [
        options.suggestedTag ? '/explore/tags/strengthtraining%F0%9F%8F%8B/' : '/explore/tags/strengthtraining/',
      ] }
      const expected = `main a[href="/explore/tags/${options.suggestedTag ? 'strengthtraining%F0%9F%8F%8B' : 'strengthtraining'}/"]`
      assert.equal(selector, expected, 'results must match the exact tag')
      return control('result')
    },
    getByRole: (role: string, options: unknown) => {
      assert.equal(role, 'textbox'); assert.deepEqual(options, { name: 'Search input', exact: true })
      return control('input')
    },
    keyboard: { press: async (key: string) => {
      assert.equal(key, 'Enter'); calls.push('enter')
      if (options.checkpoint) url = 'https://www.instagram.com/challenge/123/'
    } },
  } as unknown as Page
  const session = new BrowseSession(Date.now() + 60_000)
  session.wait = async () => { session.check() }
  return { page, session, calls }
}

test('topic navigation types a hashtag, presses Enter, and clicks its native result', async () => {
  const s = fixture()
  assert.equal(await openTopicResults(s.page, 'strength training', s.session), true)
  assert.deepEqual(s.calls, ['click:search', 'type:#strengthtraining', 'enter', 'click:result'])
})

test('native hashtag suggestions with emoji can open their result without constructing a URL', async () => {
  const s = fixture({ suggestedTag: true })
  assert.equal(await openTopicResults(s.page, 'strength training', s.session), true)
  assert.ok(s.calls.includes('click:result'))
})

test('missing results allow a fallback but never click another suggestion', async () => {
  const s = fixture({ missing: true })
  assert.equal(await openTopicResults(s.page, 'strength training', s.session), false)
  assert.ok(!s.calls.includes('click:result'))
})

test('checkpoint and stop conditions prevent result clicks', async () => {
  const s = fixture({ checkpoint: true })
  await assert.rejects(openTopicResults(s.page, 'strength training', s.session), /checkpoint needs attention/)
  assert.ok(!s.calls.includes('click:result'))
  const stopped = fixture()
  await assert.rejects(openTopicResults(stopped.page, 'strength training', new BrowseSession(0)), SessionEnded)
  assert.deepEqual(stopped.calls, [])
})
