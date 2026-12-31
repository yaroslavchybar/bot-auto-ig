import type { Locator, Page } from 'playwright-core'
import { errors } from 'playwright-core'
import { messageButton } from './follow.js'
import { clickAction } from './actions/action-locator.js'
import { BrowseSession } from './actions/session.js'
import { random } from './actions/shared.js'
import { currentLogScope, redactLogValues } from '../shared/logger.js'
import { ownUsername } from './follow-back.js'

const editorSelector = '[role="textbox"][contenteditable="true"]'
const closeControl = './/*[@role="button" or self::button][@aria-label="Close" or .//*[@aria-label="Close"]]'

const recipientSelector = (username: string) => {
  const paths = [`/${username}/`, `/${username}`]
  const hrefs = paths.flatMap(path => [path, `https://www.instagram.com${path}`, `https://instagram.com${path}`])
  return `a:is(${hrefs.map(href => `[href="${href}" i]`).join(',')})`
}

export const outreachMessagePopup = (page: Page, username: string) => {
  const recipient = page.locator(recipientSelector(username))
  const overlay = page.locator(editorSelector)
    .locator(`xpath=ancestor::div[count(${closeControl})=1][count(.//*[@role="textbox"][@contenteditable="true"])=1]`)
    .filter({ has: recipient }).filter({ visible: true }).last()
  const inbox = page.locator('main').filter({ has: page.locator('[aria-label="Thread list"]') })
    .filter({ has: recipient }).filter({ has: page.locator(editorSelector) }).filter({ visible: true })
  return overlay.or(inbox).last()
}

const ownMessages = (page: Page, username: string, own: string) => {
  const article = '[role="article"][aria-roledescription="message"]'
  const labels = ['React to', 'Reply to', 'See more options for']
    .map(action => `[aria-label="${action} message from ${own}"]`).join(',')
  const sender = page.locator(`[role="group"][aria-label="Message actions"] [role="button"]:is(${labels})`)
  const actions = './/*[@role="group"][@aria-label="Message actions"]//*[@role="button"][contains(@aria-label," message from ")]'
  return outreachMessagePopup(page, username).locator(article)
    .locator(`xpath=ancestor::*[count(.//*[@role="article"][@aria-roledescription="message"])=1][${actions}][1]`)
    .filter({ has: sender }).locator(article)
}

export const outgoingMessageText = (page: Page, username: string, own: string, text: string) => ownMessages(page, username, own)
  .filter({ has: page.getByText(text, { exact: true }) })

export async function ownMessageState(page: Page, username: string, session: BrowseSession) {
  session.check()
  const popup = outreachMessagePopup(page, username)
  await popup.locator(editorSelector).waitFor({ state: 'visible', timeout: session.timeout(5000) })
  const own = await ownUsername(page)
  const count = await ownMessages(page, username, own).count()
  session.check()
  return { ownUsername: own, hasOwnMessage: count > 0,
    threadId: new URL(page.url()).pathname.match(/^\/direct\/t\/(\d{1,40})\/?$/)?.[1] }
}

export async function openOutreachMessage(page: Page, username: string, session: BrowseSession): Promise<Locator> {
  session.check()
  if (new URL(page.url()).pathname.toLowerCase() !== `/${username.toLowerCase()}/`)
    throw new Error('Outreach profile navigation changed')
  if (await messageButton(page).isVisible()) {
    await clickAction(messageButton(page), session.timeout(15_000))
  } else {
    await clickAction(page.locator('main header').getByRole('button', { name: 'Options', exact: true }), session.timeout(10_000))
    await clickAction(page.getByRole('dialog').getByRole('button', { name: 'Send message', exact: true }), session.timeout(10_000))
  }
  const popup = outreachMessagePopup(page, username)
  const composer = popup.locator(editorSelector)
  try {
    await composer.waitFor({ state: 'visible', timeout: session.timeout(20_000) })
  } catch (error) {
    const diagnostics = await Promise.allSettled([
      page.locator(editorSelector).filter({ visible: true }).count(), popup.count(),
    ])
    currentLogScope()?.add({
      dmEditorCount: diagnostics[0].status === 'fulfilled' ? diagnostics[0].value : undefined,
      dmRecipientPopupCount: diagnostics[1].status === 'fulfilled' ? diagnostics[1].value : undefined,
      dmPageKind: new URL(page.url()).pathname.startsWith('/direct/') ? 'inbox' : 'profile',
    })
    throw error
  }
  return composer
}

