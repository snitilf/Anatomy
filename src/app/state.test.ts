import { describe, expect, it } from 'vitest'
import { clone, refundBoard } from '../layer/testBoards'
import { emptyLayer, LAYER_LIMITS, serializeLayer, type Layer, type Mark, type Note } from '../layer/model'
import { layoutStamp } from '../layer/fingerprint'
import { mergeLayers as merge } from '../layer/merge'
import { readLayer } from '../layer/upgrade'
import { HISTORY_LIMIT } from './history'
import { bundleGroups } from '../canvas/bundles'
import { bundleSelection, initialState, reducer, type Action, type AppState } from './state'

const opened = (): AppState => reducer(initialState, { type: 'boardOpened', board: refundBoard(), warnings: [] })
const run = (state: AppState, ...actions: Action[]) => actions.reduce(reducer, state)
const now = new Date('2026-01-01T00:00:00.000Z')

describe('reducer', () => {
  it('opens a board with an empty layer that stores no positions', () => {
    const state = opened()
    expect(state.layer).toEqual({ ...emptyLayer(refundBoard().id), reviewed: refundBoard(), laidOut: layoutStamp(refundBoard()) })
    expect(state.changes).toBeUndefined()
  })

  it('does not change the state when a card is dropped where it already is', () => {
    const id = refundBoard().components[0]!.id
    const state = run(opened(), { type: 'cardsMoved', positions: { [id]: { x: 5, y: 6 } } })
    expect(reducer(state, { type: 'cardsMoved', positions: { [id]: { x: 5, y: 6 } } })).toBe(state)
    expect(reducer(state, { type: 'cardsMoved', positions: { ghost: { x: 5, y: 6 } } })).toBe(state)
  })

  it('moves and resizes a proposed part like a card, together with the cards it pushed, as one step', () => {
    const id = refundBoard().components[0]!.id
    const proposal = { id: 'part-abcdef', label: 'Cache', summary: '', x: 0, y: 0, width: 260, height: 112, createdAt: now.toISOString() }
    let state = run(opened(), { type: 'proposalAdded', proposal })
    state = run(state, { type: 'cardsMoved', positions: { 'part-abcdef': { x: 40, y: 80 }, [id]: { x: 400, y: 0 } } })
    expect(state.layer!.proposals[0]).toMatchObject({ x: 40, y: 80 })
    expect(state.layer!.positions[id]).toEqual({ x: 400, y: 0 })
    state = run(state, { type: 'cardResized', id: 'part-abcdef', size: { width: 300, height: 160 }, positions: { [id]: { x: 500, y: 0 } } })
    expect(state.layer!.proposals[0]).toMatchObject({ x: 40, y: 80, width: 300, height: 160 })
    expect(state.layer!.positions[id]).toEqual({ x: 500, y: 0 })
    state = run(state, { type: 'undo' })
    expect(state.layer!.proposals[0]).toMatchObject({ width: 260, height: 112 })
    expect(state.layer!.positions[id]).toEqual({ x: 400, y: 0 })
  })

  it('keeps the layer and computes changes when the same board is opened again', () => {
    const first = refundBoard().components[0]!.id
    let state = run(opened(), { type: 'cardsMoved', positions: { [first]: { x: 900, y: 700 } } })
    const next = clone(refundBoard())
    next.revision = 2
    next.components[0]!.summary = 'A new summary.'
    next.components.push({ ...clone(next.components[1]!), id: 'brand-new', label: 'Brand new' })
    state = reducer(state, { type: 'boardOpened', board: next, warnings: [] })
    expect(state.layer?.positions).toEqual({ [first]: { x: 900, y: 700 } })
    expect(state.previousBoard?.revision).toBe(1)
    expect(state.changes?.added.components).toEqual(['brand-new'])
    expect(state.changes?.changed.components).toContain(first)
  })

  describe('changes that wait for the reader', () => {
    const revision = (n: number) => {
      const next = clone(refundBoard())
      next.revision = n
      next.components[0]!.summary = `Summary ${n}.`
      next.components.push({ ...clone(next.components[1]!), id: `added-${n}`, label: `Added ${n}` })
      return next
    }
    /** What a reload does: the layer comes back from its file, and no board is open. */
    const reload = (state: AppState, board: AppState['board']): AppState =>
      reducer(initialState, { type: 'boardOpened', board: board!, layer: readStored(state.layer!), warnings: [] })
    const readStored = (layer: Layer): Layer => {
      const read = readLayer(JSON.parse(serializeLayer(layer)) as unknown)
      if (!read.ok) throw new Error('the layer did not read back')
      return read.layer
    }

    it('measures a board that opens over the stored layer from the board the reader last saw', () => {
      const seen = opened()
      const written = revision(2)
      const state = reload(seen, written)
      expect(state.previousBoard?.revision).toBe(1)
      expect(state.changes?.added.components).toEqual(['added-2'])
      expect(state.changes?.changed.components).toContain(refundBoard().components[0]!.id)
      expect(state.revisionNotice).toBeDefined()
    })

    it('keeps the changes marked across reloads until they are marked seen', () => {
      let state = reducer(opened(), { type: 'boardOpened', board: revision(2), warnings: [] })
      state = reload(state, revision(2))
      state = reload(state, revision(2))
      expect(state.previousBoard?.revision).toBe(1)
      expect(state.changes?.added.components).toEqual(['added-2'])
      state = reducer(state, { type: 'changesDismissed' })
      expect(state.changes).toBeUndefined()
      state = reload(state, revision(2))
      expect(state.changes?.added.components).toEqual([])
      expect(state.revisionNotice).toBeUndefined()
    })

    it('keeps every change since the last seen board when another revision lands before they are seen', () => {
      let state = reducer(opened(), { type: 'boardOpened', board: revision(2), warnings: [] })
      const third = revision(3)
      third.components.push({ ...clone(third.components[1]!), id: 'added-2', label: 'Added 2' })
      state = reducer(state, { type: 'boardOpened', board: third, warnings: [], previous: state.board })
      expect(state.previousBoard?.revision).toBe(1)
      expect(state.changes?.added.components).toEqual(['added-3', 'added-2'])
    })

    it('puts the cards in the same places when the changes open again', () => {
      const first = reducer(opened(), { type: 'boardOpened', board: revision(2), warnings: [] })
      const again = reload(first, revision(2))
      expect(again.layer?.placed).toEqual(first.layer?.placed)
      expect(again.layer?.positions).toEqual(first.layer?.positions)
    })

    it('starts from the board itself when the layer holds no reviewed board', () => {
      const { reviewed: _gone, ...bare } = opened().layer!
      const state = reducer(initialState, { type: 'boardOpened', board: revision(2), layer: bare, warnings: [] })
      expect(state.changes).toBeUndefined()
      expect(state.layer?.reviewed?.revision).toBe(2)
    })

    it('ignores a reviewed board that belongs to another board', () => {
      const other = { ...clone(refundBoard()), id: 'other-board' }
      const state = reducer(initialState, { type: 'boardOpened', board: revision(2), layer: { ...opened().layer!, reviewed: other }, warnings: [] })
      expect(state.changes).toBeUndefined()
    })
  })

  it('takes in the answers of a new revision: adopted items that landed are archived, the rest keep their answer', () => {
    const board = refundBoard()
    const part = board.components[0]!.id
    let state = run(
      opened(),
      { type: 'noteAdded', kind: 'note', text: 'Rename it.', target: { type: 'component', id: part }, id: 'note-aaaaaa', now },
      { type: 'noteAdded', kind: 'question', text: 'Why?', target: { type: 'board' }, id: 'note-bbbbbb', now },
    )
    const next = clone(board)
    next.revision = 2
    next.components[0]!.label = 'Renamed'
    next.responses = {
      respondsTo: 'feedback-aaaaaa',
      items: [
        { feedbackId: 'note-aaaaaa', status: 'adopted', text: 'Renamed.', changed: [part] },
        { feedbackId: 'note-bbbbbb', status: 'answered', text: 'Because.', changed: [] },
      ],
    }
    state = reducer(state, { type: 'boardOpened', board: next, warnings: [], previous: board, now })
    expect(state.layer!.notes.map((n) => n.id)).toEqual(['note-bbbbbb'])
    expect(state.layer!.archive.map((e) => e.item.id)).toEqual(['note-aaaaaa'])
    expect(state.layer!.answers.map((a) => a.id)).toEqual(['note-bbbbbb'])
    // Dismiss is one step of undo.
    const answer = state.layer!.answers[0]!.response
    state = reducer(state, { type: 'itemsArchived', answers: [{ id: 'note-bbbbbb', response: answer }], now })
    expect(state.layer!.notes).toEqual([])
    state = reducer(state, { type: 'undo' })
    expect(state.layer!.notes.map((n) => n.id)).toEqual(['note-bbbbbb'])
  })

  it('starts fresh for a different board', () => {
    const state = opened()
    const other = clone(refundBoard())
    other.id = 'another-board'
    const next = reducer(state, { type: 'boardOpened', board: other, warnings: [] })
    expect(next.layer?.boardId).toBe('another-board')
    expect(next.changes).toBeUndefined()
    expect(next.previousBoard).toBeUndefined()
  })

  it('uses the layer that comes with an export file', () => {
    const board = refundBoard()
    const layer = { ...emptyLayer(board.id), positions: { [board.components[0]!.id]: { x: 5, y: 6 } } }
    const state = reducer(initialState, { type: 'boardOpened', board, layer, warnings: [] })
    expect(state.layer).toEqual({ ...layer, reviewed: board, laidOut: layoutStamp(board) })
  })

  it('keeps the board and layer when a file fails to open', () => {
    const state = opened()
    const next = reducer(state, { type: 'openFailed', fileName: 'bad.json', errors: [{ path: '', message: 'no' }] })
    expect(next.board).toBe(state.board)
    expect(next.layer).toBe(state.layer)
    expect(next.openErrors?.fileName).toBe('bad.json')
    expect(next.openErrors?.omitted).toBeUndefined()
    expect(reducer(state, { type: 'openFailed', fileName: 'bad.json', errors: [], omitted: 7 }).openErrors?.omitted).toBe(7)
    expect(reducer(next, { type: 'dismissErrors' }).openErrors).toBeUndefined()
  })

  it('selects and clears the selection', () => {
    const state = reducer(opened(), { type: 'select', selection: { type: 'component', id: 'x' } })
    expect(state.selection).toEqual({ type: 'component', id: 'x' })
    expect(reducer(state, { type: 'select', selection: undefined }).selection).toBeUndefined()
  })
})

