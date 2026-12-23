import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { AppStoreContext } from '../app/store'
import { initialState, reducer } from '../app/state'
import { refundBoard } from '../layer/testBoards'
import { Canvas } from './Canvas'
import { Shellless } from '../test/Shellless'

function setup() {
  const state = reducer(initialState, { type: 'boardOpened', board: refundBoard(), warnings: [] })
  const view = render(
    <AppStoreContext.Provider value={{ store: createStore(() => state), dispatch: () => {} }}>
      <Shellless>
        <div style={{ width: 800, height: 600 }}>
          <Canvas />
        </div>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  const map = () => view.container.querySelector('.react-flow') as HTMLElement
  const viewport = () => {
    const style = (view.container.querySelector('.react-flow__viewport') as HTMLElement).style.transform
    const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\) scale\(([\d.]+)\)/.exec(style)!
    return { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) }
  }
  // Chrome, Edge, and Safari also send `wheelDeltaY`: a multiple of 120 for a mouse notch, three times the delta for a trackpad.
  const wheel = ({ wheelDeltaY, ...init }: WheelEventInit & { wheelDeltaY?: number }) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 400, clientY: 300, ...init })
    const sent = wheelDeltaY ?? (init.deltaMode ? undefined : -3 * (init.deltaY ?? 0))
    if (sent !== undefined) Object.defineProperty(event, 'wheelDeltaY', { value: sent })
    act(() => {
      map().dispatchEvent(event)
    })
    return event
  }
  const later = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms)
    })
  }
  return { wheel, viewport, later }
}

/** A mouse wheel notch toward the user (`1`, out) or away (`-1`, in), as Chrome sends it on Windows. */
const notch = (way: 1 | -1) => ({ deltaY: 100 * way, wheelDeltaY: -120 * way })

/** What a quick flick of two fingers sends on a Mac: it speeds up, and the momentum after the fingers lift dies away. */
const FLICK = [4, 12, 30, 62, 96, 120, 130, 118, 104, 91, 80, 70, 61, 53, 46, 40, 35, 30, 26, 22, 19, 16, 14, 12, 10, 8, 7, 6, 5, 4, 3, 2, 2, 1, 1, 1]

describe('the wheel on the map', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('zooms on a two-finger swipe, at once: up is in, down is out', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY: -12.5 })
    const zoomed = viewport()
    expect(zoomed.zoom / before.zoom).toBeCloseTo(2 ** (12.5 * 0.002), 5)
    wheel({ deltaY: 12.5 })
    expect(viewport().zoom).toBeCloseTo(before.zoom, 5)
  })

  it('does nothing on a sideways swipe, and keeps the browser from turning the page back', () => {
    const { wheel, viewport } = setup()
    wheel({ deltaY: -40 })
    const before = viewport()
    const event = wheel({ deltaX: 60, deltaY: 0 })
    expect(event.defaultPrevented).toBe(true)
    expect(viewport()).toEqual(before)
  })

  it('takes only the vertical part of a diagonal swipe', () => {
    const { wheel, viewport } = setup()
    wheel({ deltaY: -20 })
    const straight = viewport()
    const second = setup()
    second.wheel({ deltaX: 35, deltaY: -20 })
    expect(second.viewport().zoom).toBeCloseTo(straight.zoom, 6)
  })

  it('eases a mouse notch over 120 ms, and further notches add to where it is going', () => {
    const { wheel, viewport, later } = setup()
    const before = viewport().zoom
    wheel(notch(-1))
    expect(viewport().zoom).toBeCloseTo(before, 6)
    later(48)
    const onTheWay = viewport().zoom
    expect(onTheWay).toBeGreaterThan(before)
    expect(onTheWay).toBeLessThan(before * 2 ** 0.2)
    wheel(notch(-1))
    later(200)
    expect(viewport().zoom).toBeCloseTo(before * 2 ** 0.4, 4)
  })

  it.each([
    ['a Mac mouse, whose delta is 4 pixels', { deltaY: -4.000244140625, wheelDeltaY: 120 }],
    ['a mouse at 150 per cent page zoom', { deltaY: -66.6667, wheelDeltaY: 120 }],
    ['a mouse that counts in lines', { deltaY: -3, deltaMode: 1 }],
  ])('takes a notch of %s as one notch', (_, event) => {
    const { wheel, viewport, later } = setup()
    const before = viewport().zoom
    wheel(event)
    later(200)
    expect(viewport().zoom / before).toBeCloseTo(2 ** 0.2, 2)
  })

  it('applies a notch at once when motion is reduced', () => {
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ matches: query.includes('reduce') }) as MediaQueryList)
    const { wheel, viewport } = setup()
    const before = viewport().zoom
    wheel(notch(-1))
    expect(viewport().zoom / before).toBeCloseTo(2 ** 0.2, 4)
    vi.restoreAllMocks()
  })

  it('does not run away on the momentum after a quick swipe', () => {
    const { wheel, viewport } = setup()
    let last = viewport().zoom
    const before = last
    for (const delta of FLICK) {
      wheel({ deltaY: -delta })
      expect(viewport().zoom / last).toBeLessThanOrEqual(1.06)
      last = viewport().zoom
    }
    // The flick is 1,300 pixels long, which unchecked would be a sixfold zoom.
    expect(last / before).toBeGreaterThan(1.8)
    expect(last / before).toBeLessThan(3)
  })

  it('rests quietly at both limits, and answers the first swipe back', () => {
    const { wheel, viewport } = setup()
    const fit = viewport()
    for (let i = 0; i < 5; i++) wheel({ deltaY: 30 })
    expect(viewport()).toEqual(fit)
    for (let i = 0; i < 100; i++) wheel({ deltaY: -30 })
    const most = viewport()
    expect(most.zoom).toBeCloseTo(2, 6)
    wheel({ deltaY: -30 })
    expect(viewport()).toEqual(most)
    wheel({ deltaY: 30 })
    expect(viewport().zoom).toBeLessThan(2)
  })

  it('keeps the feel of a pinch and of Cmd and wheel', () => {
    const { wheel, viewport } = setup()
    const before = viewport().zoom
    wheel({ deltaY: -6.5, ctrlKey: true })
    // Not a Mac here: a pinch or Ctrl and wheel is not amplified. Cmd and wheel is.
    expect(viewport().zoom / before).toBeCloseTo(2 ** (6.5 * 0.002), 5)
    wheel({ deltaY: -6.5, metaKey: true })
    expect(viewport().zoom / before).toBeCloseTo(2 ** (6.5 * 0.022), 5)
  })
})
