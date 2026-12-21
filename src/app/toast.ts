import type { ExternalToast, toast as sonnerToast } from 'sonner'

/**
 * The one place the app calls `toast` from. Sonner and its Toaster load on their own script (`LazyToaster`), and Sonner's own store
 * drops a toast that is sent before a Toaster has mounted. So a toast sent early waits here and shows once the Toaster has mounted.
 * Only types of Sonner are imported here, so the first script holds none of its code.
 */

type Sonner = typeof sonnerToast
type Options = ExternalToast

interface Waiting {
  id: string | number
  toasterId: string | undefined
  send: (api: Sonner, id: string | number) => void
}

/** The Sonner of the Toaster that mounted last, and the toasters that are mounted, by their ID. The page's own has no ID. */
let api: Sonner | undefined
const mounted = new Set<string | undefined>()
let waiting: Waiting[] = []
let counter = 0
const listeners = new Set<() => void>()

/** Whether a toast waits for a Toaster, which is what asks for its script to load. */
export const toastWaits = (): boolean => waiting.length > 0
export function subscribeToasts(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const changed = () => {
  for (const listener of listeners) listener()
}

function send(options: Options | undefined, show: (api: Sonner, id: string | number) => void): string | number {
  const id = options?.id ?? `toast-${++counter}`
  if (api && mounted.has(options?.toasterId)) show(api, id)
  else {
    // A toast that is sent again with the same ID takes the place of the one that waits, as it does in Sonner.
    waiting = [...waiting.filter((w) => w.id !== id), { id, toasterId: options?.toasterId, send: show }]
    changed()
  }
  return id
}

/** A Toaster has mounted, so its toasts show, and the ones that waited for it show now. It returns what the Toaster does when it unmounts. */
export function toasterMounted(sonner: Sonner, toasterId: string | undefined): () => void {
  api = sonner
  mounted.add(toasterId)
  const ready = waiting.filter((w) => w.toasterId === toasterId)
  waiting = waiting.filter((w) => w.toasterId !== toasterId)
  for (const w of ready) w.send(sonner, w.id)
  changed()
  return () => {
    mounted.delete(toasterId)
  }
}

export function toast(message: string, options?: Options): string | number {
  return send(options, (sonner, id) => void sonner(message, { ...options, id }))
}

toast.error = (message: string, options?: Options): string | number => send(options, (sonner, id) => void sonner.error(message, { ...options, id }))

/** Closes the toast with this ID, or takes it back if it still waits. */
toast.dismiss = (id: string | number): void => {
  if (waiting.some((w) => w.id === id)) {
    waiting = waiting.filter((w) => w.id !== id)
    changed()
  }
  api?.dismiss(id)
}