describe('reducer: undo and redo', () => {
  const id = refundBoard().components[0]!.id
  const move = (x: number): Action => ({ type: 'cardsMoved', positions: { [id]: { x, y: 0 } } })
  const box: Mark = { id: 'mark-aaaaaa', createdAt: now.toISOString(), kind: 'rect', x: 0, y: 0, width: 50, height: 50 }

  it('undoes and redoes one drop at a time', () => {
    const start = opened()
    const state = run(start, move(10), move(20))
    const back = reducer(state, { type: 'undo' })
    expect(back.layer?.positions[id]).toEqual({ x: 10, y: 0 })
    const twice = reducer(back, { type: 'undo' })
    expect(twice.layer).toBe(start.layer)
    expect(reducer(twice, { type: 'undo' })).toBe(twice)
    expect(run(twice, { type: 'redo' }, { type: 'redo' }).layer).toBe(state.layer)
  })

  it('drops the redo steps on a new change', () => {
    const state = run(opened(), move(10), move(20), { type: 'undo' }, move(30))
    expect(state.history.future).toEqual([])
    expect(reducer(state, { type: 'redo' })).toBe(state)
  })

  it('records nothing for a change that changes nothing, or for selection and walkthroughs', () => {
    const state = run(opened(), move(10))
    const same = run(state, move(10), { type: 'select', selection: { type: 'component', id } }, { type: 'walkthroughStarted', id: 'approve-and-pay' })
    expect(same.history.past).toHaveLength(1)
  })

  it('keeps at most the history limit', () => {
    let state = opened()
    for (let i = 1; i <= HISTORY_LIMIT + 20; i++) state = reducer(state, move(i))
    expect(state.history.past).toHaveLength(HISTORY_LIMIT)
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) state = reducer(state, { type: 'undo' })
    expect(state.layer?.positions[id]).toEqual({ x: 20, y: 0 })
  })

  it('undoes every kind of layer change', () => {
    const board = refundBoard()
    const [a, b] = board.components
    const rel = board.relationships[0]!
    const other = board.components.find((c) => c.id !== rel.from && c.id !== rel.to)!
    const proposal = { id: 'part-aaaaaa', label: 'Cache', summary: '', x: 0, y: 0, width: 260, height: 150, createdAt: now.toISOString() }
    const actions: Action[] = [
      { type: 'noteAdded', kind: 'note', text: 'Hi', target: { type: 'board' }, id: 'note-aaaaaa', now },
      { type: 'noteEdited', id: 'note-aaaaaa', text: 'Hello', now },
      { type: 'linkAdded', from: a!.id, to: b!.id, label: '', id: 'link-aaaaaa', now },
      { type: 'linkEdited', id: 'link-aaaaaa', change: { label: 'calls' } },
      { type: 'cardResized', id: a!.id, size: { width: 300, height: 200 } },
      { type: 'markAdded', mark: box },
      { type: 'markChanged', id: box.id, mark: { ...box, x: 40 } },
      { type: 'proposalAdded', proposal },
      { type: 'proposalChanged', id: proposal.id, change: { label: 'Queue' } },
      { type: 'reconnected', relationshipId: rel.id, end: 'to', part: other.id, id: 'edit-aaaaaa', now },
      {
        type: 'itemsArchived',
        answers: [{ id: 'note-aaaaaa', response: { respondsTo: 'feedback-aaaaaa', status: 'answered', text: 'Yes.', changed: [] } }],
        now,
      },
      { type: 'archiveRestored', id: 'note-aaaaaa' },
      { type: 'markDeleted', id: box.id },
      { type: 'proposalDeleted', id: proposal.id },
      { type: 'linkDeleted', id: 'link-aaaaaa' },
      { type: 'noteDeleted', id: 'note-aaaaaa' },
    ]
    let state = opened()
    const layers = [state.layer]
    for (const action of actions) {
      const next = reducer(state, action)
      expect(next.layer, action.type).not.toBe(state.layer)
      state = next
      layers.push(state.layer)
    }
    for (let i = actions.length - 1; i >= 0; i--) {
      state = reducer(state, { type: 'undo' })
      expect(state.layer, actions[i]!.type).toBe(layers[i])
    }
  })

  it('selects an item that undo brings back, and drops a selection whose item went away', () => {
    const [a, b] = refundBoard().components
    let state = run(
      opened(),
      { type: 'linkAdded', from: a!.id, to: b!.id, label: '', id: 'link-aaaaaa', now },
      { type: 'select', selection: { type: 'link', id: 'link-aaaaaa' } },
    )
    state = reducer(state, { type: 'undo' })
    expect(state.selection).toBeUndefined()
    state = reducer(state, { type: 'redo' })
    expect(state.selection).toEqual({ type: 'link', id: 'link-aaaaaa' })
    state = run(state, { type: 'select', selection: { type: 'board' } }, { type: 'linkDeleted', id: 'link-aaaaaa' }, { type: 'undo' })
    expect(state.selection).toEqual({ type: 'link', id: 'link-aaaaaa' })
  })

  it('treats a new revision and a send to the agent as barriers', () => {
    const board = clone(refundBoard())
    const sent = { feedbackId: 'feedback-aaaaaa', baseRevision: 1, at: now.toISOString(), items: [] }
    const afterSend = run(opened(), move(10), { type: 'feedbackSent', sent })
    expect(afterSend.layer?.sent).toEqual(sent)
    expect(afterSend.layer?.positions[id]).toEqual({ x: 10, y: 0 })
    expect(reducer(afterSend, { type: 'undo' })).toBe(afterSend)
    board.revision = 2
    const afterRevision = run(opened(), move(10), { type: 'boardOpened', board, warnings: [] })
    expect(afterRevision.history.past).toEqual([])
    expect(afterRevision.layer?.positions[id]).toEqual({ x: 10, y: 0 })
  })
})

