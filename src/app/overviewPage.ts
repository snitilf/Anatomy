import { useEffect, useSyncExternalStore, type ComponentType } from 'react'

/**
 * The Overview page loads on its own script, since the map does not need it.
 * It is not a `lazy` component: a component that suspends on its first render shows an empty panel until its script
 * arrives, and React holds that empty panel for a while even when the script is already there.
 * Instead the script loads here, and the shell keeps the map in front until the page can render at once.
 */

export interface OverviewPageState {
  /** The page, once its script has loaded. */
  page?: ComponentType
  /** The last load failed, for example because the local server stopped. The next request tries again. */
  failed: boolean
}

/** On its own, for the reason in `boardCode`. */
const importPage = () => import('../overview/OverviewPage')

let state: OverviewPageState = { failed: false }
let loading: Promise<void> | undefined
const listeners = new Set<() => void>()

function set(next: OverviewPageState) {
  state = next
  for (const listener of listeners) listener()
}

/** Loads the page's script, once. It never rejects: a failure is in the state, and a later call tries again. */
export function loadOverviewPage(): Promise<void> {
  loading ??= importPage().then(
    (m) => set({ page: m.OverviewPage, failed: false }),
    () => {
      loading = undefined
      set({ failed: true })
    },
  )
  return loading
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The page's script state, loading the script as soon as the page is wanted. */
export function useOverviewPage(wanted: boolean): OverviewPageState {
  const current = useSyncExternalStore(subscribe, () => state)
  useEffect(() => {
    if (wanted && !state.page) void loadOverviewPage()
  }, [wanted])
  return current
}
