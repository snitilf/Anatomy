import { describe, expect, it } from 'vitest'
import { addNote, confirmNote, relinkNote } from './edits'
import { emptyLayer } from './model'
import { noteStatus } from './status'
import type { Board } from '../board/schema'
import { anatomyBoard, clone, refundBoard } from '../test/testBoards'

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

    layer = relinkNote(layer, next, 'note-bbbbbb', { type: 'component', id: next.components[0]!.id }, now)
    expect(noteStatus(next, layer.notes[0]!)).toBe('current')
  })

  it('board notes follow the board fingerprint', () => {
    const board = anatomyBoard()
    const layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'x', target: { type: 'board' } }, now, 'note-dddddd')
    expect(noteStatus({ ...board, title: 'Renamed' }, layer.notes[0]!)).toBe('possibly-outdated')
  })

  it('follows the name, the description and the parts of a box, and needs relinking when the box is gone', () => {
    const board = refundBoard()
    const group = board.groups[0]!
    const target = { type: 'group' as const, id: group.id, board: '' }
    const layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'x', target }, now, 'note-eeeeee')
    const status = (change: (next: Board) => void) => {
      const next = clone(board)
      change(next)
      return noteStatus(next, layer.notes[0]!)
    }
    expect(status(() => undefined)).toBe('current')
    expect(status((b) => b.components.reverse())).toBe('current')
    expect(status((b) => (b.title = 'Renamed'))).toBe('current')
    expect(status((b) => (b.groups[0]!.label = 'Renamed'))).toBe('possibly-outdated')
    expect(status((b) => (b.groups[0]!.description = 'Another.'))).toBe('possibly-outdated')
    // With no parts the box has no page, and it is still on the board.
    expect(status((b) => b.components.forEach((c) => c.group === group.id && delete c.group))).toBe('possibly-outdated')
    expect(status((b) => (b.groups = b.groups.filter((g) => g.id !== group.id)))).toBe('needs-relinking')
  })
})
