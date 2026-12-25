import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { AppStoreContext } from '../app/store'
import { initialState, reducer } from '../app/state'
import { refundBoard } from '../test/testBoards'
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

  it('eases a mouse notch, and further notches add to where it is going', () => {
    const { wheel, viewport, later } = setup()
    const before = viewport().zoom
    wheel(notch(-1))
    expect(viewport().zoom).toBeCloseTo(before, 6)
    later(48)
    const onTheWay = viewport().zoom
    expect(onTheWay).toBeGreaterThan(before)
    expect(onTheWay).toBeLessThan(before * 2 ** 0.2)
    wheel(notch(-1))
    later(300)
    expect(viewport().zoom).toBeCloseTo(before * 2 ** 0.4, 4)
  })

  it('makes one movement of a fast roll, which never slows down between two notches, around a point that stays still', () => {
    const { wheel, viewport, later } = setup()
    const start = viewport()
    const speeds: number[] = []
    let last = start.zoom
    for (let frame = 0; frame < 24; frame++) {
      if (frame % 3 === 0 && frame < 12) wheel(notch(-1))
      later(16)
      const now = viewport()
      speeds.push(Math.log2(now.zoom / last))
      last = now.zoom
      for (const [at, was, pointer] of [
        [now.x, start.x, 400],
        [now.y, start.y, 300],
      ] as const)
        expect(at + ((pointer - was) / start.zoom) * now.zoom).toBeCloseTo(pointer, 0)
    }
    const rolling = speeds.slice(3, 12)
    expect(Math.min(...rolling) / Math.max(...rolling)).toBeGreaterThan(0.6)
    // Once the wheel rests, the movement only dies away, down to steps too small to see.
    const after = speeds.slice(12).filter((speed) => speed > 1e-3)
    expect(after).toEqual(after.toSorted((a, b) => b - a))
  })

  it.each([
    ['the notches of a mouse', notch(1)],
    ['a swipe', { deltaY: 40 }],
  ])('ends on the whole board without a jump when %s zooms out away from where it zoomed in', (_, out) => {
    const { wheel, viewport, later } = setup()
    const fit = viewport()
    for (let i = 0; i < 6; i++) wheel(notch(-1))
    later(400)
    let last = viewport()
    const steps: number[] = []
    for (let frame = 0; frame < 60; frame++) {
      if (frame < 24) wheel({ ...out, clientX: 60, clientY: 60 })
      later(16)
      const now = viewport()
      steps.push(Math.hypot(now.x - last.x, now.y - last.y))
      last = now
    }
    expect(last.x).toBeCloseTo(fit.x, 3)
    expect(last.y).toBeCloseTo(fit.y, 3)
    expect(last.zoom).toBeCloseTo(fit.zoom, 6)
    const moving = steps.filter((s) => s > 0)
    // At a swipe's own pace: one of its steps moves the board as far.
    expect(moving.at(-1)).toBeLessThanOrEqual(8)
  })

  it('moves the map sideways with Shift, for a wheel that sends it down and for a Mac that sends it across', () => {
    const { wheel, viewport, later } = setup()
    const start = viewport()
    wheel({ ...notch(1), shiftKey: true })
    later(300)
    const first = viewport()
    expect(first).toEqual({ ...start, x: start.x - 100 })
    // A swipe is taken at once, as far as the fingers go.
    wheel({ deltaX: 20, deltaY: 0, shiftKey: true })
    expect(viewport().x).toBeCloseTo(first.x - 20, 3)
    wheel({ deltaX: -20, deltaY: 0, shiftKey: true })
    expect(viewport()).toEqual(first)
    // With Ctrl or Cmd it still zooms.
    wheel({ deltaY: -6.5, metaKey: true, shiftKey: true })
    expect(viewport().zoom).toBeGreaterThan(first.zoom)
  })

  it.each([
    ['a Mac mouse, whose delta is 4 pixels', { deltaY: -4.000244140625, wheelDeltaY: 120 }],
    ['a mouse at 150 per cent page zoom', { deltaY: -66.6667, wheelDeltaY: 120 }],
    ['a mouse that counts in lines', { deltaY: -3, deltaMode: 1 }],
  ])('takes a notch of %s as one notch', (_, event) => {
    const { wheel, viewport, later } = setup()
    const before = viewport().zoom
    wheel(event)
    later(300)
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
