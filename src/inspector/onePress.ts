import { useEffect, type RefObject } from 'react'

const controlAt = (event: MouseEvent) => (event.target instanceof Element ? (event.target.closest('button') ?? event.target) : undefined)

/**
 * One press does one thing. A press may take away what it was on: an answer that is settled leaves its list, and the next one
 * comes up under a pointer that has not moved. The rest of a double click then does nothing, and the thing that came up does
 * not light until the pointer moves. No time is measured here: the browser counts the presses of a double click (`detail`), so
 * a press after the pointer moved, and every key, counts at once.
 */
export function useOnePress(area: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = area.current
    if (!el) return
    let first: Element | undefined
    const isRest = (event: MouseEvent) => event.detail > 1 && first !== undefined && !first.isConnected
    /** The press would take the focus from the thing the focus was handed to, or select a word. */
    const down = (event: MouseEvent) => {
      if (isRest(event)) event.preventDefault()
    }
    const click = (event: MouseEvent) => {
      if (isRest(event)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const pressed = (first = controlAt(event))
      requestAnimationFrame(() => {
        if (pressed && !pressed.isConnected) document.documentElement.setAttribute('data-still', '')
      })
    }
    el.addEventListener('mousedown', down, true)
    el.addEventListener('click', click, true)
    return () => {
      el.removeEventListener('mousedown', down, true)
      el.removeEventListener('click', click, true)
    }
  }, [area])
}
