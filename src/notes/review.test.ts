import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { addNote } from '../layer/edits'
import { emptyLayer, type Layer, type Response } from '../layer/model'
import { layerSchema } from '../layer/schema'
import { anatomyBoard } from '../layer/testBoards'
import { diffBoards } from '../layer/diff'
import { adoptedNow, anythingToReview, pendingAnswers, reviewGroups, roundCounts, roundLine } from '../layer/round'
import { stepAnswer } from './review'

const t0 = new Date('2026-01-01T00:00:00.000Z')

const response = (status: Response['status'] = 'answered'): Response => ({ respondsTo: 'feedback-aaaaaa', status, text: 'Because.', changed: [] })

/** A layer with `count` questions on the board, each with an answer, and the given answers kept. */
function answered(board: Board, count: number, kept: readonly string[] = []): Layer {
  let layer = emptyLayer(board.id)
  for (let i = 0; i < count; i++) layer = addNote(layer, board, { kind: 'question', text: `Question ${i}`, target: { type: 'board' } }, t0, `note-quest${i}`)
  const answers = Array.from({ length: count }, (_, i) => ({ id: `note-quest${i}`, response: response() }))
  layer = { ...layer, answers, kept: [...kept] }
  if (!layerSchema.safeParse(layer).success) throw new Error('the test layer is not valid')
  return layer
}

describe('pendingAnswers', () => {
  it('holds the answered items that still wait for a decision, in the order of the layer', () => {
    for (const board of [anatomyBoard()]) {
      const layer = answered(board, 2)
      expect(pendingAnswers(layer).map((e) => e.item.id)).toEqual(['note-quest0', 'note-quest1'])
    }
  })

  it('leaves the kept ones out, and ignores an answer whose item left the map', () => {
    const board = anatomyBoard()
    const layer = answered(board, 2, ['note-quest0'])
    const stale = { ...layer, answers: [...layer.answers, { id: 'note-gone00', response: response() }] }
    expect(pendingAnswers(stale).map((e) => e.item.id)).toEqual(['note-quest1'])
  })
})

describe('stepAnswer', () => {
  it('starts at the first item forward and the last one back', () => {
    const layer = answered(anatomyBoard(), 3)
    const pending = pendingAnswers(layer)
    expect(stepAnswer(pending, undefined, 1)?.item.id).toBe('note-quest0')
    expect(stepAnswer(pending, undefined, -1)?.item.id).toBe('note-quest2')
  })

  it('steps one card at a time and wraps at both ends', () => {
    const layer = answered(anatomyBoard(), 3)
    const pending = pendingAnswers(layer)
    expect(stepAnswer(pending, 'note-quest1', 1)?.item.id).toBe('note-quest2')
    expect(stepAnswer(pending, 'note-quest2', 1)?.item.id).toBe('note-quest0')
    expect(stepAnswer(pending, 'note-quest0', -1)?.item.id).toBe('note-quest2')
    expect(stepAnswer(pending, 'note-quest1', -1)?.item.id).toBe('note-quest0')
  })

  it('starts over from an id that is not pending, such as a kept item', () => {
    const layer = answered(anatomyBoard(), 2, ['note-quest0'])
    const pending = pendingAnswers(layer)
    expect(stepAnswer(pending, 'note-quest0', 1)?.item.id).toBe('note-quest1')
    expect(stepAnswer(pending, 'note-gone00', -1)?.item.id).toBe('note-quest1')
  })

  it('has nowhere to go when nothing waits', () => {
    const layer = answered(anatomyBoard(), 1, ['note-quest0'])
    expect(stepAnswer(pendingAnswers(layer), undefined, 1)).toBeUndefined()
    expect(stepAnswer([], undefined, -1)).toBeUndefined()
  })
})

