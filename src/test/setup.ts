import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach, beforeAll, vi } from 'vitest'
import { loadBoardCode } from '../app/boardCode'

// The code of an open board loads once for the whole file, after the file has set its mocks, so a test opens a board in one step.
// The tests of a start with no code loaded yet are in `boardCodeStart.test.tsx`, which loads its own copy of the module.
beforeAll(async () => {
  await loadBoardCode()
})

// findBy and waitFor give up after one second by default, which a busy machine can exceed without anything being wrong.
configure({ asyncUtilTimeout: 5000 })

// Windows of the page tell each other about their saves over a channel. Tests run in one process, so a channel would reach the
// pages of other tests, and a test that wants two windows hands each one its own log.
Reflect.deleteProperty(globalThis, 'BroadcastChannel')

// React Flow measures elements. jsdom has no layout, so it gets stand-ins.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub

class DOMMatrixStub {
  m22 = 1
}
// @ts-expect-error a partial stand-in is enough for React Flow's zoom math
globalThis.DOMMatrixReadOnly = DOMMatrixStub

Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 800 })

// jsdom has no scrollIntoView. cmdk keeps the active row in view with it.
Element.prototype.scrollIntoView = function scrollIntoView() {}

// jsdom has no matchMedia. Sonner reads the color scheme and the motion setting from it.
window.matchMedia = (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }) as MediaQueryList

afterEach(async () => {
  // Sonner takes a leaving toast away 200ms later, on a timer that an unmount does not clear. The window of a file goes
  // after its last test, and a timer that fires then fails the whole run, so such a test ends after it.
  const leaving = document.querySelector('[data-sonner-toast][data-removed="true"]') !== null
  cleanup()
  // A test that fails or times out on a fake clock must not leave it to the next one.
  vi.useRealTimers()
  // The sidebar's width and collapse are kept per browser. Each test starts from the default.
  localStorage.removeItem('anatomy:sidebar')
  if (leaving) await new Promise((done) => setTimeout(done, 250))
})
