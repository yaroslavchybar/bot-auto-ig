import { automationsRuntimePage } from '../shared/convexClient.js'
import type { RuntimeWarmup, RuntimeProgress, RuntimeSnapshot } from '../shared/convexRealtime.js'

export async function loadFullRuntimeSnapshot(
  automationId: string,
  modelIds: string[],
  first: RuntimeSnapshot,
  fetchPage = automationsRuntimePage,
): Promise<NonNullable<RuntimeSnapshot>> {
  const base = first ?? { automation: {}, profiles: [] }
  const seen = new Map<string, Record<string, any>>()
  const warmups = new Map<string, RuntimeWarmup>()
  const progress = new Map<string, RuntimeProgress>()
  for (const profile of base.profiles ?? []) seen.set(String(profile.id), profile as Record<string, any>)
  for (const row of base.warmups ?? []) warmups.set(String(row.profileId), row)
  for (const row of base.progress ?? []) progress.set(String(row.profileId), row)
  for (const listId of modelIds.map(String)) {
    let cursor: string | null | undefined = null
    const cursors = new Set<string>()
    let emptyPages = 0
    for (;;) {
      const page = await fetchPage(automationId, listId, cursor ?? undefined)
      if (!page) throw new Error('Runtime page is unavailable')
      for (const profile of page.profiles ?? []) {
        const id = String(profile.id ?? '')
        if (id) seen.set(id, profile as Record<string, any>)
      }
      for (const row of page.warmups ?? []) {
        const id = String(row.profileId)
        if (id) warmups.set(id, row)
      }
      for (const row of page.progress ?? []) {
        const id = String(row.profileId)
        if (id) progress.set(id, row)
      }
      if (page.isDone) break
      emptyPages = page.profiles?.length ? 0 : emptyPages + 1
      if (emptyPages > 5) throw new Error('Runtime pagination stopped returning profiles')
      if (!page.nextCursor || cursors.has(page.nextCursor)) throw new Error('Runtime pagination cursor is missing or repeated')
      cursors.add(page.nextCursor)
      cursor = page.nextCursor
    }
  }
  return {
    automation: base.automation,
    profiles: [...seen.values()],
    warmups: [...warmups.values()],
    progress: [...progress.values()],
    truncated: false,
  }
}
