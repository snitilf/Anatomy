import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { allBoards, anatomyBoard, clone } from '../layer/testBoards'
import { parsedBoard } from '../test/boards'
import { placeCards, type CardPlacement } from './cards'
import { groupRects } from './groupRects'
import type { Rect } from './geometry'

const none: CardPlacement = { positions: {}, sizes: {} }

/** Sixty parts in twelve groups, the most a board has, a few with no group, as in the worst board a person opens. */
function crowded(): Board {
  const groups = Array.from({ length: 12 }, (_, g) => ({ id: `group-${g}`, label: `Group ${g}` }))
  const components = Array.from({ length: 60 }, (_, i) => ({
    id: `part-${i}`,
    label: `Part ${i}`,
    summary: 'A part.',
    source: { kind: 'agent-explanation' as const },
    ...(i % 7 === 6 ? {} : { group: `group-${i % 12}` }),
  }))
  const relationships = components
    .slice(1)
    .map((c, i) => ({ id: `link-${i}`, from: `part-${i}`, to: c.id, label: 'sends', source: { kind: 'agent-explanation' as const } }))
  return parsedBoard({ groups, components, relationships })
}

describe('the cards of each group, where the map draws them', () => {
  it('lists every part once, under its group, and the parts with no group apart', () => {
    for (const board of [...allBoards(), crowded()]) {
      const rects = groupRects(board, none)
      const count = [...rects.byGroup.values()].reduce((n, r) => n + r.length, 0) + rects.ungrouped.length
      expect(count, board.id).toBe(board.components.length)
      for (const g of board.groups)
        expect(rects.byGroup.get(g.id)?.length ?? 0, `${board.id} ${g.id}`).toBe(board.components.filter((c) => c.group === g.id).length)
      expect(rects.ungrouped.length, board.id).toBe(board.components.filter((c) => c.group === undefined).length)
    }
  })

  it('gives the rectangle that the map gives each card', () => {
    const board = anatomyBoard()
    const cards = placeCards(board, none)
    const rects = groupRects(board, none)
    for (const g of board.groups) {
      const want = board.components.filter((c) => c.group === g.id).map((c) => cards[c.id])
      expect(rects.byGroup.get(g.id)).toEqual(want)
    }
  })

  it('follows a card the user moved, and a card the user resized', () => {
    const board = anatomyBoard()
    const part = board.components.find((c) => c.group !== undefined)!
    const was = placeCards(board, none)[part.id]!
    const moved = groupRects(board, { positions: { [part.id]: { x: was.x + 480, y: was.y + 240 } }, sizes: {} })
    expect(moved.byGroup.get(part.group!)).toContainEqual({ ...was, x: was.x + 480, y: was.y + 240 })
    const resized = groupRects(board, { positions: {}, sizes: { [part.id]: { width: 400, height: 240 } } })
    expect(resized.byGroup.get(part.group!)).toContainEqual({ ...was, width: 400, height: 240 })
  })

  it('follows the places the map holds, as the map does', () => {
    const board = anatomyBoard()
    const cards = placeCards(board, none)
    const placed: Record<string, Rect> = Object.fromEntries(Object.entries(cards).map(([id, r]) => [id, { ...r, x: r.x + 1000 }]))
    const want = placeCards(board, { positions: {}, sizes: {}, placed })
    const part = board.components.find((c) => c.group !== undefined)!
    expect(groupRects(board, { positions: {}, sizes: {}, placed }).byGroup.get(part.group!)).toContainEqual(want[part.id])
  })

  it('keeps a group named like the parts with no group apart from them', () => {
    const board = parsedBoard({
      groups: [{ id: 'other', label: 'Other' }],
      components: [
        { id: 'in-group', label: 'In', summary: 'A part.', source: { kind: 'agent-explanation' }, group: 'other' },
        { id: 'no-group', label: 'Out', summary: 'A part.', source: { kind: 'agent-explanation' } },
      ],
      relationships: [],
    })
    const rects = groupRects(board, none)
    expect(rects.byGroup.get('other')).toHaveLength(1)
    expect(rects.ungrouped).toHaveLength(1)
  })

  it('answers with the same object while the board and the places have not changed, so notes and selections cost nothing', () => {
    const board = crowded()
    const first = groupRects(board, none)
    expect(groupRects(board, none)).toBe(first)
    const placement = { positions: {}, sizes: {} }
    const second = groupRects(board, placement)
    expect(groupRects(board, { ...placement })).toBe(second)
  })

  it('answers again when a card moves, is resized, or the board changes', () => {
    const board = crowded()
    const first = groupRects(board, none)
    expect(groupRects(board, { positions: { 'part-0': { x: 5, y: 5 } }, sizes: {} })).not.toBe(first)
    expect(groupRects(board, { positions: {}, sizes: { 'part-0': { width: 300, height: 200 } } })).not.toBe(first)
    expect(groupRects(clone(board), none)).not.toBe(first)
  })

  it('works out sixty parts in twelve groups in a few milliseconds once the map has laid them out', () => {
    const board = crowded()
    groupRects(board, none)
    const start = performance.now()
    for (let n = 0; n < 20; n++) groupRects(board, { positions: { 'part-0': { x: n, y: n } }, sizes: {} })
    expect((performance.now() - start) / 20).toBeLessThan(25)
  })
})
