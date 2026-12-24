import { act, fireEvent, screen } from '@testing-library/react'
import { afterAll, beforeAll, vi } from 'vitest'

/** jsdom has no layout. In the file that calls this, a text longer than twenty letters is wider than what shows it. */
export function cutLongNames() {
  const scrollWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth')
  const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get: function (this: HTMLElement) {
        return (this.textContent ?? '').length > 20 ? 400 : 100
      },
    })
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 200 })
  })
  afterAll(() => {
    if (scrollWidth) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', scrollWidth)
    if (clientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidth)
  })
}

/** The words of the tooltip after the pointer has rested on an element, or nothing when none opens. */
export function tipOf(el: Element): string | undefined {
  // Away first, for as long as a tooltip keeps the next one from waiting.
  fireEvent.pointerMove(document.body)
  act(() => void vi.advanceTimersByTime(1000))
  fireEvent.pointerMove(el)
  act(() => void vi.advanceTimersByTime(1000))
  return screen.queryByRole('tooltip')?.textContent ?? undefined
}