describe('roundCounts', () => {
  it('counts only the answers that still wait for a decision', () => {
    const board = anatomyBoard()
    const layer = answered(board, 2, ['note-quest0'])
    const counts = roundCounts(board, layer, undefined)
    expect(counts.answers).toBe(1)
    expect(counts.total).toBe(1)
  })

  it('counts every answer while none is kept', () => {
    const board = anatomyBoard()
    const counts = roundCounts(board, answered(board, 2), undefined)
    expect(counts.answers).toBe(2)
    expect(counts.total).toBe(2)
  })
})

describe('one item, one place', () => {
  /** A question on the first part, answered, and the part's words changed in the next revision. */
  function outdatedAnswer(board: Board): { board: Board; layer: Layer } {
    const part = board.components[0]!
    let layer = addNote(
      emptyLayer(board.id),
      board,
      { kind: 'question', text: 'Why this part?', target: { type: 'component', id: part.id } },
      t0,
      'note-quest0',
    )
    layer = { ...layer, answers: [{ id: 'note-quest0', response: response('declined') }] }
    const next = { ...board, components: board.components.map((c) => (c.id === part.id ? { ...c, summary: `${c.summary} Changed.` } : c)) }
    return { board: next, layer }
  }

  it('counts an answered note whose part changed once, as an answer, and not as possibly outdated', () => {
    const { board, layer } = outdatedAnswer(anatomyBoard())
    const counts = roundCounts(board, layer, undefined)
    expect(counts.answers).toBe(1)
    expect(counts.notes).toBe(0)
    expect(counts.total).toBe(1)
    const groups = reviewGroups(board, layer)
    expect(groups.pending.map((e) => e.item.id)).toEqual(['note-quest0'])
    expect(groups.outdated).toEqual([])
  })

  it('counts an answered note whose part left the board once, as an answer, and not as needing relinking', () => {
    const board = anatomyBoard()
    const part = board.components[0]!
    let layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'Keep this part.', target: { type: 'component', id: part.id } }, t0, 'note-gone00')
    layer = { ...layer, answers: [{ id: 'note-gone00', response: response() }] }
    const next = {
      ...board,
      components: board.components.filter((c) => c.id !== part.id),
      relationships: board.relationships.filter((r) => r.from !== part.id && r.to !== part.id),
    }
    const counts = roundCounts(next, layer, undefined)
    expect(counts.answers).toBe(1)
    expect(counts.notes).toBe(0)
    expect(counts.total).toBe(1)
    const groups = reviewGroups(next, layer)
    expect(groups.needsRelinking).toEqual([])
  })

  it('lists an outdated note under Possibly outdated again once its answer is kept', () => {
    const { board, layer } = outdatedAnswer(anatomyBoard())
    const kept = { ...layer, kept: ['note-quest0'] }
    const counts = roundCounts(board, kept, undefined)
    expect(counts.answers).toBe(0)
    expect(counts.notes).toBe(1)
    expect(reviewGroups(board, kept).outdated.map((n) => n.id)).toEqual(['note-quest0'])
  })

  it('lists a note whose part left the board under Needs relinking again once its answer is kept', () => {
    const board = anatomyBoard()
    const part = board.components[0]!
    let layer = addNote(emptyLayer(board.id), board, { kind: 'note', text: 'Keep this part.', target: { type: 'component', id: part.id } }, t0, 'note-gone00')
    layer = { ...layer, answers: [{ id: 'note-gone00', response: response() }], kept: ['note-gone00'] }
    const next = {
      ...board,
      components: board.components.filter((c) => c.id !== part.id),
      relationships: board.relationships.filter((r) => r.from !== part.id && r.to !== part.id),
    }
    const counts = roundCounts(next, layer, undefined)
    expect(counts.answers).toBe(0)
    expect(counts.notes).toBe(1)
    expect(reviewGroups(next, layer).needsRelinking.map((n) => n.id)).toEqual(['note-gone00'])
  })
})

