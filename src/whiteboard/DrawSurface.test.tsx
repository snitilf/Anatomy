import { ReactFlowProvider } from '@xyflow/react'
import { act, fireEvent, render } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { putBackInHand } from '../app/inHand'
import type { Boxes } from '../layer/arrow'
import { DrawSurface } from './DrawSurface'
import type { Tool } from './tools'

beforeAll(() => {
  HTMLElement.prototype.setPointerCapture = vi.fn()
})

const boxes: Boxes = { component: { a: { x: 0, y: 0, width: 100, height: 60 }, b: { x: 300, y: 0, width: 100, height: 60 } }, group: {} }

function surfaceOf(tool: Tool) {
  const onDrawn = vi.fn()
  const view = render(
    <ReactFlowProvider>
      <DrawSurface tool={tool} boxes={boxes} onDrawn={onDrawn} />
    </ReactFlowProvider>,
  )
  const surface = view.container.querySelector('[data-draw-surface]')!
  const at = (clientX: number, clientY = 30) => ({ pointerId: 1, button: 0, clientX, clientY })
  return { onDrawn, surface, at }
}

describe.each(['pen', 'arrow'] as const)('Escape while the %s draws', (tool) => {
  it('drops that one, so its release draws nothing, and the next one draws', () => {
    const { onDrawn, surface, at } = surfaceOf(tool)
    fireEvent.pointerDown(surface, at(10))
    fireEvent.pointerMove(surface, at(350))
    act(() => void putBackInHand())
    fireEvent.pointerMove(surface, at(340))
    fireEvent.pointerUp(surface, at(340))
    expect(onDrawn).not.toHaveBeenCalled()
    expect(putBackInHand()).toBe(false)
    fireEvent.pointerDown(surface, at(10))
    fireEvent.pointerMove(surface, at(350))
    fireEvent.pointerUp(surface, at(350))
    expect(onDrawn).toHaveBeenCalledOnce()
  })
})

describe('the arrow tool', () => {
  it('sticks both ends to the parts under them', () => {
    const { onDrawn, surface, at } = surfaceOf('arrow')
    fireEvent.pointerDown(surface, at(50))
    fireEvent.pointerMove(surface, at(200))
    fireEvent.pointerUp(surface, at(350))
    expect(onDrawn).toHaveBeenCalledWith({
      kind: 'arrow',
      from: { x: 104, y: 30, on: { type: 'component', id: 'a', at: { x: 0.5, y: 0.5 } } },
      to: { x: 296, y: 30, on: { type: 'component', id: 'b', at: { x: 0.5, y: 0.5 } } },
    })
  })

  it('draws nothing for a click, or for a drag that comes back to its start', () => {
    const { onDrawn, surface, at } = surfaceOf('arrow')
    fireEvent.pointerDown(surface, at(50))
    fireEvent.pointerUp(surface, at(52))
    fireEvent.pointerDown(surface, at(50))
    fireEvent.pointerMove(surface, at(200))
    fireEvent.pointerUp(surface, at(51))
    expect(onDrawn).not.toHaveBeenCalled()
  })
})
