export type SessionDecision =
  | { kind: 'interest'; status: 'checking' | 'unavailable' }
  | { kind: 'interest'; status: 'complete'; confidence: number; related: boolean }

export function isSessionDecision(value: unknown): value is SessionDecision {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  if (item.kind !== 'interest') return false
  if (item.status === 'checking' || item.status === 'unavailable') return true
  if (item.status !== 'complete' || typeof item.confidence !== 'number' || !Number.isFinite(item.confidence)
    || item.confidence < 0 || item.confidence > 1) return false
  return typeof item.related === 'boolean'
}
