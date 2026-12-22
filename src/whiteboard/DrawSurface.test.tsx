import { ReactFlowProvider } from '@xyflow/react'
import { act, fireEvent, render } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { putBackInHand } from '../app/inHand'
import { DrawSurface } from './DrawSurface'

beforeAll(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn()
})

describe.each(['pen', 'circle'] as const)('Escape while the %s draws', (tool) => {
  it('drops that one, so its release draws nothing, and the next press draws', () => {
    const onDrawn = vi.fn()
    const view = render(
      <ReactFlowProvider>
        <DrawSurface tool={tool} onDrawn={onDrawn} />
      </ReactFlowProvider>,
    )
    const surface = view.container.querySelector('[data-draw-surface]')!
    const at = (clientX: number) => ({ pointerId: 1, button: 0, clientX, clientY: 10 })
    fireEvent.pointerDown(surface, at(10))
    fireEvent.pointerMove(surface, at(60))
    act(() => void putBackInHand())
    fireEvent.pointerMove(surface, at(90))
    fireEvent.pointerUp(surface, at(90))
    expect(onDrawn).not.toHaveBeenCalled()
    expect(putBackInHand()).toBe(false)
    // A plain click still draws.
    fireEvent.pointerDown(surface, at(10))
    fireEvent.pointerUp(surface, at(10))
    expect(onDrawn).toHaveBeenCalledOnce()
  })
})
