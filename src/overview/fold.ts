/**
 * Find in page reaches what is folded (see Fold in app/Fold.tsx): a kept fold stays in the page with `hidden="until-found"`,
 * and a closing one is `inert`. Neither can take a key, so the walk of the rows leaves them out.
 */
const FOLDED = '[hidden="until-found"], [inert]'

/** Whether an element is on the page and not folded away, so that a key can land on it. */
export const isLive = (el: Element): boolean => el.closest(FOLDED) === null

/** The elements of a selector that are not folded away. */
export const liveAll = (root: ParentNode, selector: string): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(selector)].filter(isLive)

/** The first element of a selector that is not folded away. */
export const liveFirst = (root: ParentNode, selector: string): HTMLElement | undefined => liveAll(root, selector)[0]