describe('reducer: scenarios', () => {
  const playing = (): AppState => reducer(opened(), { type: 'walkthroughStarted', id: 'approve-and-pay' })
  const total = refundBoard().scenarios.find((s) => s.id === 'approve-and-pay')!.steps.length

  it('starts a scenario at its first step', () => {
    expect(playing().walkthrough).toEqual({ id: 'approve-and-pay', step: 0 })
  })

  it('ignores a scenario the board does not have', () => {
    const state = opened()
    expect(reducer(state, { type: 'walkthroughStarted', id: 'nope' })).toBe(state)
    expect(reducer(initialState, { type: 'walkthroughStarted', id: 'approve-and-pay' }).walkthrough).toBeUndefined()
  })

  it('moves to the next and previous step and stops at both ends', () => {
    let state = playing()
    expect(reducer(state, { type: 'walkthroughPrevious' })).toBe(state)
    for (let i = 1; i < total; i++) state = reducer(state, { type: 'walkthroughNext' })
    expect(state.walkthrough?.step).toBe(total - 1)
    expect(reducer(state, { type: 'walkthroughNext' })).toBe(state)
    expect(reducer(state, { type: 'walkthroughPrevious' }).walkthrough?.step).toBe(total - 2)
  })

  it('jumps to a step and clamps the index', () => {
    const state = playing()
    expect(reducer(state, { type: 'walkthroughMoved', index: 2 }).walkthrough?.step).toBe(2)
    expect(reducer(state, { type: 'walkthroughMoved', index: 99 }).walkthrough?.step).toBe(total - 1)
    expect(reducer(state, { type: 'walkthroughMoved', index: -4 })).toBe(state)
  })

  it('does nothing to move when no scenario plays', () => {
    const state = opened()
    expect(reducer(state, { type: 'walkthroughNext' })).toBe(state)
    expect(reducer(state, { type: 'walkthroughMoved', index: 1 })).toBe(state)
  })

  it('stops the scenario', () => {
    expect(reducer(playing(), { type: 'walkthroughStopped' }).walkthrough).toBeUndefined()
  })

  it('stops the scenario when another board opens', () => {
    const other = clone(refundBoard())
    other.id = 'another-board'
    expect(reducer(playing(), { type: 'boardOpened', board: other, warnings: [] }).walkthrough).toBeUndefined()
    expect(reducer(playing(), { type: 'boardOpened', board: refundBoard(), warnings: [] }).walkthrough).toBeUndefined()
  })

  describe('a selected bundle', () => {
    const pairOf = (board: ReturnType<typeof refundBoard>) => bundleGroups(board)[0]!

    it('is kept when the same board is opened again with its pair still there', () => {
      const board = refundBoard()
      const pair = pairOf(board)
      let state = run(opened(), { type: 'select', selection: bundleSelection(pair.a, pair.b) })
      state = reducer(state, { type: 'boardOpened', board: { ...clone(board), revision: board.revision + 1 }, warnings: [] })
      expect(state.selection).toEqual(bundleSelection(pair.a, pair.b))
    })

    it('is keyed by its two ends, not by where it is in the list', () => {
      const pair = pairOf(refundBoard())
      expect(bundleSelection(pair.a, pair.b)).toEqual({ type: 'bundle', id: `${pair.a}|${pair.b}`, a: pair.a, b: pair.b })
    })

    it('is cleared when a reimport leaves nothing between its ends', () => {
      const board = refundBoard()
      const pair = pairOf(board)
      const without = { ...clone(board), revision: board.revision + 1, relationships: board.relationships.filter((r) => !pair.connectionIds.includes(r.id)) }
      let state = run(opened(), { type: 'select', selection: bundleSelection(pair.a, pair.b) })
      state = reducer(state, { type: 'boardOpened', board: without, warnings: [] })
      expect(state.selection).toBeUndefined()
    })

    it('is cleared when the last link between its ends is deleted, and kept while one is left', () => {
      const board = { ...clone(refundBoard()), relationships: [] }
      const [a, b] = [
        board.components.find((c) => c.group !== undefined)!,
        board.components.find((c) => c.group !== undefined && c.group !== board.components[0]?.group)!,
      ]
      let state = reducer(initialState, { type: 'boardOpened', board, warnings: [] })
      state = run(
        state,
        { type: 'linkAdded', from: a.id, to: b.id, label: 'one', id: 'link-aaaaaa', now },
        { type: 'linkAdded', from: b.id, to: a.id, label: 'two', id: 'link-bbbbbb', now },
      )
      const pair = bundleGroups(board, state.layer!.links)[0]!
      expect(pair.count).toBe(2)
      state = run(state, { type: 'select', selection: bundleSelection(pair.a, pair.b) }, { type: 'linkDeleted', id: 'link-aaaaaa' })
      expect(state.selection).toEqual(bundleSelection(pair.a, pair.b))
      state = run(state, { type: 'linkDeleted', id: 'link-bbbbbb' })
      expect(state.selection).toBeUndefined()
    })
  })
})

