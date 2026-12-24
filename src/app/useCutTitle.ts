import { useLayoutEffect, useRef } from 'react'

/**
 * Gives an element its whole text for the one tooltip of names that are cut (`CutTip`), which shows it only while the element
 * itself or a child marked `data-cut` is cut short, so a text shown whole has no tooltip that repeats it (D233).
 */
export function useCutTitle<T extends HTMLElement>(text: string) {
  const ref = useRef<T>(null)
  useLayoutEffect(() => ref.current?.setAttribute('data-full', text), [text])
  return ref
}
