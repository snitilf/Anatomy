import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import type { Rect } from '../layout/geometry'
import { placeCards } from '../layout/cards'
import { allBoards } from '../layer/testBoards'
import { generatedBoard, parsedBoard } from '../test/boards'
import { nearestInDirection, readingOrder, ROW, tabOrder } from './focusOrder'

const card = (x: number, y: number, width = 240, height = 112): Rect => ({ x, y, width, height })
const part = (id: string, group?: string) => ({ id, label: id, summary: 's', source: { kind: 'agent-explanation' as const }, ...(group ? { group } : {}) })
const line = (id: string, from: string, to: string) => ({
  id,
  from,
  to,
  kind: 'sends-data-to' as const,
  label: id,
  source: { kind: 'agent-explanation' as const },
})

describe('readingOrder', () => {
  it('goes along a row from the left, and rows from the top', () => {
    const items = [
      { id: 'c', x: 0, y: 300 },
      { id: 'b', x: 300, y: 0 },
      { id: 'a', x: 0, y: 0 },
    ]
    expect(readingOrder(items)).toEqual(['a', 'b', 'c'])
  })

  it('counts tops within a row as one row, measured from the top of the row', () => {
    const items = [
      { id: 'a', x: 500, y: 0 },
      { id: 'b', x: 0, y: ROW },
      { id: 'c', x: 250, y: ROW + 1 },
    ]
    expect(readingOrder(items)).toEqual(['b', 'a', 'c'])
  })

  it('is empty for nothing', () => {
    expect(readingOrder([])).toEqual([])
  })
})

describe('tabOrder', () => {
  const board = parsedBoard({
    groups: [
      { id: 'low', label: 'Low' },
      { id: 'top', label: 'Top' },
    ],
    components: [part('l1', 'low'), part('l2', 'low'), part('t1', 'top'), part('t2', 'top'), part('loose')],
    relationships: [line('r-late', 'l1', 'l2'), line('r-early', 't2', 'loose'), line('r-first', 't1', 'l1')],
  })
  const rects = {
    t2: card(300, 20),
    t1: card(0, 0),
    loose: card(700, 0),
    l2: card(300, 600),
    l1: card(0, 620),
  }

  it('takes the groups in the reading order of their areas, the parts of a group in rows, and a loose part in its own place', () => {
    expect(tabOrder(board, rects).parts).toEqual(['t1', 't2', 'loose', 'l1', 'l2'])
  })

  it('puts the lines after the parts, by the first of their ends', () => {
    expect(tabOrder(board, rects).lines).toEqual(['r-first', 'r-early', 'r-late'])
  })

  it('leaves out a part that has no place', () => {
    const { parts, lines } = tabOrder(board, { t1: rects.t1, l1: rects.l1 })
    expect(parts).toEqual(['t1', 'l1'])
    expect(lines).toHaveLength(3)
  })

  it('lists every part and every line once, on every example board and generated board', () => {
    for (const b of [...allBoards(), ...[1, 2, 3, 4, 5, 6, 7].map(generatedBoard)] as Board[]) {
      const placed = placeCards(b, { positions: {}, sizes: {} })
      const { parts, lines } = tabOrder(b, placed)
      expect([...parts].sort()).toEqual(b.components.map((c) => c.id).sort())
      expect([...lines].sort()).toEqual(b.relationships.map((r) => r.id).sort())
    }
  })
})

describe('nearestInDirection', () => {
  const rects = { a: card(0, 0), right: card(300, 0), farRight: card(700, 0), below: card(0, 200), diagonal: card(300, 200), above: card(0, -200) }

  it('finds the nearest part in each direction', () => {
    expect(nearestInDirection(rects, 'a', 'right')).toBe('right')
    expect(nearestInDirection(rects, 'a', 'down')).toBe('below')
    expect(nearestInDirection(rects, 'a', 'up')).toBe('above')
    expect(nearestInDirection(rects, 'right', 'left')).toBe('a')
  })

  it('weighs a sideways offset against a part straight ahead', () => {
    const near = { from: card(0, 0), straight: card(600, 0), aside: card(300, 130) }
    expect(nearestInDirection(near, 'from', 'right')).toBe('aside')
    const wide = { from: card(0, 0), straight: card(380, 0), aside: card(300, 130) }
    expect(nearestInDirection(wide, 'from', 'right')).toBe('straight')
  })

  it('does not look behind, and says nothing at the edge', () => {
    expect(nearestInDirection(rects, 'a', 'left')).toBeUndefined()
    expect(nearestInDirection({ only: card(0, 0) }, 'only', 'up')).toBeUndefined()
    expect(nearestInDirection(rects, 'gone', 'up')).toBeUndefined()
  })

  it('ignores a part level with this one when the key is vertical', () => {
    expect(nearestInDirection({ a: card(0, 0), b: card(300, 0) }, 'a', 'down')).toBeUndefined()
  })
})