describe('reducer: a layer that a save merged', () => {
  const [card] = refundBoard().components
  const move = (x: number): Action => ({ type: 'cardsMoved', positions: { [card!.id]: { x, y: 0 } } })
  const add = (id: string, text: string): Action => ({ type: 'noteAdded', kind: 'note', text, target: { type: 'board' }, id, now })
  const edit = (id: string, text: string): Action => ({ type: 'noteEdited', id, text, now })
  const texts = (state: AppState) => state.layer!.notes.map((n) => n.text)
  /** What another window made of this layer. */
  const changed = (layer: Layer, ...notes: Note[]): Layer => ({
    ...layer,
    notes: [...layer.notes.filter((n) => !notes.some((x) => x.id === n.id)), ...notes],
  })
  const noteOf = (id: string, text: string): Note => ({
    id,
    kind: 'note',
    text,
    target: { type: 'board' },
    targetFingerprint: 'f',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  })
  const start = () => run(opened(), add('note-aaaaaa', 'v1'))

  it('gets the notes of the other window, and an undo after it keeps them', () => {
    const state = run(start(), move(10))
    const theirs = changed(state.layer!, noteOf('note-theirs', 'theirs'))
    const merged = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs })
    expect(texts(merged)).toEqual(['v1', 'theirs'])
    expect(merged.history.past).toHaveLength(state.history.past.length)
    const undone = reducer(merged, { type: 'undo' })
    expect(undone.layer!.positions[card!.id]).toBeUndefined()
    expect(texts(undone)).toEqual(['v1', 'theirs'])
    // Only the user's own step is taken back, never the other window's note.
    expect(texts(reducer(undone, { type: 'undo' }))).toEqual(['theirs'])
    expect(texts(run(undone, { type: 'undo' }, { type: 'redo' }, { type: 'redo' }))).toEqual(['v1', 'theirs'])
  })

  it('does not bring back by redo what the other window deleted', () => {
    const state = run(start(), move(10), { type: 'undo' })
    const merged = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: { ...state.layer!, notes: [] } })
    expect(texts(merged)).toEqual([])
    const redone = reducer(merged, { type: 'redo' })
    expect(texts(redone)).toEqual([])
    expect(redone.layer!.positions[card!.id]).toEqual({ x: 10, y: 0 })
  })

  it('keeps the words of this page when both changed one note, also after an undo of something else', () => {
    const base = start()
    const state = run(base, edit('note-aaaaaa', 'v2'), move(10))
    const merged = reducer(state, { type: 'layerMerged', merge, base: base.layer, theirs: changed(base.layer!, noteOf('note-aaaaaa', 'w')) })
    expect(texts(merged)).toEqual(['v2'])
    expect(texts(reducer(merged, { type: 'undo' }))).toEqual(['v2'])
  })

  it('does not write an old text of a note by undo over the words the other window wrote since', () => {
    const state = run(start(), edit('note-aaaaaa', 'v2'))
    const merged = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: changed(state.layer!, noteOf('note-aaaaaa', 'v3')) })
    expect(texts(merged)).toEqual(['v3'])
    expect(texts(reducer(merged, { type: 'undo' }))).toEqual(['v3'])
  })

  it('keeps aside a version whose words an edit of this page replaced while the save ran', () => {
    const base = start()
    const theirs = changed(base.layer!, noteOf('note-aaaaaa', 'w'))
    const state = run(base, edit('note-aaaaaa', 'v2'))
    const merged = reducer(state, { type: 'layerMerged', merge, base: base.layer, theirs })
    expect(texts(merged)).toEqual(['v2'])
    expect(merged.toKeep).toEqual([theirs])
    const other = changed(base.layer!, noteOf('note-aaaaaa', 'x'))
    const twice = reducer(merged, { type: 'layerMerged', merge, base: base.layer, theirs: other })
    expect(twice.toKeep).toEqual([theirs, other])
    // Once the copies are on the disk, nothing waits any more. A version that arrived meanwhile still does.
    expect(reducer(twice, { type: 'copiesKept', layers: [theirs] }).toKeep).toEqual([other])
    const done = reducer(twice, { type: 'copiesKept', layers: [theirs, other] })
    expect(done).not.toHaveProperty('toKeep')
    expect(reducer(done, { type: 'copiesKept', layers: [theirs] })).toBe(done)
  })

  it('keeps nothing aside when the page has every word of it', () => {
    const state = start()
    const merged = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: changed(state.layer!, noteOf('note-theirs', 'theirs')) })
    expect(merged).not.toHaveProperty('toKeep')
  })

  it('keeps its own layer, and theirs aside, when both do not fit in one', () => {
    const many = (prefix: string): Note[] => Array.from({ length: LAYER_LIMITS.notes }, (_, i) => noteOf(`note-${prefix}${i}`, `${prefix} ${i}`))
    const state = { ...opened(), layer: { ...opened().layer!, notes: many('mine') } }
    const theirs = { ...state.layer, notes: many('theirs') }
    const merged = reducer(state, { type: 'layerMerged', merge, base: undefined, theirs })
    expect(merged.layer).toBe(state.layer)
    expect(merged.toKeep).toEqual([theirs])
  })

  it('clears the undo steps when one of them does not fit with the notes of the other window', () => {
    const full = Array.from({ length: LAYER_LIMITS.notes }, (_, i) => noteOf(`note-mine${i}`, `mine ${i}`))
    const before = { ...opened().layer!, notes: full }
    const state: AppState = { ...opened(), layer: { ...before, notes: [] }, history: { past: [before], future: [] } }
    const merged = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: changed(state.layer!, noteOf('note-theirs', 'theirs')) })
    expect(texts(merged)).toEqual(['theirs'])
    // The undo cannot be made without the note of the other window, so it changes nothing, and nothing is left to undo or redo.
    const undone = reducer(merged, { type: 'undo' })
    expect(undone.layer).toBe(merged.layer)
    expect(undone.history).toEqual({ past: [], future: [] })
    expect(reducer(undone, { type: 'redo' }).layer).toBe(merged.layer)
  })

  it('makes a step again for the work of another window only when it is undone or redone', () => {
    let calls = 0
    const counted: typeof merge = (...args) => {
      calls++
      return merge(...args)
    }
    const state = run(start(), ...Array.from({ length: 40 }, (_, i) => move(i + 1)), { type: 'undo' }, { type: 'undo' })
    const first = reducer(state, { type: 'layerMerged', merge: counted, base: state.layer, theirs: changed(state.layer!, noteOf('note-one', 'one')) })
    const second = reducer(first, { type: 'layerMerged', merge: counted, base: first.layer, theirs: changed(first.layer!, noteOf('note-two', 'two')) })
    // At most the present is merged when the work comes in, not each of the 41 steps.
    expect(calls).toBeLessThanOrEqual(2)
    calls = 0
    const undone = reducer(second, { type: 'undo' })
    expect(calls).toBeLessThanOrEqual(2)
    expect(undone.layer!.positions[card!.id]).toEqual({ x: 37, y: 0 })
    expect(texts(undone)).toEqual(['v1', 'one', 'two'])
    const redone = run(undone, { type: 'redo' }, { type: 'redo' }, { type: 'redo' })
    expect(redone.layer!.positions[card!.id]).toEqual({ x: 40, y: 0 })
    expect(texts(redone)).toEqual(['v1', 'one', 'two'])
    // Every step down to the first keeps both notes, and the note of this page goes with the first undo of it.
    const back = run(second, ...Array.from({ length: 41 }, () => ({ type: 'undo' }) as const))
    expect(back.layer!.positions[card!.id]).toBeUndefined()
    expect(texts(back)).toEqual(['one', 'two'])
  })

  it('does not bring back by undo a note of the other window that this page deleted since', () => {
    const state = run(start(), move(10))
    const first = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: changed(state.layer!, noteOf('note-one', 'one')) })
    const deleted = run(first, { type: 'noteDeleted', id: 'note-one' }, move(20))
    expect(texts(run(deleted, { type: 'undo' }))).toEqual(['v1'])
    expect(texts(run(deleted, { type: 'undo' }, { type: 'undo' }))).toEqual(['v1', 'one'])
    // Nor by redo.
    expect(texts(run(first, { type: 'noteDeleted', id: 'note-one' }, { type: 'undo' }, { type: 'redo' }))).toEqual(['v1'])
    // So it is when the oldest steps fall off the end of the history.
    const full = run(start(), ...Array.from({ length: HISTORY_LIMIT }, (_, i) => move(i + 1)))
    const merged = reducer(full, { type: 'layerMerged', merge, base: full.layer, theirs: changed(full.layer!, noteOf('note-one', 'one')) })
    const after = run(merged, { type: 'noteDeleted', id: 'note-one' }, move(500))
    expect(after.history.past).toHaveLength(HISTORY_LIMIT)
    expect(texts(run(after, { type: 'undo' }))).toEqual(['v1'])
    expect(texts(run(after, { type: 'undo' }, { type: 'undo' }))).toEqual(['v1', 'one'])
    expect(texts(run(after, { type: 'undo' }, { type: 'undo' }, { type: 'undo' }))).toEqual(['v1', 'one'])
  })

  it('makes each step again for the work that came in after it, and for no work before it', () => {
    const state = run(start(), move(10))
    const first = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: changed(state.layer!, noteOf('note-one', 'one')) })
    // A step taken after the first work came in already holds it.
    const later = run(first, move(20), edit('note-one', 'one, edited here'))
    const second = reducer(later, { type: 'layerMerged', merge, base: later.layer, theirs: changed(later.layer!, noteOf('note-two', 'two')) })
    const undo = (times: number) => run(second, ...Array.from({ length: times }, () => ({ type: 'undo' }) as const))
    // The edit of the note of the other window is this page's own step, so its undo brings back the words of that window.
    expect(texts(undo(1))).toEqual(['v1', 'one', 'two'])
    expect(undo(1).layer!.positions[card!.id]).toEqual({ x: 20, y: 0 })
    expect(undo(2).layer!.positions[card!.id]).toEqual({ x: 10, y: 0 })
    expect(texts(undo(2))).toEqual(['v1', 'one', 'two'])
    expect(undo(3).layer!.positions[card!.id]).toBeUndefined()
    expect(texts(undo(3))).toEqual(['v1', 'one', 'two'])
    expect(texts(undo(4))).toEqual(['one', 'two'])
    // A new step drops what could be redone, and with it the work that waited for those steps.
    const fresh = run(second, { type: 'undo' }, { type: 'undo' }, add('note-cccccc', 'new'))
    expect(fresh.history.future).toEqual([])
    expect(texts(run(fresh, { type: 'undo' }))).toEqual(['v1', 'one', 'two'])
  })

  it('waits for its copies also when a new revision of the board opens', () => {
    const base = start()
    const theirs = changed(base.layer!, noteOf('note-aaaaaa', 'w'))
    const state = run(base, edit('note-aaaaaa', 'v2'), { type: 'layerMerged', merge, base: base.layer, theirs })
    const next = { ...clone(refundBoard()), revision: 2 }
    expect(reducer(state, { type: 'boardOpened', board: next, warnings: [] }).toKeep).toEqual([theirs])
    expect(reducer(state, { type: 'boardOpened', board: { ...next, id: 'another-board' }, warnings: [] })).not.toHaveProperty('toKeep')
  })

  it('leaves everything that did not change as the same object, so nothing else is drawn again', () => {
    const state = run(start(), move(10), { type: 'linkAdded', from: card!.id, to: refundBoard().components[1]!.id, label: 'l', id: 'link-aaaaaa', now })
    // What comes from a file is another object in every place, with its keys in another order.
    const read = clone({ ...state.layer! })
    const theirs = changed(
      { ...read, notes: read.notes.map((n) => JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(n).toReversed()))) as Note) },
      noteOf('note-theirs', 'theirs'),
    )
    const merged = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs })
    expect(texts(merged)).toEqual(['v1', 'theirs'])
    const { notes, ...rest } = merged.layer!
    for (const [key, value] of Object.entries(rest)) expect(value, key).toBe(state.layer![key as keyof Layer])
    expect(notes[0]).toBe(state.layer!.notes[0])
    // The same holds for an item of a list that another one came before.
    const first = reducer(state, {
      type: 'layerMerged',
      merge,
      base: state.layer,
      theirs: { ...read, notes: [noteOf('note-theirs', 'theirs'), ...read.notes] },
    })
    expect(first.layer!.notes[1]).toBe(state.layer!.notes[0])
  })

  it('is the state it was when the other window wrote the same', () => {
    const state = start()
    expect(reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: clone(state.layer!) })).toBe(state)
  })

  it('drops a selection that the other window deleted', () => {
    const box: Mark = { id: 'mark-aaaaaa', createdAt: now.toISOString(), kind: 'rect', x: 0, y: 0, width: 50, height: 50 }
    const state = run(start(), { type: 'markAdded', mark: box }, { type: 'select', selection: { type: 'mark', id: box.id } })
    const merged = reducer(state, { type: 'layerMerged', merge, base: state.layer, theirs: { ...state.layer!, marks: [] } })
    expect(merged).not.toHaveProperty('selection')
  })

  it('does nothing without a board, or for a layer of another board', () => {
    const state = start()
    expect(reducer(initialState, { type: 'layerMerged', merge, base: undefined, theirs: emptyLayer('refund-approval') })).toBe(initialState)
    expect(reducer(state, { type: 'layerMerged', merge, base: undefined, theirs: emptyLayer('another-board') })).toBe(state)
  })
})

