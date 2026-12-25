import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { buildFeedback, previewFeedback, unsentCount } from './build'
import { addNote } from '../layer/edits'
import { emptyLayer, userItemsOf, type Layer, type Mark, type Response } from '../layer/model'
import { allBoards } from '../test/testBoards'
import { noteSections, toActOn, type NoteSections } from './sections'

const now = new Date('2026-01-01T00:00:00.000Z')
const answer = (status: Response['status'] = 'answered', respondsTo = 'feedback-aaaaaa'): Response => ({ respondsTo, status, text: 'Because.', changed: [] })
const loose: Mark = { id: 'mark-loose0', createdAt: now.toISOString(), kind: 'ellipse', x: -90_000, y: -90_000, width: 20, height: 20 }

/** Every ID on the page, as often as it is there. */
const listed = (s: NoteSections) =>
  [
    ...[...s.answers, ...s.adopted, ...s.done, ...s.unsent, ...s.wordless, ...s.waiting, ...s.kept, ...s.archive].map((e) => e.item.id),
    ...s.check.map((n) => n.id),
  ].sort()

const sectionsOf = (board: Board, layer: Layer) => noteSections(board, layer, previewFeedback(board, layer))

/** A layer with an item in every state that there is, and the revision it is read against. */
function everything(before: Board): { board: Board; layer: Layer } {
  const part = before.components[0]!.id
  let layer = emptyLayer(before.id)
  const add = (id: string, target: Parameters<typeof addNote>[2]['target'] = { type: 'board' }) => {
    layer = addNote(layer, before, { kind: 'question', text: `About ${id}`, target }, now, id)
  }
  for (const id of ['note-pending', 'note-kept00', 'note-wait00', 'note-wait11', 'note-delete']) add(id)
  for (const id of ['note-pendpart', 'note-keptpart', 'note-waitpart']) add(id, { type: 'component', id: part })
  layer = { ...layer, sent: buildFeedback(before, layer, { id: 'feedback-aaaaaa', now }).sent }
  layer = { ...layer, notes: layer.notes.filter((n) => n.id !== 'note-delete') }
  add('note-fresh0')
  add('note-freshpart', { type: 'component', id: part })
  const archived = (id: string, status: Response['status'], respondsTo?: string) => ({
    type: 'note' as const,
    item: { ...layer.notes[0]!, id },
    response: answer(status, respondsTo),
    archivedAt: now.toISOString(),
  })
  layer = {
    ...layer,
    marks: [loose],
    answers: ['note-pending', 'note-kept00', 'note-pendpart', 'note-keptpart'].map((id) => ({ id, response: answer() })),
    kept: ['note-kept00', 'note-keptpart'],
    archive: [archived('note-dismissed', 'answered'), archived('note-adopted', 'adopted'), archived('note-adoptold', 'adopted', 'feedback-before')],
  }
  const board: Board = {
    ...before,
    revision: before.revision + 1,
    components: before.components.map((c) => (c.id === part ? { ...c, summary: `${c.summary} Changed.` } : c)),
    responses: { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: 'note-adopted', status: 'adopted', text: 'Because.', changed: [] }] },
  }
  return { board, layer }
}

describe('the sections of the notes', () => {
  it('hold every item of the user exactly once, on every board, and each in its place', () => {
    for (const before of allBoards()) {
      const { board, layer } = everything(before)
      const s = sectionsOf(board, layer)
      expect(listed(s), before.title).toEqual([...userItemsOf(layer), ...layer.archive].map((e) => e.item.id).sort())
      const ids = (list: readonly { item: { id: string } }[]) => list.map((e) => e.item.id)
      expect(ids(s.answers)).toEqual(['note-pending', 'note-pendpart'])
      expect(ids(s.adopted)).toEqual(['note-adopted'])
      expect(s.check.map((n) => n.id)).toEqual(['note-keptpart'])
      // What the user has to look at comes first in its list.
      expect(ids(s.unsent)).toEqual(['note-freshpart', 'note-fresh0'])
      expect(ids(s.wordless)).toEqual(['mark-loose0'])
      expect(ids(s.waiting)).toEqual(['note-waitpart', 'note-wait00', 'note-wait11'])
      expect(ids(s.kept)).toEqual(['note-kept00'])
      expect(ids(s.archive)).toEqual(['note-adoptold', 'note-dismissed'])
      expect(s.withdrawn).toBe(1)
    }
  })

  it('keep what the agent took over in view once its revision is approved, until the next one', () => {
    const { board, layer } = everything(allBoards()[0]!)
    const s = sectionsOf(board, { ...layer, reviewed: board })
    expect(s.adopted).toEqual([])
    expect(s.done.map((e) => e.item.id)).toEqual(['note-adopted'])
    expect(toActOn(s).words).toBe('2 new answers, 3 not sent')
    const later = sectionsOf({ ...board, revision: board.revision + 1, responses: undefined }, layer)
    expect(later.archive.map((e) => e.item.id)).toContain('note-adopted')
  })

  it('agree with Send: not sent is what the next send hands over for the first time', () => {
    for (const before of allBoards()) {
      const { board, layer } = everything(before)
      const draft = previewFeedback(board, layer)
      const s = noteSections(board, layer, draft)
      expect(s.unsent.length + s.withdrawn, before.title).toBe(unsentCount(draft))
    }
  })
})

describe('the number in the bar', () => {
  it('is the new answers and what is not sent, in words too', () => {
    const { board, layer } = everything(allBoards()[0]!)
    expect(toActOn(sectionsOf(board, layer))).toEqual({ count: 6, words: '3 new answers, 3 not sent' })
  })

  it('is nothing with no notes', () => {
    const board = allBoards()[0]!
    expect(toActOn(sectionsOf(board, emptyLayer(board.id)))).toEqual({ count: 0, words: '' })
  })
})
