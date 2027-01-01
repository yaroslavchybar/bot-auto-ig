import type { Page } from 'playwright-core'
import { isTemporaryUiError } from './ui-errors.js'
import { warmupBeginFollow, warmupConfirmFollow, warmupPauseFollows, type WarmupFollowRequest } from '../../shared/convexClient.js'
import { warmupTopics } from '../../shared/warmupTopics.js'
import type { WarmupActivityBudget } from '../../shared/warmupPlan.js'
import { followButton, profileControls } from '../follow.js'

import { clickAction } from './action-locator.js'
import { isUserHref } from './guards.js'
import { assertInstagramReady } from './instagram-state.js'
import { BrowseSession } from './session.js'
import { random, type ActionLogger } from './shared.js'
import { performProfileFollow } from './follow-safety.js'
import { searchExplore } from './explore.js'

function words(value: string) {
  return value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu)?.join(' ') ?? ''
}

export function profileMatchesTopics(text: string, topics: readonly string[]) {
  const content = ' ' + words(text) + ' '
  return topics.some(topic => {
    const phrase = words(topic)
    return phrase !== '' && content.includes(' ' + phrase + ' ')
  })
}

async function ownUsername(page: Page) {
  const navigationPath = await page.locator('a').filter({ has: page.locator('img[alt$="\'s profile picture"]') })
    .evaluateAll(links => links.find(a => !a.closest('main') && /^\/[\w.]+\/$/.test(a.getAttribute('href') ?? ''))?.getAttribute('href'));
  const username = navigationPath?.split('/')[1];
  if (!username) throw new Error('Could not identify the signed-in Instagram account');
  return username;
}

const dependencies = { beginFollow: warmupBeginFollow, confirmFollow: warmupConfirmFollow, ownUsername,
  follow: performProfileFollow, pauseFollows: warmupPauseFollows, search: searchExplore }

export async function followTopicAccounts(page: Page, interests: string | readonly string[], budget: WarmupActivityBudget,
  session: BrowseSession, request: Omit<WarmupFollowRequest, 'username'>, log: ActionLogger, deps = dependencies,
  interlude?: () => Promise<boolean>): Promise<void> {
  const topics = warmupTopics(interests)
  if (!topics.length || !budget.remaining('profiles') || !budget.remaining('follows')) return
  session.check()
  const recover = async (error: unknown, action: string) => {
    session.check()
    if (!isTemporaryUiError(error)) throw error
    await assertInstagramReady(page, session)
    log({ event: 'automation.warmup.engagement_skipped', action, error })
  }
  let candidates: string[]
  try {
    const own = (await deps.ownUsername(page)).toLowerCase()
    if (!await deps.search(page, topics[Math.floor(Math.random() * topics.length)], session)) return
    await assertInstagramReady(page)
    const hrefs = await page.locator('main a[href]').evaluateAll(links => [...new Set(links
      .filter(link => link.textContent?.trim()).map(link => link.getAttribute('href')))].filter(href => href !== null))
    candidates = hrefs.filter(isUserHref).filter(href => href.split('/')[1].toLowerCase() !== own).slice(0, 20)
  } catch (error) { await recover(error, 'search'); return }
  const allowed = async () => { session.check(); await assertInstagramReady(page); session.check(); return true }
  let needsInterlude = false
  while (candidates.length && !session.stopped() && budget.remaining('profiles') && budget.remaining('follows')) {
    if (needsInterlude && (!interlude || !await interlude())) break
    needsInterlude = false
    if (!budget.take('profiles')) break
    const href = candidates.splice(Math.floor(Math.random() * candidates.length), 1)[0]
    try {
      await page.goto(`https://www.instagram.com${href}`, { waitUntil: 'domcontentloaded', timeout: session.timeout(15_000) })
      const header = profileControls(page)
      await header.waitFor({ state: 'visible', timeout: session.timeout(10_000) })
      await allowed()
      const text = await header.innerText()
      session.check()
      if (!profileMatchesTopics(text, topics)) {
        log({ event: 'automation.warmup.account_off_topic', targetUsername: href.split('/')[1] })
        continue
      }
    } catch (error) { await recover(error, 'profile'); continue }
    await session.wait(random(2000, 4000))
    if (!budget.remaining('follows')) continue
    try {
      if (!await followButton(page).isVisible()) continue
      await allowed()
    } catch (error) { await recover(error, 'follow_control'); continue }
    const followRequest = { ...request, username: href.split('/')[1] }
    if (!await deps.beginFollow(followRequest)) continue
    budget.take('follows')
    await allowed()
    const followed = await deps.follow(page, allowed,
      () => clickAction(followButton(page), session.timeout(10_000)),
      () => deps.confirmFollow(followRequest).then(() => {}), async reason => {
        budget.plan.follows = budget.used.follows
        log({ event: 'automation.follow_paused', reason })
        await deps.pauseFollows(request.profileId, request.date, reason)
      }, session.timeout(15_000))
    if (followed) {
      needsInterlude = true
      log({ event: 'automation.warmup.topic_follow', targetUsername: followRequest.username })
    }
    await session.wait(random(4000, 8000))
  }
}
