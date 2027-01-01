import type { Page } from 'playwright-core'

export const profileControls = (page: Page) => page.locator('main header');
const profileButtons = '//main//header//*[not(ancestor::ul or ancestor::*[@role="list"])]';
function button(page: Page, scope: string, labels: readonly string[]) {
  const text = 'translate(normalize-space(.), "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")';
  return page.locator(`xpath=${scope}[self::button or @role="button"][.//text()[not(ancestor::*[local-name()="svg"])][${labels.map(label => `${text}="${label}"`).join(' or ')}]]`);
}
export const followButton = (page: Page) => button(page, profileButtons, ['follow', 'follow back']);
export const followingButton = (page: Page) => button(page, profileButtons, ['following', 'requested', 'following down chevron icon', 'requested down chevron icon']);