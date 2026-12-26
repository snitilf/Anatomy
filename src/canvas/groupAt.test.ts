// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { groupAt } from './groupAt'

/** A map with a box at each rectangle, as the map draws them. */
function map(...boxes: [id: string, x: number, y: number, width: number, height: number][]) {
  const root = document.createElement('div')
  for (const [id, x, y, width, height] of boxes) {
    const node = root.appendChild(document.createElement('div'))
    node.className = 'react-flow__node-group-area'
    node.dataset.id = `group:${id}`
    node.getBoundingClientRect = () => ({ left: x, top: y, right: x + width, bottom: y + height, width, height }) as DOMRect
  }
  return root
}

describe('groupAt', () => {
  it('gives the box that holds the point, and nothing outside every box', () => {
    const root = map(['a', 0, 0, 100, 100], ['b', 200, 0, 100, 100])
    expect(groupAt(root, 250, 50)).toBe('b')
    expect(groupAt(root, 150, 50)).toBeUndefined()
  })

  it('gives the innermost box, in either order of drawing', () => {
    const outer = ['outer', 0, 0, 300, 300] as const
    const inner = ['inner', 50, 50, 80, 80] as const
    expect(groupAt(map([...outer], [...inner]), 60, 60)).toBe('inner')
    expect(groupAt(map([...inner], [...outer]), 60, 60)).toBe('inner')
    expect(groupAt(map([...inner], [...outer]), 200, 200)).toBe('outer')
  })
})
