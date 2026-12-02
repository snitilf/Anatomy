import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { AppStoreContext } from '../app/store'
import { initialState, reducer, type AppState } from '../app/state'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { Canvas } from './Canvas'
import { CameraSlotContext, createCameraSlot } from './cameraContext'

const MAP = { top: 0, left: 0, width: 1000, height: 700 }

/** The rects jsdom cannot measure: the map is 1000 by 700, and a notice that shows floats over its top. */
function lay(noticeBottom: () => number, cardTop?: number) {
  const real = Element.prototype.getBoundingClientRect
  const rect = (r: { top: number; left: number; width: number; height: number }) =>
    ({ ...r, x: r.left, y: r.top, right: r.left + r.width, bottom: r.top + r.height, toJSON: () => r }) as DOMRect
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.parentElement?.hasAttribute('data-canvas-host') && !this.hasAttribute('data-notices')) return rect(MAP)
    if (this.parentElement?.hasAttribute('data-notices')) return rect({ top: 12, left: 300, width: 400, height: noticeBottom() - 12 })
    // A card whose top lies under the notice, when the test asks for one.
    if (cardTop !== undefined && this.classList.contains('react-flow__node') && !this.classList.contains('react-flow__node-group-area'))
      return rect({ top: cardTop, left: 320, width: 200, height: 80 })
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

  /** A map with a notice above it. `grow` makes the notice end at a new height and tells the map's observers. */
  function mount(make: (state: AppState) => AppState = (s) => s, { notice = 'revision', cardTop }: { notice?: string; cardTop?: number } = {}) {
    // The map watches its own box and the box of the notices. The stand-in lets the test say when one of them changed.
    const watchers = new Set<{ run: ResizeObserverCallback }>()
    globalThis.ResizeObserver = class {
      readonly run: ResizeObserverCallback
      constructor(run: ResizeObserverCallback) {
        this.run = run
      }
      observe() {
        watchers.add(this)
      }
      unobserve() {}
      disconnect() {
        watchers.delete(this)
      }
    }
    let bottom = 12
    const restore = lay(() => bottom, cardTop)
    const slot = createCameraSlot()
    const state = make(reducer(initialState, { type: 'boardOpened', board: refundBoard(), warnings: [] }))
    const { container } = render(
      <AppStoreContext.Provider value={{ store: createStore(() => state), dispatch: vi.fn() }}>
        <Shellless>
          <div data-canvas-host="">
            <div data-notices="">
              <section data-notice={notice}>
                <p>A new revision arrived.</p>
              </section>
            </div>
            <CameraSlotContext.Provider value={slot}>
              <Canvas />
            </CameraSlotContext.Provider>
          </div>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    return {
      viewport: () => container.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform,
      /** Whether the camera glides now: a step moved the view. */
      gliding: () => container.querySelector('.react-flow')!.getAttribute('data-camera') === 'gliding',
      /** The reader takes the camera, as a pan or a zoom does. */
      pan: (view: { x: number; y: number; zoom: number }) => act(() => void slot.get()!.move(view, 0)),
      /** The reader holds a card: the press, and the moves that pick it up. */
      hold: () => {
        const node = container.querySelector(`.react-flow__node[data-id="${refundBoard().components[0]!.id}"]`)!
        const mouse = (type: string, x: number, y: number) => {
          const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
          Object.defineProperty(event, 'view', { value: window })
          return event
        }
        act(() => void fireEvent(node, mouse('mousedown', 100, 100)))
        act(() => void fireEvent(window, mouse('mousemove', 110, 104)))
        act(() => void fireEvent(window, mouse('mousemove', 160, 140)))
      },
      grow: (to: number) => {
        bottom = to
        act(() => {
          for (const { run } of [...watchers]) run([], {} as ResizeObserver)
        })
      },
      restore,
    }
  }

  it('leaves the view where it is, while the board is still opening', () => {
    const map = mount()
    try {
      const before = map.viewport()
      expect(before).not.toBe('')
      // The notice grows to 60 high after the board is fitted.
      map.grow(72)
      expect(map.viewport()).toBe(before)
      // And it leaves again.
      map.grow(12)
      expect(map.viewport()).toBe(before)
    } finally {
      map.restore()
    }
  })

  it('leaves a fitted board where it is after the opening is over, as for a new revision', () => {
    const map = mount()
    try {
      const before = map.viewport()
      // The reader presses a key, which ends the opening.
      act(() => {
        window.dispatchEvent(new Event('keydown'))
      })
      map.grow(72)
      expect(map.viewport()).toBe(before)
    } finally {
      map.restore()
    }
  })

  it('frames the board once below the revision banner that comes over a card', () => {
    const map = mount((s) => s, { cardTop: 20 })
    try {
      act(() => {
        window.dispatchEvent(new Event('keydown'))
      })
      const before = map.viewport()
      map.grow(72)
      const framed = map.viewport()
      expect(framed).not.toBe(before)
      // The view stays where it is when the banner goes, and when it shrinks.
      map.grow(12)
      expect(map.viewport()).toBe(framed)
    } finally {
      map.restore()
    }
  })

  it('leaves the view where it is when a board file problem comes over a card', () => {
    const map = mount((s) => s, { notice: '', cardTop: 20 })
    try {
      act(() => {
        window.dispatchEvent(new Event('keydown'))
      })
      const before = map.viewport()
      map.grow(72)
      expect(map.viewport()).toBe(before)
    } finally {
      map.restore()
    }
  })

  it('moves a walkthrough step clear of a notice that covers its lit parts', async () => {
    const map = mount((state) => reducer(state, { type: 'walkthroughStarted', id: refundBoard().scenarios[0]!.id }))
    try {
      act(() => {
        window.dispatchEvent(new Event('keydown'))
      })
      const before = map.viewport()
      // A notice that reaches well down the map comes while the step shows.
      map.grow(420)
      await waitFor(() => expect(map.viewport()).not.toBe(before))
    } finally {
      map.restore()
    }
  })

  it('leaves a view the reader moved alone when a notice comes over a step', () => {
    const map = mount((state) => reducer(state, { type: 'walkthroughStarted', id: refundBoard().scenarios[0]!.id }))
    try {
      // The reader zooms in on a corner, so the lit parts are out of view before the notice comes.
      map.pan({ x: -1500, y: -1200, zoom: 1.6 })
      const moved = map.viewport()
      map.grow(420)
      expect(map.gliding()).toBe(false)
      expect(map.viewport()).toBe(moved)
    } finally {
      map.restore()
    }
  })

  it('leaves the view alone when a notice comes while a card is held', () => {
    const map = mount((state) => reducer(state, { type: 'walkthroughStarted', id: refundBoard().scenarios[0]!.id }))
    try {
      map.hold()
      const held = map.viewport()
      map.grow(200)
      expect(map.gliding()).toBe(false)
      expect(map.viewport()).toBe(held)
    } finally {
      map.restore()
    }
  })
})
