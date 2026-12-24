/**
 * @vitest-environment jsdom
 */
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LabelCutout } from './LabelCutout'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('LabelCutout', () => {
  it('fits its rows to words that wrap again before the frame is painted', async () => {
    // The browser calls this after layout, and paints once it and the microtasks it queued are done.
    let resized = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback
        }
        observe() {}
        disconnect() {}
      },
    )
    const row = (top: number, width: number) => ({ left: 0, top, width, height: 16 }) as DOMRect
    let rows = [row(0, 60), row(16, 60)]
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(() => Object.assign([...rows], { item: (i: number) => rows[i] ?? null }))
    // The label is drawn at its layout size: as wide on screen as it lays out, whatever width the test setup gives an element.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { left: 0, top: 0, width: this.offsetWidth, height: 16 } as DOMRect
    })
    const { container } = render(<LabelCutout tint="">a model that continues text</LabelCutout>)
    expect(container.querySelectorAll('[data-cutout]')).toHaveLength(2)

    // Outside a test React schedules an update itself, which is what decides the frame it lands in.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
    rows = [row(0, 130)]
    resized()
    await new Promise<void>((done) => queueMicrotask(done))
    expect(container.querySelectorAll('[data-cutout]')).toHaveLength(1)
  })
})
