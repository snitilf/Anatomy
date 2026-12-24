import { describe, expect, it } from 'vitest'
import { clone, everyBoard, urlShortenerBoard } from '../layer/testBoards'
import { madeOf } from './madeOf'

const boards = everyBoard()

describe('what a board is made of', () => {
  it('says what every board is made of: each group in order with its parts, and each part once', () => {
    for (const [name, board] of boards) {
      const blocks = madeOf(board)
      expect(blocks.flatMap((b) => b.parts.map((p) => p.id)).sort(), name).toEqual(board.components.map((c) => c.id).sort())
      expect(
        blocks.slice(0, board.groups.length).map((b) => [b.name, b.description]),
        name,
      ).toEqual(board.groups.map((g) => [g.label, g.description]))
      // The rest is one block: the parts in no group, or all of them on a board with no groups.
      expect(blocks.length - board.groups.length, name).toBe(board.components.some((c) => c.group === undefined) || board.groups.length === 0 ? 1 : 0)
    }
  })

  it('names the parts that are in no group, and gives a board with no groups its parts alone', () => {
    const board = clone(urlShortenerBoard())
    delete board.components[0]!.group
    const rest = madeOf(board).at(-1)!
    expect([rest.name, rest.marker, rest.parts.map((p) => p.id)]).toEqual(['Not in a group', { form: 'ungrouped' }, [board.components[0]!.id]])
    board.groups = []
    for (const c of board.components) delete c.group
    expect(madeOf(board)).toEqual([{ key: 'parts', parts: board.components }])
  })
})
