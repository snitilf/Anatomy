import { clsx } from 'clsx'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { toast as sonnerToast, Toaster, useSonner, type ToastT } from 'sonner'
import { WarningCircle } from '../icons/icons'
import styles from './AppToaster.module.css'
import buttons from './buttons.module.css'
import { lastInputWasKeyboard, ringsShow } from './inputMode'
import { toasterMounted } from './toast'

/** How long a message stays, in ms, and longer when it offers Undo. An error stays until it is closed. */
const TIME = 2500
const UNDO_TIME = 6000
const TICK = 100

const timeOf = ({ action }: ToastT) => (typeof action === 'object' && action !== null && 'label' in action && action.label === 'Undo' ? UNDO_TIME : TIME)

/**
 * Closes each message of this toaster when its time is up. The time stands still while the pointer or the focus is on a
 * message, and in a hidden tab. The app keeps the time, since Sonner's own clock runs on under the focus of Tab.
 */
function useClock(box: RefObject<HTMLElement | null>, toasterId: string | undefined) {
  const { toasts } = useSonner()
  // What each message has left. One that is sent again is a new object, so it starts over.
  const [left] = useState(() => new WeakMap<ToastT, number>())
  useEffect(() => {
    const timed = toasts.filter((t) => t.toasterId === toasterId && t.type !== 'error')
    if (timed.length === 0) return
    // The time that has passed counts, not the number of ticks, which come late on a busy machine.
    let last = performance.now()
    const timer = window.setInterval(() => {
      const passed = performance.now() - last
      last += passed
      if (document.hidden || box.current?.querySelector('ol:hover, ol:focus-within')) return
      for (const t of timed) {
        const had = left.get(t) ?? timeOf(t)
        if (had <= 0) continue
        left.set(t, had - passed)
        if (had > passed) continue
        t.onAutoClose?.(t)
        sonnerToast.dismiss(t.id)
      }
    }, TICK)
    return () => window.clearInterval(timer)
  }, [toasts, toasterId, box, left])
}

/**
 * A message that is closed while the keyboard's focus is on it gives the focus to one that stays, and after the last one
 * back to where it was before. Else it would drop to the page.
 */
function useFocusKept(box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const host = box.current
    if (!host) return
    // The last places outside the messages that had the focus, the newest first. More than one is kept, since the newest
    // may be gone by then, such as a button of the note field, which closes when the focus leaves it.
    let before: HTMLElement[] = []
    const note = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && !host.contains(target)) before = [target, ...before.filter((el) => el !== target && el.isConnected)].slice(0, 4)
    }
    // Sonner marks a message that leaves a moment before it takes it off the page, with the focus still on it.
    const watch = new MutationObserver(() => {
      const leaving = document.activeElement?.closest('[data-sonner-toast][data-removed="true"]')
      if (!leaving || !host.contains(leaving) || !lastInputWasKeyboard()) return
      const next = host.querySelector<HTMLElement>('[data-sonner-toast]:not([data-removed="true"])') ?? before.find((el) => el.isConnected)
      next?.focus({ preventScroll: true, focusVisible: ringsShow() })
    })
    watch.observe(host, { subtree: true, attributeFilter: ['data-removed'] })
    document.addEventListener('focusin', note)
    return () => {
      watch.disconnect()
      document.removeEventListener('focusin', note)
    }
  }, [box])
}

/**
 * Short confirmations, and errors of something the user asked for. The save status and what is wrong with a file stay on the
 * page. A message looks like the banner at the top of the map. The toaster of the page stands at the bottom right
 * (`AppToaster.module.css`), and the one inside a dialog stays in the middle. Sonner skips its motion when the system asks for less.
 */
export function AppToaster({ id }: { id?: string }) {
  const box = useRef<HTMLDivElement>(null)
  useClock(box, id)
  useFocusKept(box)
  // The toasts that waited for this toaster show now (`toast`), once the clock listens.
  useEffect(() => toasterMounted(sonnerToast, id), [id])
  return (
    <div ref={box} className={styles.host}>
      <Toaster
        {...(id ? { id } : {})}
        position={id ? 'bottom-center' : 'bottom-right'}
        {...(id ? { offset: { bottom: '72px' }, mobileOffset: { bottom: '72px' } } : { className: clsx(styles.page) })}
        theme="dark"
        // The clock above closes them.
        duration={Infinity}
        // Errors stay, so more than one can stand. Each is whole, above the newer ones.
        expand
        visibleToasts={9}
        gap={8}
        icons={{ error: <WarningCircle size={14} /> }}
        style={{ fontFamily: 'inherit' }}
        toastOptions={{
          unstyled: true,
          classNames: { toast: clsx(styles.message), icon: clsx(styles.icon), content: clsx(styles.words), actionButton: clsx(buttons.button, buttons.quiet) },
        }}
      />
    </div>
  )
}
