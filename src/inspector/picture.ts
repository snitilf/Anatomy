/** What makes an element findable, focusable or lit. A picture has none of it. */
const LIVE = ['id', 'tabindex', 'data-testid', 'data-flash', 'data-review-item']

/**
 * A copy of an element for show only, taken while the element goes away. It keeps the attributes that draw it, such as the
 * state of an open fold, so it looks as the element did.
 */
export function picture(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement
  for (const node of [copy, ...copy.querySelectorAll('*')]) for (const name of LIVE) node.removeAttribute(name)
  return copy
}