describe('reducer: notices', () => {
  const said = (state: AppState) => state.warnings.map((w) => w.message)
  const say = (message: string): Action => ({ type: 'noticeShown', message })
  const also = (message: string): Action => ({ type: 'noticeShown', message, also: true })

  it('adds a notice to the ones that are shown, once', () => {
    expect(said(run(opened(), say('one'), also('two'), also('two')))).toEqual(['one', 'two'])
    expect(said(run(opened(), also('two'), say('one')))).toEqual(['one'])
  })

  it('keeps a notice that names a copy when a revision of the same board opens, and no other', () => {
    const copy = 'Another window changed the same notes. Its version was kept as kept/copy.0123456789abcdef.json.'
    const state = run(opened(), also('one'), also(copy))
    const board = { ...refundBoard(), revision: 2 }
    const warning = { path: 'components[0]', message: 'of the new revision' }
    expect(said(reducer(state, { type: 'boardOpened', board, warnings: [warning] }))).toEqual(['of the new revision', copy])
    expect(said(reducer(state, { type: 'boardOpened', board: { ...board, id: 'another' }, warnings: [] }))).toEqual([])
  })

  it('takes back one notice, and leaves the others', () => {
    const state = run(opened(), also('one'), also('two'))
    expect(said(reducer(state, { type: 'dismissWarnings', message: 'one' }))).toEqual(['two'])
    expect(reducer(state, { type: 'dismissWarnings', message: 'three' })).toBe(state)
    expect(said(reducer(state, { type: 'dismissWarnings' }))).toEqual([])
  })
})