export async function typeOutreachMessage(composer: Locator, message: string, session: BrowseSession) {
  redactLogValues(message)
  session.check()
  const input = await composer.elementHandle({ timeout: session.timeout(5000) })
  if (!input) throw new Error('Message editor is detached or missing')
  const keyboard = composer.page().keyboard
  const checkFocus = async () => {
    session.check()
    if (!await input.evaluate(node => node.isConnected && node.ownerDocument.activeElement === node))
      throw new Error('Message editor lost keyboard focus')
  }
  try {
    await clickAction(composer, session.timeout(10_000))
    await checkFocus()
    await keyboard.press('ControlOrMeta+A')
    await checkFocus()
    await keyboard.press('Backspace')
    const draft = message.replace(/\r\n?/g, '\n')
    for (const character of draft) {
      await checkFocus()
      if (character === '\n') await keyboard.press('Shift+Enter')
      else await keyboard.type(character, { delay: random(40, 110) })
    }
    session.check()
    const actual = (await input.innerText()).replace(/\r\n?/g, '\n')
    if (draft ? actual !== draft : actual.trim() !== '')
      throw new Error('Message draft does not match the prepared text')
  } finally {
    await input.dispose().catch(() => {})
  }
}

export async function sendOutreachMessage(page: Page, username: string, session: BrowseSession) {
  session.check()
  await clickAction(outreachMessagePopup(page, username).getByRole('button', { name: 'Send', exact: true }), session.timeout(10_000))
}

export async function closeOutreachMessage(page: Page, username: string, session: BrowseSession) {
  session.check()
  const fromInbox = new URL(page.url()).pathname.startsWith('/direct/')
  if (fromInbox) {
    const links = page.locator('main').locator(recipientSelector(username)).filter({ visible: true })
    const header = links.filter({ hasNotText: /^View profile$/ }).first()
    const viewProfile = links.filter({ hasText: /^View profile$/ }).first()
    const chooseView = random(0, 1) < 0.5
    const preferred = chooseView ? viewProfile : header
    const fallback = chooseView ? header : viewProfile
    await clickAction(await preferred.isVisible() ? preferred : fallback, session.timeout(10_000))
    await page.waitForURL(url => url.pathname.toLowerCase() === `/${username.toLowerCase()}/`, {
      waitUntil: 'domcontentloaded', timeout: session.timeout(10_000),
    })
    session.check()
    await page.locator('main header').waitFor({ state: 'visible', timeout: session.timeout(5000) })
  }
  const popup = outreachMessagePopup(page, username)
  const messages = page.getByRole('heading', { name: 'Messages', exact: true }).filter({ visible: true }).last()
  if (fromInbox) {
    try {
      await popup.or(messages).first().waitFor({ state: 'visible', timeout: session.timeout(5000) })
    } catch (error) {
      session.check()
      if (!(error instanceof errors.TimeoutError)) throw error
    }
  }
  session.check()
  if (await popup.isVisible()) {
    await clickAction(popup.getByRole('button', { name: 'Close', exact: true }), session.timeout(10_000))
    await popup.waitFor({ state: 'hidden', timeout: session.timeout(5000) })
  }
  session.check()
  if (await messages.isVisible()) {
    const header = messages.locator(`xpath=ancestor::div[${closeControl}][1]`)
    await clickAction(header.getByRole('button', { name: 'Close', exact: true }), session.timeout(5000))
    await messages.waitFor({ state: 'hidden', timeout: session.timeout(5000) })
  }
  const options = page.locator('main header').getByRole('button', { name: 'Options', exact: true })
  if (await options.isVisible() && await options.getAttribute('aria-expanded') === 'true')
    await clickAction(options, session.timeout(5000))
}
