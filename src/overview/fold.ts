import { useLayoutEffect, type RefObject } from 'react'

/**
 * Find in page reaches what is folded. A folded block (the connections behind "Show all", a closed group, a list of Scope) stays in
 * the page with `hidden="until-found"`. The browser finds its text, fires `beforematch` on it, and the page opens the fold the
 * element names in `data-fold`: `group:<key>` for a block of rows, `more:<key>` for a "Show all" or a list of Scope.
 * A browser that does not know `until-found` treats the element as plainly hidden, which is how a fold looked before.
 */
export const FOLDED = '[hidden="until-found"]'

/** Whether an element is on the page and not folded away, so that a key can land on it. */
export const isLive = (el: Element): boolean => el.closest(FOLDED) === null

/** The elements of a selector that are not folded away. */
export const liveAll = (root: ParentNode, selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)].filter(isLive)

/** The first element of a selector that is not folded away. */
export const liveFirst = (root: ParentNode, selector: string): HTMLElement | undefined => liveAll(root, selector)[0]

/**
 * Folds the element until found, or opens it. React writes `hidden` as an empty attribute and cannot write `until-found`, so the
 * page sets the value itself, before the first paint.
 */
export function useFolded(ref: RefObject<HTMLElement | null>, folded: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (folded) el.setAttribute('hidden', 'until-found')
    else el.removeAttribute('hidden')
  }, [ref, folded])
}

/** The fold that a `beforematch` event came from, as `[kind, key]`. */
export function foldOf(event: Event): ['group' | 'more', string] | undefined {
  const target = event.target
  if (!(target instanceof Element)) return undefined
  const fold = target.closest<HTMLElement>('[data-fold]')?.dataset['fold']
  const at = fold?.indexOf(':') ?? -1
  if (!fold || at < 0) return undefined
  const kind = fold.slice(0, at)
  return kind === 'group' || kind === 'more' ? [kind, fold.slice(at + 1)] : undefined
}
