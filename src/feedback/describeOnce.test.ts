import { describe, expect, it, vi } from 'vitest'
import type { Board } from '../board/schema'
import { addMark, addNote } from '../layer/edits'
import { emptyLayer, type Layer, type Mark } from '../layer/model'
import * as geometry from '../layout/geometry'
import { allBoards } from '../test/testBoards'
import { describeMarkFor, previewFeedback, solveMap } from './build'

// A drawing that is described asks once for the middle of each line of the map, so those questions count the descriptions.
vi.mock('../layout/geometry', async (importOriginal) => {
  const original = await importOriginal<typeof geometry>()
  return { ...original, pointAlong: vi.fn(original.pointAlong) }
})
const described = (board: Board, work: () => void): number => {
  const asked = vi.mocked(geometry.pointAlong)
  asked.mockClear()
  work()
  return asked.mock.calls.length / board.relationships.length
}

const at = new Date('2026-05-01T10:00:00.000Z')
/** A drawing in no particular place: each one crosses a different part of the map. */
const stroke = (n: number): Mark => ({
  id: `mark-line${String(n).padStart(2, '0')}`,
  createdAt: at.toISOString(),
  kind: 'stroke',
  points: [
    { x: n * 40, y: n * 25 },
    { x: n * 40 + 300, y: n * 25 + 120 },
  ],
})
const drawings = (board: Board, count: number): Layer => Array.from({ length: count }, (_, n) => stroke(n)).reduce(addMark, emptyLayer(board.id))

describe('a drawing is described once for a map', () => {
  it.fails('describes the new drawing alone, however many there are', () => {
    for (const board of allBoards()) {
      for (const count of [1, 10, 30]) {
        const layer = drawings(board, count)
        const { scene } = solveMap(board, layer)
        expect(described(board, () => previewFeedback(board, layer, scene))).toBe(count)
        expect(described(board, () => previewFeedback(board, addMark(layer, stroke(count)), scene))).toBe(1)
      }
    }
  })

  it.fails('describes none for a new note, for a second reader, or for the panel of a drawing', () => {
    for (const board of allBoards()) {
      const layer = drawings(board, 10)
      const { scene } = solveMap(board, layer)
      previewFeedback(board, layer, scene)
      const noted = addNote(layer, board, { kind: 'note', text: 'Why?', target: { type: 'board' } }, at, 'note-aaaaaa')
      expect(
        described(board, () => {
          previewFeedback(board, noted, scene)
          previewFeedback(board, noted, scene)
          for (const mark of noted.marks) describeMarkFor(board, noted, mark, scene)
        }),
      ).toBe(0)
    }
  })
})
