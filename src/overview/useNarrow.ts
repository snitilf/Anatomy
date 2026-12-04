import { useSyncExternalStore } from 'react'

/** Under this the left list becomes a row of sections above the page. From here up the list stays at the left. */
const QUERY = '(width < 900px)'

export const isNarrow = (): boolean => typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches

export function useNarrow(): boolean {
  return useSyncExternalStore(
    (listener) => {
      if (typeof window.matchMedia !== 'function') return () => {}
      const media = window.matchMedia(QUERY)
      media.addEventListener('change', listener)
      return () => media.removeEventListener('change', listener)
    },
    isNarrow,
    () => false,
  )
}
