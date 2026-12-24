import { ReactFlow, ReactFlowProvider } from '@xyflow/react'
import { fireEvent, render, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { Bundle } from './bundleRoutes'
import type { BundleWords } from './bundleWords'
import { FarLayer } from './FarLayer'

const bundle = {
  id: 'one',
  a: 'left',
  b: 'right',
  count: 2,
  d: 'M0 0 L400 0',
  points: [
    { x: 0, y: 0 },
    { x: 400, y: 0 },
  ],
  width: 2,
} as Bundle

const words = () => ({ label: 'calls', spoken: 'Left to right', tag: 'Left to right' }) as BundleWords

async function renderLayer() {
  render(
    <ReactFlowProvider>
      <ReactFlow nodes={[]} edges={[]}>
        <FarLayer
          groups={[]}
          bundles={[bundle]}
          tiles={[{ x: 0, y: 40, width: 100, height: 40, label: 'Left' }]}
          lit={[]}
          words={words}
          onPick={() => undefined}
          onOpen={() => undefined}
        />
      </ReactFlow>
    </ReactFlowProvider>,
  )
  const unit = await waitFor(() => {
    const found = document.querySelector('[data-unit] path[data-hit]')
    expect(found).not.toBeNull()
    return found!
  })
  const tag = document.querySelector('[data-bundle-tip]')!
  return { unit, tag, layer: tag.parentElement!.parentElement! }
}

/** jsdom has no PointerEvent of its own, and a mouse event carries the same place and buttons. */
const pointer = (type: string, target: Element, init: MouseEventInit) => fireEvent(target, new MouseEvent(type, { bubbles: true, ...init }))

describe('the tag of a bundle under the pointer', () => {
  it('follows a pointer that moves, and not a line that slides under a still one or a drag', async () => {
    const { unit, tag, layer } = await renderLayer()
    pointer('pointerover', unit, { clientX: 10, clientY: 10 })
    expect(tag).not.toHaveAttribute('data-show')
    pointer('pointermove', unit, { clientX: 10, clientY: 10, buttons: 1 })
    expect(tag).not.toHaveAttribute('data-show')
    pointer('pointermove', unit, { clientX: 12, clientY: 10 })
    // It comes once the pointer has settled, so a pointer that only passes shows none.
    expect(tag).not.toHaveAttribute('data-show')
    await waitFor(() => expect(tag).toHaveAttribute('data-show'))
    // The pointer leaves the layer: the tag goes, and a move that is none does not bring it back.
    pointer('pointerout', unit, { clientX: 12, clientY: 10 })
    expect(tag).not.toHaveAttribute('data-show')
    pointer('pointermove', unit, { clientX: 12, clientY: 10 })
    expect(tag).not.toHaveAttribute('data-show')
    pointer('pointermove', unit, { clientX: 14, clientY: 10 })
    await waitFor(() => expect(tag).toHaveAttribute('data-show'))
    pointer('pointermove', layer, { clientX: 16, clientY: 10 })
    expect(tag).not.toHaveAttribute('data-show')
  })
})
