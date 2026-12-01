import { useLayoutEffect, useRef } from 'react'

/**
 * The whole text as the native title of an element, only while the element itself or a child marked `data-cut` is cut short, so a text shown
 * whole has no tooltip that repeats it (D233).
 * It follows the width of the panel and the arrival of the fonts, and it sets the attribute itself, so a change of width
 * never renders the component again.
 */
export function useCutTitle<T extends HTMLElement>(text: string) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => {
    const host = ref.current
    const parts = host ? [...(host.hasAttribute('data-cut') ? [host] : []), ...host.querySelectorAll<HTMLElement>('[data-cut]')] : []
    if (!host || parts.length === 0) return
    const update = () => {
      if (parts.some((el) => el.scrollWidth > el.clientWidth)) host.title = text
      else host.removeAttribute('title')
    }
    update()
    let live = true
    void document.fonts?.ready.then(() => {
      if (live) update()
    })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    observer?.observe(host)
    for (const el of parts) observer?.observe(el)
    return () => {
      live = false
      observer?.disconnect()
    }
  }, [text])
  return ref
}
