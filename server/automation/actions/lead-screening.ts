import { errors, type Page } from 'playwright-core'
import { SCREENING_CHOICES, type ProfileScreeningSettings } from '../../shared/aiSettings.js'
import { currentScreeningSettings } from '../ai-settings.js'
import { BrowseSession } from './session.js'
import { assertInstagramReady } from './instagram-state.js'
import { requestOpenRouterDecision } from './openrouter-decision.js'
import { addLogContext } from '../../shared/logger.js'
import sharp from 'sharp'
import { captureViewportScreenshot } from './screenshot.js'
export const LEAD_NON_ENGLISH_MIN_PROBABILITY = 0.7
const SCREENING_TIMEOUT = 30_000
const MAX_IMAGE_WIDTH = 1568
export type LeadCategory = 'male' | 'female' | 'business'
export type LeadDecision = {
  category: LeadCategory
  confidence: number
  model: string
  englishTextCheckPassed?: boolean
}
const categories = SCREENING_CHOICES
type DecisionOptions = { key?: string; fetcher?: typeof fetch }

const state = (screenshot: Buffer, settings: ProfileScreeningSettings) => [
  settings.state,
  {
    type: 'image_url' as const,
    image_url: { url: `data:image/jpeg;base64,${screenshot.toString('base64')}` },
  },
]
const questions = (settings: ProfileScreeningSettings) => ({
  account_type: {
    type: 'choice',
    instructions: settings.instructions,
    criteria: settings.criteria,
  },
})

async function classify(
  model: string,
  screenshot: Buffer,
  settings: ProfileScreeningSettings,
  timeout: number,
  options: DecisionOptions,
): Promise<Omit<LeadDecision, 'model'>> {
  const data = (await requestOpenRouterDecision({
    kind: 'lead', model, screenshot, timeout, ...options, errorPrefix: 'Lead decision provider',
    payload: {
      model,
      state: state(screenshot, settings),
      questions: questions(settings),
    },
  })) as {
    answers?: {
      account_type?: { type?: unknown; probabilities?: Record<string, unknown> }
    }
  }
  const answer = data?.answers?.account_type
  if (answer?.type !== 'choice') throw new Error('Invalid lead decision')
  const scores = categories.map((category) => answer.probabilities?.[category])
  if (
    !scores.every(
      (value): value is number =>
        typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1,
    )
  )
    throw new Error('Invalid lead probabilities')
  const highest = Math.max(...scores)
  if (highest === 0 || scores.filter((score) => score === highest).length !== 1)
    throw new Error('Ambiguous lead probabilities')
  const best = scores.indexOf(highest)
  return { category: categories[best], confidence: scores[best] }
}

async function checkFollowEligibility(
  screenshot: Buffer,
  settings: ProfileScreeningSettings,
  timeout: number,
  options: DecisionOptions,
): Promise<boolean> {
  const data = (await requestOpenRouterDecision({
    kind: 'lead_follow_check', model: settings.followModel, screenshot, timeout, ...options,
    errorPrefix: 'Lead follow check provider',
    payload: {
      model: settings.followModel,
      state: state(screenshot, settings),
      questions: {
        non_english_text: { type: 'noul', instructions: settings.nonEnglishText },
      },
    },
  })) as { answers?: Record<string, { type?: unknown; noul?: unknown } | undefined> }
  const answer = data?.answers?.non_english_text
  if (
    answer?.type !== 'noul' ||
    typeof answer.noul !== 'number' ||
    !Number.isFinite(answer.noul) ||
    answer.noul < 0 ||
    answer.noul > 1
  )
    throw new Error('Invalid lead follow check')
  return answer.noul < LEAD_NON_ENGLISH_MIN_PROBABILITY
}

export async function decideLead(
  screenshot: Buffer,
  timeout: number,
  options: { key?: string; fetcher?: typeof fetch } = {},
): Promise<LeadDecision> {
  const settings = currentScreeningSettings()
  addLogContext({ screeningModel: settings.model })
  const deadline = Date.now() + timeout
  const decision = {
    model: settings.model,
    ...(await classify(settings.model, screenshot, settings, timeout, options)),
  }
  if (decision.category !== 'male') return decision
  const remaining = deadline - Date.now()
  if (remaining <= 0) throw new errors.TimeoutError('Lead screening timed out before the follow-up check')
  return { ...decision, englishTextCheckPassed: await checkFollowEligibility(screenshot, settings, remaining, options) }
}

export async function screenLead(
  page: Page,
  username: string,
  session: BrowseSession,
  request = decideLead,
): Promise<LeadDecision> {
  const correctProfile = () =>
    new URL(page.url()).pathname.replaceAll('/', '').toLowerCase() === username.toLowerCase()
  session.check()
  if (!correctProfile()) throw new Error('Lead profile navigation changed')
  addLogContext({ screeningStage: 'profile_header' })
  await page.locator('main header').waitFor({ state: 'visible', timeout: session.timeout(10_000) })
  addLogContext({ screeningStage: 'profile_username' })
  await page
    .locator('main header')
    .getByText(username, { exact: true })
    .first()
    .waitFor({ state: 'visible', timeout: session.timeout(5000) })
  await assertInstagramReady(page)
  addLogContext({ screeningStage: 'profile_avatar' })
  await page
    .locator('main header img')
    .first()
    .waitFor({ state: 'visible', timeout: session.timeout(3000) })
    .catch(() => {})
  session.check()
  addLogContext({ screeningStage: 'screenshot' })
  const captureStarted = Date.now()
  const viewport = page.viewportSize()
  const image = sharp(await captureViewportScreenshot(page, session))
  if (viewport && viewport.width > MAX_IMAGE_WIDTH)
    image.extract({ left: 0, top: 0, width: MAX_IMAGE_WIDTH, height: viewport.height })
  const screenshot = await image.jpeg({ quality: 70 }).toBuffer()
  session.check()
  addLogContext({ screenshotCaptureMs: Date.now() - captureStarted, screenshotBytes: screenshot.length, screeningStage: 'provider' })
  if (!correctProfile()) throw new Error('Lead profile navigation changed')
  const result = await request(screenshot, session.timeout(SCREENING_TIMEOUT))
  session.check()
  if (!correctProfile()) throw new Error('Lead profile navigation changed')
  addLogContext({ screeningStage: 'complete' })
  return result
}
