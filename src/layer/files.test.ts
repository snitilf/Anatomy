import { describe, expect, it } from 'vitest'
import { addNote, moveCards } from './edits'
import { makeExport, serializeExport } from './files'
import { emptyLayer } from './model'
import { anatomyBoard, clone } from '../test/testBoards'

const now = new Date('2026-03-04T05:06:07.000Z')

function sample() {
  const board = anatomyBoard()
  let layer = emptyLayer(board.id)
  layer = moveCards(layer, { [board.components[0]!.id]: { x: 12.5, y: -40 } })
  layer = addNote(layer, board, { kind: 'question', text: 'Why?', target: { type: 'board' } }, now, 'note-abcdef')
  return { board, layer }
}

describe('export files', () => {
  it('hold the board and the layer as they are', () => {
    const { board, layer } = sample()
    const text = serializeExport(makeExport(board, layer, now))
    expect(text.endsWith('}\n')).toBe(true)
    expect(JSON.parse(text)).toEqual({ format: 'anatomy-export', schemaVersion: 2, exportedAt: now.toISOString(), board, layer })
  })

  it('hold the copy of the seen board only while changes wait to be seen', () => {
    const { board, layer } = sample()
    const seen = makeExport(board, { ...layer, reviewed: board }, now)
    expect('reviewed' in seen.layer).toBe(false)
    const next = clone(board)
    next.revision += 1
    next.components[0]!.summary = 'Changed.'
    const waiting = makeExport(next, { ...layer, reviewed: board }, now)
    expect(waiting.layer.reviewed).toEqual(board)
  })
})
