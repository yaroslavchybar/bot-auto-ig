import { useCallback, useSyncExternalStore } from 'react'

function subscribeToHeaderSlots(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['id'],
  })
  return () => observer.disconnect()
}

export function useHeaderSlot(id: string): HTMLElement | null {
  return useSyncExternalStore(
    subscribeToHeaderSlots,
    () => document.getElementById(id),
    () => null,
  )
}

export function useHeaderToolbarSlot(id: string, minimumWidth: number): HTMLElement | null {
  const slot = useHeaderSlot(id)
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!slot) return () => {}
      const observer = new ResizeObserver(onChange)
      observer.observe(slot)
      return () => observer.disconnect()
    },
    [slot],
  )
  const fits = useSyncExternalStore(
    subscribe,
    () => Boolean(slot && slot.clientWidth >= minimumWidth),
    () => false,
  )
  return fits ? slot : null
}
