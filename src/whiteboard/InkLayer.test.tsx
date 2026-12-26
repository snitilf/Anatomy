import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { putBackInHand } from '../app/inHand'
import type { Mark } from '../layer/model'
import { InkLayer } from './InkLayer'

beforeAll(() => {
  SVGElement.prototype.setPointerCapture = vi.fn()
  SVGElement.prototype.releasePointerCapture = vi.fn()
})

const ring: Mark = { id: 'mark-ring', kind: 'ellipse', createdAt: '2026-11-28T10:00:00.000Z', x: 0, y: 0, width: 160, height: 96 }

async function layer({ movable = true, selected = ring.id as string | undefined } = {}) {
  const onSelect = vi.fn()
  const onOpen = vi.fn()
  const view = (chosen: string | undefined) => (
    <ReactFlowProvider>
      <ReactFlow nodes={[]} edges={[]}>
        <InkLayer
          nameOf={() => 'Circle'}
          marks={[ring]}
          boxes={{ component: {}, group: {} }}
          tidied={undefined}
          selected={chosen}
          interactive
          movable={movable}
          onSelect={onSelect}
          onOpen={onOpen}
          onMoved={vi.fn()}
        />
      </ReactFlow>
    </ReactFlowProvider>
  )
  const rendered = render(view(selected))
  const mark = await waitFor(() => {
    const found = document.querySelector('[data-mark]')
    expect(found).not.toBeNull()
    return found!
  })
  return { mark, onSelect, onOpen, choose: (chosen: string | undefined) => rendered.rerender(view(chosen)) }
}

/** jsdom has no PointerEvent of its own, and a mouse event carries the same place and buttons. */
const pointer = (type: string, target: Element, clientX: number) => fireEvent(target, new MouseEvent(type, { bubbles: true, button: 0, clientX }))

describe('a press on a drawing', () => {
  it('chooses it at once, and opens it when it is let go', async () => {
    const { mark, onSelect, onOpen } = await layer()
    pointer('pointerdown', mark, 10)
    expect(onSelect).toHaveBeenCalledWith(ring.id)
    expect(onOpen).not.toHaveBeenCalled()
    pointer('pointerup', mark, 11)
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(ring.id)
  })

  it('opens nothing after a drag', async () => {
    const { mark, onOpen } = await layer()
    pointer('pointerdown', mark, 10)
    pointer('pointermove', mark, 50)
    pointer('pointerup', mark, 50)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('opens nothing once Escape has cleared the choice under it', async () => {
    const { mark, onOpen, choose } = await layer()
    pointer('pointerdown', mark, 10)
    act(() => choose(undefined))
    pointer('pointerup', mark, 10)
    expect(onOpen).not.toHaveBeenCalled()
    expect(putBackInHand()).toBe(false)
  })

  it('opens on a click where drawings do not move, and on Enter', async () => {
    const { mark, onOpen } = await layer({ movable: false })
    fireEvent.click(mark)
    fireEvent.keyDown(mark, { key: 'Enter' })
    expect(onOpen).toHaveBeenCalledTimes(2)
  })
})
