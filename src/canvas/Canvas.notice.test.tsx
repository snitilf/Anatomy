import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { AppStoreContext } from '../app/store'
import { initialState, reducer } from '../app/state'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { Canvas } from './Canvas'

const MAP = { top: 0, left: 0, width: 1000, height: 700 }

/** The rects jsdom cannot measure: the map is 1000 by 700, and a notice that shows floats over its top. */
function lay(noticeBottom: () => number) {
  const real = Element.prototype.getBoundingClientRect
  const rect = (r: { top: number; left: number; width: number; height: number }) =>
    ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r }) as DOMRect
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.parentElement?.hasAttribute('data-canvas-host') && !this.hasAttribute('data-notices')) return rect(MAP)
    if (this.parentElement?.hasAttribute('data-notices')) return rect({ top: 12, left: 300, width: 400, height: noticeBottom() - 12 })
    return real.call(this)
  }
  return () => {
    Element.prototype.getBoundingClientRect = real
  }
}

describe('a notice that comes after the first fit', () => {
  const realObserver = globalThis.ResizeObserver
  afterEach(() => {
    globalThis.ResizeObserver = realObserver
  })

  it('frames the board again below the notice', () => {
    // The map watches its own box and the box of the notices. The stand-in lets the test say when one of them changed.
    const watchers = new Set<ResizeObserverCallback>()
    globalThis.ResizeObserver = class {
      private readonly run: ResizeObserverCallback
      constructor(run: ResizeObserverCallback) {
        this.run = run
      }
      observe() {
        watchers.add(this.run)
      }
      unobserve() {}
      disconnect() {
        watchers.delete(this.run)
      }
    }
    let bottom = 12
    const restore = lay(() => bottom)
    try {
      const state = reducer(initialState, { type: 'boardOpened', board: refundBoard(), warnings: [] })
      const { container } = render(
        <AppStoreContext.Provider value={{ store: createStore(() => state), dispatch: vi.fn() }}>
          <Shellless>
            <div data-canvas-host="">
              <div data-notices="">
                <p>A new revision arrived.</p>
              </div>
              <Canvas />
            </div>
          </Shellless>
        </AppStoreContext.Provider>,
      )
      const viewport = () => container.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform
      const before = viewport()
      expect(before).not.toBe('')
      // The notice grows to 60 high after the board is fitted.
      bottom = 72
      act(() => {
        for (const run of [...watchers]) run([], {} as ResizeObserver)
      })
      const after = viewport()
      expect(after).not.toBe(before)
      const y = (transform: string) => Number(/translate\([^,]+,\s*(-?[\d.]+)px\)/.exec(transform)?.[1])
      expect(y(after)).toBeGreaterThan(y(before))
    } finally {
      restore()
    }
  })
})
