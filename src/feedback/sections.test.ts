import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { previewFeedback, unsentCount } from './build'
import { emptyLayer, userItemsOf, type Layer } from '../layer/model'
import { everything } from '../test/everything'
import { allBoards } from '../test/testBoards'
import { noteSections, toActOn, type NoteSections } from './sections'

/** Every ID on the page, as often as it is there. */
const listed = (s: NoteSections) =>
  [
    ...[...s.answers, ...s.adopted, ...s.done, ...s.unsent, ...s.wordless, ...s.waiting, ...s.kept, ...s.archive].map((e) => e.item.id),
    ...s.check.map((n) => n.id),
  ].sort()

const sectionsOf = (board: Board, layer: Layer) => noteSections(board, layer, previewFeedback(board, layer))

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
    expect(toActOn(sectionsOf(board, layer))).toEqual({ count: 6, words: '3 new answers, 3 not sent', unsent: 3 })
  })

  it('is nothing with no notes', () => {
    const board = allBoards()[0]!
    expect(toActOn(sectionsOf(board, emptyLayer(board.id)))).toEqual({ count: 0, words: '', unsent: 0 })
  })
})
