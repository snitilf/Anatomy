import type { Board } from '../board/schema'
import type { Point } from '../layout/geometry'
import { bundleGroups } from '../canvas/bundles'
import { bundleKey } from '../canvas/bundleWords'
import { diffBoards } from '../layer/diff'
import {
  addMark,
  addNote,
  archiveItems,
  confirmNote,
  deleteMark,
  deleteNote,
  dropArchived,
  editNote,
  findItem,
  keepAnswer,
  moveCards,
  receiveAnswers,
  recordSent,
  relinkNote,
  resizeCard,
  restoreArchived,
  tidyMarks,
  updateMark,
} from '../layer/edits'
import { adoptedNow, hasChanges, roundApproved, roundCounts } from '../layer/round'
import { layoutStamp } from '../layer/fingerprint'
import { KEPT_DIR } from '../workspace/folder'
import { dropRemovedPlaces, holdPlaces, placeRevision, settleArrows, tidyLayout, type PlacedRevision } from '../layer/places'
import { share } from '../layer/share'
import { emptyLayer, type Layer } from '../layer/model'
import { carryOver, emptyHistory, remember, stepBack, stepForward } from './history'
import { initialState, isThing, type Action, type AppState, type BoardAction, type LayerAction, type Notice, type Selection } from './state'

/**
 * The part of the reducer that works on an open board. It loads with the code of the board (`boardCode`), so the start screen
 * does not carry it. `reducer` in `state.ts` hands every action it does not know to `reduceBoard`.
 */

/** The selection of the bundle between two ends, as `bundleGroups` names them. */
export const bundleSelection = (a: string, b: string): Selection => ({ type: 'bundle', id: bundleKey(a, b), a, b })

/** A notice that names a copy of a file. The copy stays in the folder, and so does what is in it. */
const namesCopy = (w: Notice) => w.path === '' && w.message.includes(`${KEPT_DIR}/copy.`)

type Edit<T extends LayerAction['type']> = (layer: Layer, board: Board, action: Extract<LayerAction, { type: T }>) => Layer

const onBoard = (b: Board, positions: Readonly<Record<string, Point>>) =>
  Object.fromEntries(Object.entries(positions).filter(([id]) => b.components.some((c) => c.id === id)))

const EDITS: { [T in LayerAction['type']]: Edit<T> } = {
  noteAdded: (l, b, a) => addNote(l, b, { kind: a.kind, text: a.text, target: a.target }, a.now, a.id),
  noteEdited: (l, _b, a) => editNote(l, a.id, a.text, a.now),
  noteDeleted: (l, _b, a) => deleteNote(l, a.id),
  noteConfirmed: (l, b, a) => confirmNote(l, b, a.id, a.now),
  noteRelinked: (l, b, a) => relinkNote(l, b, a.id, a.target, a.now),
  cardsMoved: (l, b, a) => settleArrows(moveCards(l, onBoard(b, a.positions)), b),
  cardResized: (l, b, a) => {
    if (!b.components.some((c) => c.id === a.id)) return l
    return settleArrows(moveCards(resizeCard(l, a.id, a.size), onBoard(b, a.positions ?? {})), b)
  },
  // A mark is stored in board coordinates, so the first one holds the cards where they are drawn.
  markAdded: (l, b, a) => addMark(holdPlaces(l, b), a.mark),
  markChanged: (l, _b, a) => updateMark(l, a.id, () => a.mark),
  markTidied: (l, _b, a) => tidyMarks(l, a.lines, a.mark),
  markDeleted: (l, _b, a) => deleteMark(l, a.id),
  itemsArchived: (l, _b, a) => archiveItems(l, a.answers, a.now),
  answerKept: (l, _b, a) => keepAnswer(l, a.id),
  archiveRestored: (l, b, a) => settleArrows(restoreArchived(l, a.id), b),
  archiveDropped: (l, _b, a) => dropArchived(l, a.id),
  layoutTidied: (l, b) => settleArrows(tidyLayout(l, b), b),
}

const isLayerAction = (action: Action): action is LayerAction => Object.hasOwn(EDITS, action.type)

/** A revision seen again before it is marked seen keeps the places of the ghosts of the revisions before it. */
function withGhosts(placed: PlacedRevision, from: Layer, removed: readonly string[]): PlacedRevision {
  const ghosts = Object.fromEntries(removed.flatMap((id) => (from.placed?.[id] ? [[id, from.placed[id]]] : [])))
  return Object.keys(ghosts).length === 0 ? placed : { ...placed, layer: { ...placed.layer, placed: { ...ghosts, ...placed.layer.placed } } }
}

