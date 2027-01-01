import type { Page } from 'playwright-core'
import type { GridTile } from './post-grid.js'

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