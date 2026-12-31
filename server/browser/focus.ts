import type { Page } from 'playwright-core'
import { BROWSER_WINDOW_WIDTH, BROWSER_WINDOW_HEIGHT } from './config.js'

export async function focusPageContent(page: Page): Promise<void> {
  try {
    await page.bringToFront()
  } catch {}
  try {
    await page.keyboard.press('Escape')
  } catch {}
  try {
    const viewport = page.viewportSize() ?? {
      width: BROWSER_WINDOW_WIDTH,
      height: BROWSER_WINDOW_HEIGHT,
    }
    await page.mouse.move(viewport.width / 2, viewport.height / 2)
  } catch {}
  try {
    await page.evaluate(() => window.focus())
  } catch {}
}