export function selectionExists(board: Board, layer: Layer | undefined, selection: Selection | undefined): boolean {
  if (!selection) return false
  switch (selection.type) {
    case 'board':
      return true
    case 'component':
      return board.components.some((c) => c.id === selection.id)
    // A group with no parts has no box on the map.
    case 'group':
      return board.groups.some((g) => g.id === selection.id) && board.components.some((c) => c.group === selection.id)
    case 'bundle':
      return bundleGroups(board).some((p) => p.a === selection.a && p.b === selection.b)
    case 'relationship':
      return board.relationships.some((r) => r.id === selection.id)
    case 'mark':
      return layer !== undefined && findItem(layer, selection.id)?.type === 'mark'
  }
}

/** Drops a selection that points at something no longer there. The state object stays when nothing changes. */
function withValidSelection(state: AppState): AppState {
  if (!state.board || !state.selection || selectionExists(state.board, state.layer, state.selection)) return state
  const { selection: _dropped, ...rest } = state
  return rest
}

/**
 * After undo or redo, an item that came back is selected, so the user sees what returned.
 * A selection whose item went away is dropped.
 */
function afterStep(state: AppState, from: Layer, to: Layer): AppState {
  const before = new Set(from.marks.map((x) => x.id))
  const back = to.marks.filter((x) => !before.has(x.id)).map((x) => ({ type: 'mark' as const, id: x.id }))
  const only = back.length === 1 ? back[0] : undefined
  return withValidSelection(only ? { ...state, selection: only } : state)
}

function withStep(state: AppState, index: number): AppState {
  const { board, walkthrough } = state
  const total = board?.scenarios.find((s) => s.id === walkthrough?.id)?.steps.length
  if (!walkthrough || total === undefined) return state
  const step = Math.min(Math.max(Math.trunc(index), 0), total - 1)
  return step === walkthrough.step ? state : { ...state, walkthrough: { ...walkthrough, step } }
}

function edit(state: AppState, action: LayerAction): AppState {
  const { board, layer } = state
  if (!board || !layer) return state
  const next = (EDITS[action.type] as Edit<typeof action.type>)(layer, board, action)
  if (next === layer) return state
  return withValidSelection({ ...state, layer: next, history: remember(state.history, layer) })
}

/** When the board the user last approved differs from before (an undo, a redo, another window), the changes are measured from it again. */
function followReviewed(state: AppState, before: Layer | undefined): AppState {
  const { board, layer } = state
  const reviewed = layer?.reviewed
  if (!board || !reviewed || reviewed.id !== board.id) return state
  if (before?.reviewed?.id === reviewed.id && before.reviewed.revision === reviewed.revision) return state
  const { changes: _c, previousBoard: _p, ...rest } = state
  const diff = diffBoards(reviewed, board)
  return hasChanges(diff) ? { ...rest, changes: diff, previousBoard: reviewed } : rest
}

/** Not a step of undo: the user's own steps stay, and each keeps what the other window wrote. */
function takeMerged(state: AppState, { base, theirs, merge }: Extract<Action, { type: 'layerMerged' }>): AppState {
  const { layer } = state
  if (layer?.boardId !== theirs.boardId) return state
  // With no change since the save started, the layer is what the save wrote.
  const merged = layer === base ? { ok: true as const, layer: theirs, keepsTheirs: true } : merge(base, layer, theirs)
  const next: AppState = merged.ok && merged.keepsTheirs ? { ...state } : { ...state, toKeep: [...(state.toKeep ?? []), theirs] }
  if (!merged.ok) return next
  const shared = share(layer, merged.layer)
  // Nothing on the page changes when the other window wrote the same.
  if (shared === layer) return merged.keepsTheirs ? state : next
  next.layer = shared
  next.merged = shared
  next.history = carryOver(state.history, layer, shared, merge)
  return withValidSelection(next)
}

/**
 * The copy opens on the board as layer.json would have: the agent's answers in this revision go next to the items, and its
 * places and the revision the reader last reviewed are carried to this board. It is then merged like the layer of another
 * window, so what the user did not change since the board opened comes from the copy. Not a step of undo.
 */
