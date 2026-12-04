/** Puts a scrolling element at a height. Instant, and without a smooth scroll that the user's motion setting may forbid. */
export function setScrollTop(el: HTMLElement, top: number): void {
  el.scrollTop = top
}

/** How long a second click still counts as part of a double click, in milliseconds. */
export const DOUBLE_CLICK = 500
