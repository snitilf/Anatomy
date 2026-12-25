import { beforeAll, describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { placeCards } from '../layout/cards'
import { arrowAt, boxesOf } from '../layer/arrow'
import type { Arrow } from '../layer/model'
import { allBoards } from '../test/testBoards'
import { loadBoardCode } from './boardCode'
import { initialState, reducer, type AppState } from './state'

const AT = '2026-01-01T00:00:00.000Z'
beforeAll(loadBoardCode)
const opened = (board: Board) => reducer(initialState, { type: 'boardOpened', board, warnings: [] })
const boxesIn = (s: AppState) => boxesOf(s.board!, placeCards(s.board!, s.layer!))
const arrowIn = (s: AppState) => s.layer!.marks.find((m) => m.id === 'mark-arrow1') as Arrow

/** The board with an arrow between the middles of its first and last part. */
function withArrow(board: Board): AppState {
  const s = opened(board)
  const { component } = boxesIn(s)
  const middle = (id: string) => ({ x: component[id]!.x + component[id]!.width / 2, y: component[id]!.y + component[id]!.height / 2 })
  const ends = arrowAt(middle(board.components[0]!.id), middle(board.components.at(-1)!.id), boxesIn(s), 12)
  return reducer(s, { type: 'markAdded', mark: { id: 'mark-arrow1', createdAt: AT, kind: 'arrow', ...ends } })
}

/** Each end stands 4 px off the border of its part, or on it when the two are too close. */
function expectOnParts(s: AppState, label: string) {
  const arrow = arrowIn(s)
  const { component } = boxesIn(s)
  for (const end of [arrow.from, arrow.to]) {
    const r = component[end.on!.id]!
    const away = Math.max(r.x - end.x, end.x - r.x - r.width, r.y - end.y, end.y - r.y - r.height)
    expect(away, label).toBeGreaterThan(-0.2)
    expect(away, label).toBeLessThan(4.2)
  }
}

describe('an arrow of the user stays on its parts', () => {
  it('when a part moves or grows, and the undo takes it back with the part', () => {
    for (const board of allBoards()) {
      const before = withArrow(board)
      expectOnParts(before, board.id)
      const last = board.components.at(-1)!.id
      const moved = reducer(before, { type: 'cardsMoved', positions: { [last]: { x: 3000, y: -2000 } } })
      expectOnParts(moved, board.id)
      expect(arrowIn(moved).to).not.toEqual(arrowIn(before).to)
      expectOnParts(reducer(before, { type: 'cardResized', id: last, size: { width: 400, height: 300 } }), board.id)
      const undone = reducer(moved, { type: 'undo' })
      expect(arrowIn(undone)).toEqual(arrowIn(before))
      expect(arrowIn(reducer(undone, { type: 'redo' }))).toEqual(arrowIn(moved))
      expectOnParts(reducer(moved, { type: 'layoutTidied' }), board.id)
    }
  })

  it('when a new revision places the parts anew', () => {
    for (const board of allBoards()) {
      const next = structuredClone(board)
      next.revision += 1
      const extra = { ...structuredClone(board.components[0]!), id: 'one-more', label: 'One more' }
      next.components.splice(1, 0, extra)
      expectOnParts(reducer(withArrow(board), { type: 'boardOpened', board: next, warnings: [] }), board.id)
    }
  })

  it('and stays where the part was when a revision takes the part away', () => {
    for (const board of allBoards()) {
      const before = withArrow(board)
      const last = board.components.at(-1)!.id
      const next = structuredClone(board)
      next.revision += 1
      next.components = next.components.filter((c) => c.id !== last)
      next.relationships = next.relationships.filter((r) => r.from !== last && r.to !== last)
      next.items = []
      next.scenarios = []
      const arrow = arrowIn(reducer(before, { type: 'boardOpened', board: next, warnings: [] }))
      expect(arrow.to, board.id).toEqual(arrowIn(before).to)
    }
  })
})
