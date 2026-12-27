import { beforeAll, describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { previewFeedback } from '../feedback/build'
import { noteSections, toActOn } from '../feedback/sections'
import { LAYER_LIMITS, type Layer, type Mark, type Response } from '../layer/model'
import { roundApproved } from '../layer/round'
import { mergeLayers } from '../layer/merge'
import { serializeLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import { placeCards } from '../layout/cards'
import { allBoards, clone, refundBoard } from '../test/testBoards'
import { loadBoardCode } from './boardCode'
import { initialState, reducer, type Action, type AppState } from './state'

const now = new Date('2026-11-28T10:00:00.000Z')
const run = (state: AppState, ...actions: Action[]) => actions.reduce(reducer, state)

beforeAll(async () => {
  await loadBoardCode()
})

const circle = (n: number, note?: string): Mark => ({
  id: `mark-circle${n}`,
  createdAt: now.toISOString(),
  kind: 'ellipse',
  x: 0,
  y: 0,
  width: 4000,
  height: 4000,
  ...(note === undefined ? {} : { note }),
})
const arrow: Mark = {
  id: 'mark-arrow00',
  createdAt: now.toISOString(),
  kind: 'arrow',
  from: { x: 1.2, y: 3.4 },
  to: { x: 205.6, y: 7.8 },
  note: 'This goes there.',
}

const open = (board: Board) => run(initialState, { type: 'boardOpened', board, warnings: [], now })
const arrives = (state: AppState, board: Board) => run(state, { type: 'boardOpened', board, warnings: [], previous: state.board, now })
const draw = (state: AppState, ...marks: Mark[]) => run(state, ...marks.map((mark): Action => ({ type: 'markAdded', mark })))
const send = (state: AppState, id = 'feedback-aaaaaa') =>
  run(state, { type: 'feedbackSent', sent: { ...previewFeedback(state.board!, state.layer!).sent, feedbackId: id } })
/** A close and an open: the layer goes through its file. */
function reload(state: AppState): AppState {
  const read = readLayer(JSON.parse(serializeLayer(state.layer!)), state.board)
  if (!read.ok) throw new Error('the layer does not read')
  return run(initialState, { type: 'boardOpened', board: state.board!, layer: read.layer, warnings: [], now })
}
/** The next revision, which answers these items and changes nothing on the map. */
function answering(board: Board, answers: Record<string, Response['status']>, respondsTo = 'feedback-aaaaaa', text = 'Because.'): Board {
  const next = clone(board)
  next.revision += 1
  next.responses = { respondsTo, items: Object.entries(answers).map(([feedbackId, status]) => ({ feedbackId, status, text, changed: [] })) }
  return next
}
const ids = (list: readonly ({ id: string } | { item: { id: string } })[]) => list.map((x) => ('item' in x ? x.item.id : x.id))
const sections = (s: AppState) => noteSections(s.board!, s.layer!, previewFeedback(s.board!, s.layer!))
/** What the Notes button counts. */
const count = (s: AppState) => toActOn(sections(s)).count

describe('a sent drawing that the agent answers', () => {
  it('leaves the map with any answer, and counts until the round is approved, on every board', () => {
    for (const before of allBoards()) {
      let state = send(draw(open(before), circle(1), circle(2, 'Why?'), arrow))
      state = arrives(state, answering(before, { 'mark-circle1': 'declined', 'mark-circle2': 'answered', 'mark-arrow00': 'adopted' }))
      for (const s of [state, reload(state), reload(reload(state))]) {
        expect(s.layer!.marks, before.title).toEqual([])
        expect(ids(s.layer!.archive).sort()).toEqual(['mark-arrow00', 'mark-circle1', 'mark-circle2'])
        expect(ids(sections(s).adopted).sort()).toEqual(['mark-arrow00', 'mark-circle1', 'mark-circle2'])
        expect(count(s)).toBe(3)
        expect(s.revisionNotice).toBe(true)
        expect(roundApproved(s.board, s.layer)).toBe(false)
      }
      const done = reload(run(state, { type: 'roundApproved' }))
      expect(count(done)).toBe(0)
      expect(ids(sections(done).done)).toHaveLength(3)
      expect(ids(sections(run(state, { type: 'roundApproved' }, { type: 'undo' })).adopted)).toHaveLength(3)
    }
  })

  it('stays when it was not sent, or changed after it was sent, with the answer next to it', () => {
    const board = refundBoard()
    let state = send(draw(open(board), circle(1)))
    state = draw(state, circle(2))
    state = run(state, { type: 'markChanged', id: 'mark-circle1', mark: circle(1, 'Changed.') })
    state = arrives(state, answering(board, { 'mark-circle1': 'adopted', 'mark-circle2': 'answered' }))
    expect(ids(state.layer!.marks)).toEqual(['mark-circle1', 'mark-circle2'])
    expect(ids(sections(state).answers)).toEqual(['mark-circle1', 'mark-circle2'])
    expect(state.layer!.archive).toEqual([])
  })

  it('stays when the user put it back, and leaves again only for an answer to a new send', () => {
    const board = refundBoard()
    let state = send(draw(open(board), circle(1), arrow))
    const first = answering(board, { 'mark-circle1': 'answered', 'mark-arrow00': 'declined' })
    state = arrives(state, first)
    state = run(state, { type: 'archiveRestored', id: 'mark-circle1' }, { type: 'archiveRestored', id: 'mark-arrow00' })
    for (const s of [state, reload(state), arrives(state, answering(first, { 'mark-circle1': 'answered' }, 'feedback-aaaaaa', 'Other words.'))]) {
      expect(ids(s.layer!.marks)).toEqual(['mark-circle1', 'mark-arrow00'])
      expect(ids(sections(s).answers)).toContain('mark-circle1')
    }
    state = send(run(state, { type: 'markChanged', id: 'mark-circle1', mark: circle(1, 'And now?') }), 'feedback-bbbbbb')
    state = arrives(state, answering(first, { 'mark-circle1': 'declined' }, 'feedback-bbbbbb'))
    expect(ids(state.layer!.marks)).toEqual(['mark-arrow00'])
    expect(ids(sections(state).adopted)).toEqual(['mark-circle1'])
  })

  it('does not come back as a new answer once the user dismissed it', () => {
    const board = refundBoard()
    let state = send(draw(open(board), circle(1), circle(2)))
    state = run(state, { type: 'markChanged', id: 'mark-circle1', mark: circle(1, 'Changed.') })
    state = arrives(state, answering(board, { 'mark-circle1': 'adopted', 'mark-circle2': 'declined' }))
    const response = state.layer!.answers.find((a) => a.id === 'mark-circle1')!.response
    state = run(state, { type: 'itemsArchived', answers: [{ id: 'mark-circle1', response }], now })
    // One that was put back and is dismissed too.
    state = run(state, { type: 'archiveRestored', id: 'mark-circle2' })
    state = run(state, { type: 'itemsArchived', answers: [{ id: 'mark-circle2', response: state.layer!.answers[0]!.response }], now })
    for (const s of [state, reload(state)]) {
      expect(sections(s).adopted).toEqual([])
      expect(count(s)).toBe(0)
      expect(ids(sections(s).archive).sort()).toEqual(['mark-circle1', 'mark-circle2'])
    }
  })

  it('shows the newer words when the agent answers it again for the same send', () => {
    const board = refundBoard()
    const first = answering(board, { 'mark-circle1': 'declined' })
    let state = arrives(send(draw(open(board), circle(1))), first)
    state = run(state, { type: 'roundApproved' })
    state = arrives(state, answering(first, { 'mark-circle1': 'adopted' }, 'feedback-aaaaaa', 'Done after all.'))
    expect(sections(state).adopted.map((e) => e.response.text)).toEqual(['Done after all.'])
    expect(count(reload(state))).toBe(1)
  })

  it('is not new again when a later revision still carries an answer that the user approved', () => {
    const board = refundBoard()
    const first = answering(board, { 'mark-circle1': 'declined' })
    let state = arrives(send(draw(open(board), circle(1))), first)
    state = run(state, { type: 'roundApproved' })
    const later = clone(first)
    later.revision += 1
    later.components[0]!.summary = 'A new summary.'
    state = arrives(state, later)
    expect(sections(state).adopted).toEqual([])
    expect(count(state)).toBe(0)
  })

  it('stays with its answer when the archive is full', () => {
    const board = refundBoard()
    const sent = send(draw(open(board), circle(1)))
    const full: Layer = {
      ...sent.layer!,
      archive: Array.from({ length: LAYER_LIMITS.archive }, (_, n) => ({
        type: 'mark' as const,
        item: { ...circle(1), id: `mark-old${String(n).padStart(6, '0')}` },
        response: { respondsTo: 'feedback-old000', status: 'adopted' as const, text: '', changed: [] },
        archivedAt: now.toISOString(),
      })),
    }
    const state = arrives({ ...sent, layer: full }, answering(board, { 'mark-circle1': 'declined' }))
    expect(ids(state.layer!.marks)).toEqual(['mark-circle1'])
    expect(ids(sections(state).answers)).toEqual(['mark-circle1'])
  })
})

describe('an answer to an older send', () => {
  it('leaves what changed since where it is, with the answer next to it', () => {
    const board = refundBoard()
    let state = draw(open(board), circle(1, 'Old words.'))
    state = run(state, { type: 'noteAdded', kind: 'question', text: 'Old words?', target: { type: 'board' }, id: 'note-aaaaaa', now })
    state = send(state)
    state = run(state, { type: 'markChanged', id: 'mark-circle1', mark: circle(1, 'New words.') })
    state = run(state, { type: 'noteEdited', id: 'note-aaaaaa', text: 'New words?', now: new Date('2026-11-29T10:00:00.000Z') })
    state = send(state, 'feedback-bbbbbb')
    const next = answering(board, { 'mark-circle1': 'declined' })
    next.responses!.items.push({ feedbackId: 'note-aaaaaa', status: 'adopted', text: 'Done.', changed: [board.components[0]!.id] })
    state = arrives(state, next)
    expect(state.layer!.archive).toEqual([])
    expect(ids(sections(state).answers)).toEqual(['note-aaaaaa', 'mark-circle1'])
    // The answer to the newer send takes the drawing.
    state = arrives(state, answering(next, { 'mark-circle1': 'declined' }, 'feedback-bbbbbb'))
    expect(ids(state.layer!.archive)).toEqual(['mark-circle1'])
  })
})

/** A circle and an arrow with free ends over the first part, where it is drawn now. */
function overFirstPart(state: AppState): [Extract<Mark, { kind: 'ellipse' }>, Mark] {
  const at = placeCards(state.board!, state.layer!)[state.board!.components[0]!.id]!
  return [
    { ...(circle(1) as Extract<Mark, { kind: 'ellipse' }>), x: at.x, y: at.y, width: at.width, height: at.height },
    { ...arrow, from: { x: at.x + 1.3, y: at.y + 1.3 }, to: { x: at.x + at.width - 1.3, y: at.y + 1.3 } } as Mark,
  ]
}
/** The next revision with the first part in another group, which moves its card and what is drawn over it. */
function regrouped(board: Board): Board {
  const next = clone(board)
  next.revision += 1
  const part = next.components[0]!
  part.group = next.groups.find((g) => g.id !== part.group)!.id
  return next
}
const away = (state: AppState): Action => {
  const id = state.board!.components[0]!.id
  const at = placeCards(state.board!, state.layer!)[id]!
  return { type: 'cardsMoved', positions: { [id]: { x: at.x + 900, y: at.y + 900 } } }
}
const both = { 'mark-circle1': 'adopted', 'mark-arrow00': 'declined' } as const
const at = (s: AppState) => JSON.stringify(s.layer!.marks)

describe('a sent drawing that the app moves', () => {
  it('is still sent as it is, and leaves with the answer', () => {
    for (const board of allBoards().filter((b) => b.groups.length > 1)) {
      // A revision moves the part to another group, and a later one answers.
      let state = draw(open(board), ...overFirstPart(open(board)))
      state = send(state)
      const drawn = at(state)
      const next = regrouped(board)
      state = arrives(state, next)
      expect(at(state), board.title).not.toBe(drawn)
      expect(sections(state).unsent).toEqual([])
      expect(arrives(reload(state), answering(next, both)).layer!.marks).toEqual([])

      // The same for Tidy layout, and for undo of it.
      state = run(open(board), away(open(board)))
      state = send(draw(state, ...overFirstPart(state)))
      const before = at(state)
      state = run(state, { type: 'layoutTidied' })
      expect(at(state), board.title).not.toBe(before)
      expect(sections(state).unsent).toEqual([])
      expect(arrives(state, answering(board, both)).layer!.marks).toEqual([])
      expect(arrives(run(state, { type: 'undo' }), answering(board, both)).layer!.marks).toEqual([])
    }
  })

  it('counts as changed when the user moved or changed it', () => {
    const board = refundBoard()
    let state = send(draw(open(board), ...overFirstPart(open(board))))
    const [ellipse, line] = state.layer!.marks as [Extract<Mark, { kind: 'ellipse' }>, Extract<Mark, { kind: 'arrow' }>]
    state = run(state, { type: 'markChanged', id: ellipse.id, mark: { ...ellipse, x: ellipse.x + 10 } })
    state = run(state, { type: 'markChanged', id: line.id, mark: { ...line, note: 'Other words.' } })
    // The app moves them after that, and they stay changed.
    const next = regrouped(board)
    state = arrives(state, next)
    state = arrives(state, answering(next, both))
    expect(state.layer!.archive).toEqual([])
  })

  it('is sent as it is in another window too, and a send there is not lost', () => {
    const board = refundBoard()
    let one = run(open(board), away(open(board)))
    one = send(draw(one, ...overFirstPart(one)))
    const shared = one.layer!
    const two = run(initialState, { type: 'boardOpened', board, layer: shared, warnings: [], now })
    const tidied = run(one, { type: 'layoutTidied' }).layer!
    const merged = run(two, { type: 'layerMerged', base: shared, theirs: tidied, merge: mergeLayers })
    expect(arrives(merged, answering(board, both)).layer!.marks).toEqual([])
    // The other window sends again before it sees the tidied layout.
    const sent = send(two, 'feedback-bbbbbb').layer!
    for (const [mine, theirs] of [
      [tidied, sent],
      [sent, tidied],
    ] as const) {
      const result = mergeLayers(shared, mine, theirs)
      expect(result.ok && [result.layer.sent?.feedbackId, result.keepsTheirs]).toEqual(['feedback-bbbbbb', true])
    }
  })
})

describe('a sent note that the agent adopts', () => {
  it('stays when its words changed after the send', () => {
    const board = refundBoard()
    const part = board.components[0]!.id
    let state = run(open(board), { type: 'noteAdded', kind: 'note', text: 'Rename it.', target: { type: 'component', id: part }, id: 'note-aaaaaa', now })
    state = send(state)
    state = run(state, { type: 'noteEdited', id: 'note-aaaaaa', text: 'Rename it to Intake.', now: new Date('2026-11-29T10:00:00.000Z') })
    const next = answering(board, {})
    next.responses!.items = [{ feedbackId: 'note-aaaaaa', status: 'adopted', text: 'Renamed.', changed: [part] }]
    state = arrives(state, next)
    expect(ids(state.layer!.notes)).toEqual(['note-aaaaaa'])
    expect(ids(sections(state).answers)).toEqual(['note-aaaaaa'])
    expect(state.layer!.archive).toEqual([])
  })
})
