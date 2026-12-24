import { Tooltip } from '@base-ui/react/tooltip'
import { useEffect, useState } from 'react'
import { focusWasMoved } from './inputMode'
import styles from './Tip.module.css'

/** The first one waits as every tooltip does, and one that follows it this soon comes at once. */
const WAIT = 450
const WARM = 400

/** Cut at the end, or by a whole line at least: the tails of letters may reach a few pixels past the box of a line. */
const isCut = (el: Element) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight + 8

const isShort = (host: HTMLElement) => [host, ...host.querySelectorAll('[data-cut]')].some((el) => el.matches('[data-cut]') && isCut(el))

/** What the eye cannot see of this element: what a sign on it means (`data-tip`), and its whole text if that is cut now. */
const wordsOf = (host: HTMLElement) => [host.dataset['tip'], isShort(host) && host.dataset['full']].filter(Boolean).join(': ')

/** The element with a whole text (`useCutTitle`) that holds this one, if it has something to say. */
function cutAt(target: EventTarget | null): HTMLElement | undefined {
  const host = target instanceof Element ? target.closest<HTMLElement>('[data-full]') : null
  if (host && wordsOf(host)) return host
}

/**
 * The whole text of a name that is cut, in the look and the time of every other tooltip. There is one for the page, and it
 * measures only what the pointer or the focus is on, so a list of names costs nothing.
 */
export default function CutTip() {
  const [host, setHost] = useState<HTMLElement>()
  useEffect(() => {
    let over: EventTarget | null | undefined
    let shows = false
    let closed = -WARM
    let timer = 0
    const show = (el: HTMLElement | undefined) => {
      clearTimeout(timer)
      if (shows && !el) closed = performance.now()
      shows = !!el
      setHost(el)
    }
    const onMove = ({ target, pointerType, buttons }: PointerEvent) => {
      if (target === over || pointerType === 'touch' || buttons) return
      const from = over instanceof Element && over.closest('[data-full]')
      over = target
      const el = cutAt(target)
      if (el && el === from) return
      const warm = shows || performance.now() - closed < WARM
      show(el && warm ? el : undefined)
      if (el && !warm) timer = window.setTimeout(() => show(el), WAIT)
    }
    const onFocus = ({ target }: FocusEvent) => focusWasMoved() && show(cutAt(target))
    // A press, a key and a scroll end it, and it stays away until the pointer goes to another name.
    const end = () => show(undefined)
    const ends = ['pointerdown', 'keydown', 'scroll', 'wheel', 'focusout'] as const
    const passive = { capture: true, passive: true }
    window.addEventListener('pointermove', onMove, passive)
    window.addEventListener('focusin', onFocus, true)
    for (const name of ends) window.addEventListener(name, end, passive)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('focusin', onFocus, true)
      for (const name of ends) window.removeEventListener(name, end, true)
    }
  }, [])
  return (
    <Tooltip.Root open={!!host}>
      <Tooltip.Portal>
        <Tooltip.Positioner className={styles.positioner} anchor={host} side="top" align="start" sideOffset={4} collisionPadding={8}>
          <Tooltip.Popup className={styles.tip} role="tooltip">
            {host && wordsOf(host)}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
