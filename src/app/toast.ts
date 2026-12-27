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
/** The IDs of the errors that stand: sent, and not yet closed or put right. */
const errors = new Set<string | number>()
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

function send(message: string, options: Options | undefined, show: (api: Sonner, id: string | number) => void): string | number {
  // The same words twice are one message. Each button, such as Undo, acts on its own thing, so those stay apart.
  const id = options?.id ?? (options?.action ? `toast-${++counter}` : message)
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

/**
 * The toaster of a message, named also when it is the page's own (undefined). Sent again with the same ID and no name, Sonner
 * keeps it in the toaster of the earlier one, such as that of a dialog.
 */
const toasterOf = (options: Options | undefined) => ({ toasterId: options?.toasterId }) as Options

/** A message never takes the place of an error that stands. */
export function toast(message: string, options?: Options): string | number {
  const sameId = options?.id ?? message
  if (errors.has(sameId)) return sameId
  // The button of an earlier message with this ID goes.
  return send(message, options, (sonner, id) => void sonner(message, { action: undefined, ...options, ...toasterOf(options), id }))
}

/** An error stays until the user closes it, so it has a button for that. */
toast.error = (message: string, options?: Options): string | number => {
  const close = () => void errors.delete(id)
  const action = { label: 'Dismiss', onClick: close }
  const id = send(message, options, (sonner, id) => void sonner.error(message, { action, onDismiss: close, ...options, ...toasterOf(options), id }))
  errors.add(id)
  return id
}

/** Closes the toast with this ID, or takes it back if it still waits. */
toast.dismiss = (id: string | number): void => {
  errors.delete(id)
  if (waiting.some((w) => w.id === id)) {
    waiting = waiting.filter((w) => w.id !== id)
    changed()
  }
  api?.dismiss(id)
}

/** Closes the error with this ID once it is no longer true. */
toast.clearError = (id: string | number): void => {
  if (errors.has(id)) toast.dismiss(id)
}
