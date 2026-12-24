import { describe, expect, it } from 'vitest'
import { addNote, confirmNote, relinkNote } from './edits'
import { emptyLayer } from './model'
import { noteStatus, summarizeLayer } from './status'
import { anatomyBoard, clone } from '../test/testBoards'

const now = new Date('2026-01-01T00:00:00.000Z')

describe('note status', () => {
  it('moves current -> possibly-outdated -> current after confirm', () => {
    const board = anatomyBoard()
    const target = { type: 'component' as const, id: board.components[0]!.id }
    let layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'hi', target }, now, 'note-aaaaaa')
    const note = () => layer.notes[0]!
    expect(noteStatus(board, note())).toBe('current')

    const next = clone(board)
    next.components[0]!.summary = 'A new summary.'
    expect(noteStatus(next, note())).toBe('possibly-outdated')
    expect(summarizeLayer(next, layer).outdated).toHaveLength(1)

    layer = confirmNote(layer, next, 'note-aaaaaa', now)
    expect(noteStatus(next, note())).toBe('current')
  })

  it('needs relinking when the target is removed, and relink fixes it', () => {
    const board = anatomyBoard()
    const removed = board.components[0]!.id
    let layer = addNote(emptyLayer(board.id), board, { kind: 'question', text: 'why', target: { type: 'component', id: removed } }, now, 'note-bbbbbb')
    const next = clone(board)
    next.components = next.components.filter((c) => c.id !== removed)
    expect(noteStatus(next, layer.notes[0]!)).toBe('needs-relinking')
    expect(summarizeLayer(next, layer).needsRelinking).toHaveLength(1)

    layer = relinkNote(layer, next, 'note-bbbbbb', { type: 'component', id: next.components[0]!.id }, now)
    expect(noteStatus(next, layer.notes[0]!)).toBe('current')
  })

  it('board notes follow the board fingerprint', () => {
    const board = anatomyBoard()
    const layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'x', target: { type: 'board' } }, now, 'note-dddddd')
    expect(noteStatus({ ...board, title: 'Renamed' }, layer.notes[0]!)).toBe('possibly-outdated')
  })
})