describe('words typed in a note and not saved', () => {
  const typed = (text: string, start: string) => ({ type: 'noteTyped', id: 'note-aaaaaa', typed: { text, now, start, since: undefined } }) as const
  const texts = (state: AppState) => state.layer!.notes.map((n) => n.text)

  it('go into the note when a revision takes away the part that the note is on, and with it the open field', () => {
    const board = refundBoard()
    const part = board.components[0]!.id
    const state = run(
      opened(),
      { type: 'select', selection: { type: 'component', id: part } },
      { type: 'noteAdded', kind: 'note', text: 'first words', target: { type: 'component', id: part }, id: 'note-aaaaaa', now },
      typed('typed words', 'first words'),
    )
    const next = clone(board)
    next.revision = 2
    next.components = next.components.slice(1)
    next.relationships = next.relationships.filter((r) => r.from !== part && r.to !== part)
    const after = reducer(state, { type: 'boardOpened', board: next, warnings: [], previous: board, now })
    expect(after.selection).toBeUndefined()
    expect(texts(after)).toEqual(['typed words'])
  })

  it('stay in the open field of a note on the board when a revision comes in', () => {
    const state = run(
      opened(),
      { type: 'noteAdded', kind: 'note', text: 'first words', target: { type: 'board' }, id: 'note-aaaaaa', now },
      typed('typed words', 'first words'),
    )
    const next = clone(refundBoard())
    next.revision = 2
    const after = reducer(state, { type: 'boardOpened', board: next, warnings: [], previous: refundBoard(), now })
    expect(texts(after)).toEqual(['first words'])
    expect(after.typed?.['note-aaaaaa']?.text).toBe('typed words')
  })

  it('stay in the folder they were typed in when the board opens with the notes of another folder', () => {
    const state = run(opened(), { type: 'noteAdded', kind: 'note', text: 'first words', target: { type: 'board' }, id: 'note-aaaaaa', now })
    const theirs = { ...state.layer!, notes: state.layer!.notes.map((n) => ({ ...n, text: 'other folder' })) }
    const after = run(state, typed('typed words', 'first words'), { type: 'boardOpened', board: refundBoard(), layer: theirs, warnings: [], now })
    expect(texts(after)).toEqual(['other folder'])
    expect(after.typed).toBeUndefined()
    expect(texts(reducer(after, { type: 'typedSaved' }))).toEqual(['other folder'])
  })

  it('are saved once, and a later change to the note stays', () => {
    const state = run(
      opened(),
      { type: 'noteAdded', kind: 'note', text: 'first words', target: { type: 'board' }, id: 'note-aaaaaa', now },
      typed('typed words', 'first words'),
      { type: 'typedSaved' },
    )
    expect(texts(state)).toEqual(['typed words'])
    expect(state.typed).toBeUndefined()
    const later = run(state, { type: 'noteEdited', id: 'note-aaaaaa', text: 'later words', now }, { type: 'typedSaved' })
    expect(texts(later)).toEqual(['later words'])
  })
})
