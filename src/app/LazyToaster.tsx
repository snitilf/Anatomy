import { useEffect, useSyncExternalStore } from 'react'
import { whenIdle } from './idle'
import { onDemand } from './onDemand'
import { subscribeToasts, toastWaits } from './toast'

/** The toaster and Sonner under it, on their own script (`toast`). */
const toasterScript = onDemand<object>(() => import('./AppToaster').then((m) => m.AppToaster))

/**
 * Mounts the toaster once the page is idle, or at the first toast, whichever is first. After a load that failed, for example
 * because the local server stopped, every new toast tries again, and what waited shows with it.
 */
export function LazyToaster() {
  const ready = useSyncExternalStore(toasterScript.subscribe, toasterScript.loaded)
  useEffect(() => {
    const load = () => void toasterScript.load()
    const loadForToast = () => {
      if (toastWaits()) load()
    }
    loadForToast()
    whenIdle(load)
    return subscribeToasts(loadForToast)
  }, [])
  return ready ? <toasterScript.Component /> : null
}
