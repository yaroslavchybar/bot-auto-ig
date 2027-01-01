import type { Page } from 'playwright-core'
import { requestOpenRouterDecision } from './openrouter-decision.js'
import { currentAiStep } from '../ai-settings.js'
import { TOPIC_CONFIDENCE, TOPIC_DECISION_TIMEOUT } from './topic-intent.js'
import { BrowseSession, SessionEnded } from './session.js'
import type { ActionLogger } from './shared.js'
import { captureGridScreenshot, type GridTile } from './post-grid.js'

export const EXPLORE_TILE_SELECTOR = 'main a[href*="/p/"], main a[href*="/reel/"]'

export async function readExploreTiles(page: Page): Promise<GridTile[]> {
  return page.locator(EXPLORE_TILE_SELECTOR).evaluateAll((links) =>
    links.flatMap((link) => {
      const href = link.getAttribute('href'),
        box = link.getBoundingClientRect()
      if (!href || !/^\/(?:[\w.]+\/)?(?:p|reel)\/[\w-]+\/$/.test(href)) return []
      return [{ href, box: { x: box.x, y: box.y, width: box.width, height: box.height } }]
    }),
  )
}

export async function decideExploreGrid(
  screenshot: Buffer,
  count: number,
  topics: readonly string[],
  timeout: number,
  options: { key?: string; fetcher?: typeof fetch } = {},
): Promise<number[]> {
  if (!Number.isInteger(count) || count < 1 || count > 4 || !topics.length) return []
  const { model, prompt } = currentAiStep('interestMatch')
  const questions = Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `post_${index + 1}`,
      {
        type: 'noul',
        instructions: `Does ONLY the tile marked ${index + 1} match at least one independent interest description? Apply this rule to that tile alone. ${prompt}`,
      },
    ]),
  )
  const data = (await requestOpenRouterDecision({
    kind: 'topic',
    model,
    screenshot,
    timeout,
    ...options,
    errorPrefix: 'Explore grid provider',
    payload: {
      model,
      state: [
        JSON.stringify({ topics, numberedTiles: count }),
        {
          type: 'image_url',
          image_url: { url: `data:image/jpeg;base64,${screenshot.toString('base64')}` },
        },
      ],
      questions,
    },
  })) as { answers?: Record<string, { type?: unknown; noul?: unknown }> } | null
  const selected: number[] = []
  for (let number = 1; number <= count; number++) {
    const answer = data?.answers?.[`post_${number}`]
    if (
      answer?.type !== 'noul' ||
      typeof answer.noul !== 'number' ||
      !Number.isFinite(answer.noul) ||
      answer.noul < 0 ||
      answer.noul > 1
    )
      throw new Error('Explore grid provider returned an invalid decision')
    if (answer.noul >= TOPIC_CONFIDENCE) selected.push(number)
  }
  return selected
}

export async function matchExploreGrid(
  page: Page,
  tiles: readonly GridTile[],
  topics: readonly string[],
  session: BrowseSession,
  log: ActionLogger,
  request = decideExploreGrid,
): Promise<string[]> {
  if (!tiles.length || tiles.length > 4 || !topics.length) return []
  try {
    const bounded = new BrowseSession(Math.min(session.end, Date.now() + TOPIC_DECISION_TIMEOUT), () =>
      session.stopped(),
    )
    const screenshot = await captureGridScreenshot(page, tiles, bounded, () => readExploreTiles(page))
    bounded.check()
    const numbers = await request(screenshot, tiles.length, topics, bounded.timeout(TOPIC_DECISION_TIMEOUT))
    bounded.check()
    const selected = numbers.map((number) => tiles[number - 1]!.href)
    log({
      event: 'automation.warmup.explore_grid_decision',
      tileCount: tiles.length,
      selectedNumbers: numbers,
      selectedPosts: selected,
      imageBytes: screenshot.length,
      model: currentAiStep('interestMatch').model,
    })
    return selected
  } catch {
    if (session.stopped()) throw new SessionEnded('Browsing session ended')
    log({
      event: 'automation.warmup.explore_grid_failed',
      outcome: 'skipped',
      reason: 'Grid decision unavailable',
    })
    return []
  }
}
