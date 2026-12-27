import { useSonner } from 'sonner'

/** Whether a message of the page shows. One of a dialog, which has a toaster of its own, is not one. */
export const useToasting = (): boolean => useSonner().toasts.some((t) => t.toasterId === undefined)