function takeRestored(state: AppState, { base, copy, merge, now }: Extract<Action, { type: 'copyRestored' }>): AppState {
  const { board } = state
  if (!board || copy.boardId !== board.id) return state
  const opened = reduceBoard(initialState, { type: 'boardOpened', board, layer: copy, warnings: [], now })
  if (!opened.layer) return state
  const next = followReviewed(takeMerged(state, { type: 'layerMerged', base, theirs: opened.layer, merge }), state.layer)
  // The revision the reader last reviewed came with the copy, so the changes since it show now, as they would on an open.
  const reviewed = opened.layer.reviewed
  if (next === state || !reviewed || !next.layer?.reviewed || share(reviewed, next.layer.reviewed) !== reviewed) return next
  const out: AppState = { ...next }
  for (const key of ['changes', 'previousBoard', 'revisionNotice'] as const) delete out[key]
  if (opened.changes) out.changes = opened.changes
  if (opened.previousBoard) out.previousBoard = opened.previousBoard
  if (opened.revisionNotice) out.revisionNotice = opened.revisionNotice
  return out
}

export function reduceBoard(state: AppState, action: BoardAction): AppState {
  if (isLayerAction(action)) return edit(state, action)
  switch (action.type) {
    case 'boardOpened': {
      const { board } = action
      const old = action.previous ?? state.board
      const sameBoard = old !== undefined && old.id === board.id
      const keptLayer = sameBoard && state.layer?.boardId === board.id ? state.layer : undefined
      // The agent's answers in this revision go next to the user's items, and the items they resolve are archived.
      const source = action.layer ?? keptLayer ?? emptyLayer(board.id)
      const received = receiveAnswers(source, board, action.now ?? new Date())
      // The changes are measured from the board the reader last marked seen, which the layer keeps across reloads and restarts.
      const reviewed = received.reviewed?.id === board.id ? received.reviewed : undefined
      const was = reviewed ?? (sameBoard ? old : undefined)
      const changes = was ? diffBoards(was, board) : undefined
      // A revision that adds, removes, or changes parts or connections keeps every card where it was drawn.
      const moves =
        changes !== undefined && [changes.added, changes.removed, changes.changed].some((c) => c.components.length > 0 || c.relationships.length > 0)
      // Places are made once for a revision and saved with the layer, so a later open reuses them and a card the reader placed
      // never moves. In a session they are made from the board that was open. On a cold open they are made from the board the
      // reader last saw, and only for a revision written while the app was closed.
      const stamp = layoutStamp(board)
      const from = sameBoard ? old : reviewed
      const placed =
        moves && received.laidOut !== stamp && from
          ? // Settled on the board before it first, so an arrow to a part that goes away stays where the part had it.
            withGhosts(placeRevision(settleArrows(received, from), from, board), received, changes.removed.components)
          : moves
            ? { layer: received }
            : // Otherwise no ghost is drawn, so the places of removed parts go.
              { layer: dropRemovedPlaces(received, board) }
      // Until the reader approves the round, the layer keeps the board they are measured from. A drawing that left the map is
      // part of the round, also when the revision changed nothing.
      const drawingLeft = adoptedNow(board, received).some((e) => e.type === 'mark')
      const baseline = moves || changes?.boardChanged || drawingLeft ? was : board
      const still = settleArrows(placed.layer, board)
      const layer = still.reviewed === baseline && still.laidOut === stamp ? still : { ...still, reviewed: baseline, laidOut: stamp }
      // A new revision is a barrier: undo never reaches back into the version before it. When the layout was tidied to make
      // room for a new part, one undo goes back to the still layout, with that part where it found a place.
      const history = placed.untidied ? remember(emptyHistory, settleArrows(placed.untidied, board)) : emptyHistory
      // The notice of a copy goes with its board, which `old` does not say: it can be the saved version of the board that
      // opens. An unread one stays over the next board, once. With no board on the page, the start screen has shown it.
      const here = state.board?.id === board.id
      const copies = state.warnings.filter((w) => (here || (w.unread && state.board)) && namesCopy(w)).map(({ unread: _unread, ...w }) => w)
      // A retired field, or an answer that names an unknown part, is for the board tool to say: the reader can do nothing about it.
      const warnings = action.warnings.filter((w) => w.code !== 'retired-field' && w.code !== 'changed-not-on-board')
      const next: AppState = { board, layer, warnings: [...warnings, ...copies], history }
      if (placed.untidied) next.roomMade = true
      if (state.place !== undefined) next.place = state.place
      if (state.layer?.boardId === board.id) {
        if (state.toKeep) next.toKeep = state.toKeep
        if (state.merged) next.merged = state.merged
      }
      if (state.walkOpen !== undefined && state.board?.id === board.id) next.walkOpen = state.walkOpen
      if (was && changes) {
        next.previousBoard = was
        next.changes = changes
        const round = roundCounts(board, layer, changes)
        if (round.answers + round.changes > 0) next.revisionNotice = true
        if (selectionExists(board, layer, state.selection)) next.selection = state.selection as Selection
      }
      return next
    }
    case 'feedbackSent':
      return state.layer ? { ...state, layer: recordSent(state.layer, action.sent), history: emptyHistory } : state
    case 'undo':
    case 'redo': {
      if (!state.layer) return state
      const go = (from: Layer) => (action.type === 'undo' ? stepBack(state.history, from) : stepForward(state.history, from))
      const step = go(state.layer)
      if (!step) return state
      // A step that cannot be made with the work of another window changes nothing, and leaves nothing to undo or redo.
      if (step.layer === state.layer) return { ...state, history: step.history }
      return followReviewed(afterStep({ ...state, layer: step.layer, history: step.history }, state.layer, step.layer), state.layer)
    }
    case 'boardLeft': {
      // Only the notice of a copy outlives its board.
      const late = (w: Notice) => namesCopy(w) && !action.read.includes(w)
      if (!state.warnings.some(late)) return state
      return { ...state, warnings: state.warnings.map((w) => (late(w) ? { ...w, unread: true } : w)) }
    }
    case 'layerMerged':
      return followReviewed(takeMerged(state, action), state.layer)
    case 'copyRestored':
      return takeRestored(state, action)
    case 'presentKept':
      return state.layer ? { ...state, toKeep: [...(state.toKeep ?? []), state.layer] } : state
    case 'copiesKept': {
      const { toKeep = [], ...rest } = state
      const left = toKeep.filter((l) => !action.layers.includes(l))
      if (left.length === toKeep.length) return state
      return left.length > 0 ? { ...rest, toKeep: left } : rest
    }
    case 'roundApproved': {
      const { changes: _c, revisionNotice: _n, ...rest } = state
      const { board, layer } = state
      if (!layer || !board) return rest
      // The ghosts go, so the places they kept go too: they would hold new cards off, and leave Tidy layout work to do.
      const clean = dropRemovedPlaces(layer, board)
      // A second approve of the same round changes nothing, so it is no second step of undo.
      if (clean === layer && roundApproved(board, layer)) return rest
      return { ...rest, layer: { ...clean, reviewed: board }, history: remember(state.history, layer) }
    }
    case 'revisionNoticeDismissed': {
      const { revisionNotice: _dropped, ...rest } = state
      return state.revisionNotice ? rest : state
    }
    case 'boardProblem': {
      if (!state.board) return state
      const same = JSON.stringify(state.boardProblem) === JSON.stringify(action.problem)
      if (same) return state
      const { boardProblem: _dropped, ...rest } = state
      return action.problem ? { ...rest, boardProblem: action.problem } : rest
    }
    case 'select': {
      const { selection: _dropped, walkthrough, ...rest } = state
      return {
        ...rest,
        ...(action.selection ? { selection: action.selection } : {}),
        ...(walkthrough && !action.alone ? { walkthrough } : {}),
      }
    }
    case 'walkthroughStarted': {
      if (!state.board?.scenarios.some((s) => s.id === action.id)) return state
      return { ...state, walkthrough: { id: action.id, step: 0 }, walkOpen: action.id, ...(isThing(state.selection) ? { selection: { type: 'board' } } : {}) }
    }
    case 'walkthroughPicked':
      return { ...state, walkOpen: action.id }
    case 'walkthroughMoved':
      return withStep(state, action.index)
    case 'walkthroughNext':
      return state.walkthrough ? withStep(state, state.walkthrough.step + 1) : state
    case 'walkthroughPrevious':
      return state.walkthrough ? withStep(state, state.walkthrough.step - 1) : state
    case 'walkthroughStopped': {
      if (!state.walkthrough) return state
      const { walkthrough: _dropped, ...rest } = state
      return rest
    }
  }
}
