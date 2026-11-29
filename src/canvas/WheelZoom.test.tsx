import { act, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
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
  // Chrome, Edge, and Safari also send `wheelDeltaY`: a multiple of 120 for a mouse notch at any page zoom.
  const wheel = ({ wheelDeltaY, ...init }: WheelEventInit & { wheelDeltaY?: number }, timeStamp?: number) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 400, clientY: 300, ...init })
    if (wheelDeltaY !== undefined) Object.defineProperty(event, 'wheelDeltaY', { value: wheelDeltaY })
    if (timeStamp !== undefined) Object.defineProperty(event, 'timeStamp', { value: timeStamp })
    act(() => {
      map().dispatchEvent(event)
    })
    return event
  }
  return { wheel, viewport }
}

describe('the wheel on the map', () => {
  it('pans on a trackpad swipe (a small, fractional vertical delta)', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY: 7.5 })
    const after = viewport()
    expect(after.zoom).toBeCloseTo(before.zoom, 6)
    expect(after.y).toBeCloseTo(before.y - 7.5, 3)
  })

  it('pans on a small whole-number swipe that is not a mouse notch', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY: 18 })
    const after = viewport()
    expect(after.zoom).toBeCloseTo(before.zoom, 6)
    expect(after.y).toBeCloseTo(before.y - 18, 3)
  })

  it('pans sideways on a horizontal swipe', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaX: 24, deltaY: 3 })
    const after = viewport()
    expect(after.zoom).toBeCloseTo(before.zoom, 6)
    expect(after.x).toBeCloseTo(before.x - 24, 3)
    expect(after.y).toBeCloseTo(before.y - 3, 3)
  })

  it('zooms on a mouse wheel notch', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY: -120 })
    const after = viewport()
    expect(after.zoom).toBeGreaterThan(before.zoom)
  })

  it('zooms on a pinch, which arrives as Ctrl and wheel', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY: -6.5, ctrlKey: true })
    const after = viewport()
    expect(after.zoom).toBeGreaterThan(before.zoom)
  })

  it('zooms on Cmd and wheel', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY: -6.5, metaKey: true })
    expect(viewport().zoom).toBeGreaterThan(before.zoom)
  })

  it('keeps panning when a fast flick sends a large whole delta in the middle of a swipe', () => {
    const { wheel, viewport } = setup()
    wheel({ deltaY: 9.5 }, 1000)
    const before = viewport()
    wheel({ deltaY: 120 }, 1050)
    const after = viewport()
    expect(after.zoom).toBeCloseTo(before.zoom, 6)
    expect(after.y).toBeCloseTo(before.y - 120, 3)
  })

  it('zooms on a notch once the swipe is over', () => {
    const { wheel, viewport } = setup()
    wheel({ deltaY: 9.5 }, 1000)
    const before = viewport()
    wheel({ deltaY: -120 }, 1300)
    expect(viewport().zoom).toBeGreaterThan(before.zoom)
  })

  it('zooms on a pinch in the middle of a swipe', () => {
    const { wheel, viewport } = setup()
    wheel({ deltaY: 9.5 }, 1000)
    const before = viewport()
    wheel({ deltaY: -6.5, ctrlKey: true }, 1050)
    expect(viewport().zoom).toBeGreaterThan(before.zoom)
  })

  // A 100 px notch at 110, 150 and 200 per cent page zoom, and a Linux notch, are not whole numbers over 60.
  it.each([-90.909, -66.667, -50, -53])('zooms on a notch of %f when the browser says it is one notch', (deltaY) => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY, wheelDeltaY: 120 })
    expect(viewport().zoom).toBeGreaterThan(before.zoom)
  })

  it('pans on a small delta whose wheelDeltaY is not a notch', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaY: 20, wheelDeltaY: -60 })
    const after = viewport()
    expect(after.zoom).toBeCloseTo(before.zoom, 6)
    expect(after.y).toBeCloseTo(before.y - 20, 3)
  })

  it('pans on a sideways swipe even when wheelDeltaY is a notch', () => {
    const { wheel, viewport } = setup()
    const before = viewport()
    wheel({ deltaX: 24, deltaY: 40, wheelDeltaY: -120 })
    expect(viewport().zoom).toBeCloseTo(before.zoom, 6)
  })

  it('keeps panning when Cmd is pressed in the tail of a swipe', () => {
    const { wheel, viewport } = setup()
    wheel({ deltaY: 9.5 }, 1000)
    const before = viewport()
    wheel({ deltaY: -6.5, metaKey: true }, 1050)
    expect(viewport().zoom).toBeCloseTo(before.zoom, 6)
  })
})
