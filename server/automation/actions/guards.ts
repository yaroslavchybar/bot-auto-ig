export const PROFILE_URL = /instagram\.com\/[A-Za-z0-9._]+\/?$/
const NOT_A_USER = /^\/(explore|reels|direct|stories|accounts|about|legal|p|tv)\//

export function isUserHref(href: string | null): href is string {
  return !!href && /^\/[^/?#]+\/?$/.test(href) && !NOT_A_USER.test(href)
}

export function clickPointOnScreen(
  box: { x: number; y: number; width: number; height: number },
  vp: { width: number; height: number },
): boolean {
  const x = box.x + box.width * 0.5
  const y = box.y + Math.min(box.height * 0.5, 500)
  return x > 0 && x < vp.width && y > 0 && y < vp.height
}
