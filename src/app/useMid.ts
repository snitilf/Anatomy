import { useSyncExternalStore } from 'react'

/** Below the wide layout the sidebar is a drawer over the map, at every width down to a small window. */
export const MID = '(width < 1100px)'

function subscribeMid(listener: () => void) {
  if (typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(MID)
  query.addEventListener?.('change', listener)
  return () => query.removeEventListener?.('change', listener)
}

/** True below the wide layout, where the sidebar is a drawer over the right of the map. */
export function useMid(): boolean {
  return useSyncExternalStore(subscribeMid, onMid, () => false)
}

/** The same answer outside a component. */
export function onMid(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(MID).matches
}
