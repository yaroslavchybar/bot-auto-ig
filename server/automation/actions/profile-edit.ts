import type { Page } from 'playwright-core'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { clickAction } from './action-locator.js'
import { assertInstagramReady } from './instagram-state.js'
import { dismissPopups } from './navigation.js'
import { openOwnProfile } from './profiles.js'
import { BrowseSession } from './session.js'
import type { ActionLogger, StopCheck } from './shared.js'

export type ProfileEditTask = {
  kind: 'avatar'
  currentUsername: string
  path: string
}
export type ProfileEditResult = 'applied' | 'failed' | 'uncertain'

export async function editProfileInBrowser(
  page: Page,
  task: ProfileEditTask,
  log: ActionLogger,
  shouldStop: StopCheck,
): Promise<ProfileEditResult> {
  if (task.kind !== 'avatar' || !task.path) return 'failed'
  const session = new BrowseSession(Date.now() + 120_000, shouldStop)
  const currentUsername = task.currentUsername.toLowerCase()
  let submitted = false
  try {
    session.check()
    await assertInstagramReady(page, session)
    await dismissPopups(page, session)
    if (!(await openOwnProfile(page, log, session))) return 'failed'
    const ownUrl = new URL(page.url())
    if (ownUrl.pathname.toLowerCase() !== `/${currentUsername}/`)
      throw new Error('Unexpected browser account')
    await page
      .getByRole('link', { name: 'Edit profile', exact: true })
      .waitFor({ state: 'visible', timeout: session.timeout(15_000) })
    const buffer = await fs.readFile(task.path)
    const photo = page.getByRole('button', { name: 'Change profile photo', exact: true })
    const before = await photo.locator('img').getAttribute('src')
    await clickAction(photo, session.timeout(5_000))
    const dialog = page.getByRole('dialog').filter({ hasText: 'Change Profile Photo' })
    await dialog
      .getByRole('button', { name: 'Upload Photo', exact: true })
      .waitFor({ state: 'visible', timeout: session.timeout(10_000) })
    const input = page.locator('main input[type="file"][accept*="image/jpeg"]').first()
    session.check()
    submitted = true
    await input.setInputFiles(
      {
        name: path.basename(task.path),
        mimeType: path.extname(task.path).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg',
        buffer,
      },
      { timeout: session.timeout(30_000) },
    )
    await dialog.waitFor({ state: 'hidden', timeout: session.timeout(30_000) })
    while (session.end - Date.now() > 0) {
      session.check()
      const after = await photo.locator('img').getAttribute('src')
      if (after && after !== before && !/^(blob|data):/.test(after)) {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: session.timeout(20_000) })
        await photo.waitFor({ state: 'visible', timeout: session.timeout(15_000) })
        const persisted = await photo.locator('img').getAttribute('src')
        if (
          persisted &&
          !/^(blob|data):/.test(persisted) &&
          new URL(persisted, page.url()).pathname !== new URL(before || '', page.url()).pathname
        )
          return 'applied'
        return 'uncertain'
      }
      await session.wait(300)
    }
    return 'uncertain'
  } catch (error) {
    log({ event: 'model.profile_edit_failed', kind: task.kind, result: submitted ? 'uncertain' : 'failed', error,
      outcome: shouldStop() ? 'cancelled' : 'error' })
    return submitted ? 'uncertain' : 'failed'
  }
}
