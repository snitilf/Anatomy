import { useEffect, useState, useSyncExternalStore } from 'react'
import { whenIdle } from './idle'
import { onDemand, useOnDemand } from './onDemand'
import { subscribeToasts, toastWaits } from './toast'

/** The toaster and Sonner under it, on their own script (`toast`). */
const toasterScript = onDemand<object>(() => import('./AppToaster').then((m) => m.AppToaster))

/** Mounts the toaster once the page is idle, or at the first toast, whichever is first. It stays once it is wanted. */
export function LazyToaster() {
  const waits = useSyncExternalStore(subscribeToasts, toastWaits)
  const [wanted, setWanted] = useState(false)
  if (waits && !wanted) setWanted(true)
  useEffect(() => {
    let live = true
    whenIdle(() => live && setWanted(true))
    return () => {
      live = false
    }
  }, [])
  // A toast that cannot show because its script did not load stays unsaid: the notices of the page say what failed.
  const ready = useOnDemand(toasterScript, wanted, () => undefined)
  return ready ? <toasterScript.Component /> : null
}