describe('the count of one round', () => {
  /** A board whose first `n` parts changed since `before`, and the diff that says so. */
  function changed(before: Board, n: number) {
    const board = { ...before, components: before.components.map((c, i) => (i < n ? { ...c, summary: `${c.summary} Changed.` } : c)) }
    return { board, diff: diffBoards(before, board) }
  }

  /** `count` adopted answers: the notes are archived with an adopted response, and the board says the same. */
  function adopted(board: Board, count: number): { board: Board; layer: Layer } {
    let layer = emptyLayer(board.id)
    for (let i = 0; i < count; i++) layer = addNote(layer, board, { kind: 'question', text: `Question ${i}`, target: { type: 'board' } }, t0, `note-quest${i}`)
    const archive = layer.notes.map((item) => ({
      type: 'note' as const,
      item,
      response: { ...response('adopted'), changed: [] },
      archivedAt: t0.toISOString(),
    }))
    layer = { ...layer, notes: [], archive }
    const withResponses: Board = {
      ...board,
      responses: {
        respondsTo: 'feedback-aaaaaa',
        items: archive.map((e) => ({ feedbackId: e.item.id, status: 'adopted' as const, text: 'Because.', changed: [] })),
      },
    }
    return { board: withResponses, layer }
  }

  it('is zero for an empty round, and has no words', () => {
    const board = anatomyBoard()
    const counts = roundCounts(board, emptyLayer(board.id), undefined)
    expect(counts).toEqual({ answers: 0, changes: 0, notes: 0, archive: 0, total: 0 })
    expect(roundLine(counts)).toBeUndefined()
    expect(roundCounts(undefined, undefined, undefined).total).toBe(0)
  })

  it.each([1, 3, 40])('counts %i answers as the one number and says them once', (n) => {
    const board = anatomyBoard()
    const counts = roundCounts(board, answered(board, n), undefined)
    expect(counts.total).toBe(n)
    expect(roundLine(counts)).toBe(n === 1 ? '1 answer' : `${n} answers`)
  })

  it('sums answers, changes and notes to check, and the line says each with one word', () => {
    const before = anatomyBoard()
    const { board, diff } = changed(before, 3)
    const part = board.components[5]!
    let layer = answered(board, 2)
    layer = addNote(layer, board, { kind: 'note', text: 'Lost.', target: { type: 'component', id: part.id } }, t0, 'note-lost00')
    const gone = { ...board, components: board.components.filter((c) => c.id !== part.id), relationships: [] }
    const counts = roundCounts(gone, layer, diff)
    expect(counts).toMatchObject({ answers: 2, changes: 3, notes: 1, total: 6 })
    expect(roundLine(counts)).toBe('2 answers, 3 changes, 1 note to check')
  })

  it('counts an adopted answer before the round is approved and not after, and still keeps it in the archive count apart', () => {
    const { board, layer } = adopted(anatomyBoard(), 2)
    expect(roundCounts(board, layer, undefined)).toMatchObject({ answers: 2, archive: 0, total: 2 })
    const approved = roundCounts(board, { ...layer, reviewed: board }, undefined)
    expect(approved).toMatchObject({ answers: 0, archive: 0, total: 0 })
    expect(adoptedNow(board, layer)).toHaveLength(2)
  })

  it('keeps Review reachable when adopted answers are all there is and the round is approved at open', () => {
    const { board, layer } = adopted(anatomyBoard(), 3)
    const counts = roundCounts(board, { ...layer, reviewed: board }, undefined)
    expect(counts).toMatchObject({ total: 0, archive: 0 })
    expect(roundLine(counts)).toBeUndefined()
    expect(anythingToReview(board, { ...layer, reviewed: board }, undefined)).toBe(true)
    expect(anythingToReview(board, emptyLayer(board.id), undefined)).toBe(false)
  })

  it('counts a round once: an adopted answer that changed a part is one answer and its changes', () => {
    const before = anatomyBoard()
    const first = adopted(before, 1)
    const { board, diff } = changed(first.board, 2)
    const counts = roundCounts(board, first.layer, diff)
    expect(counts).toMatchObject({ answers: 1, changes: 2, total: 3 })
    expect(roundLine(counts)).toBe('1 answer, 2 changes')
  })
})
