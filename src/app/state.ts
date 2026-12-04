import type { Board } from '../board/schema'
import type { BoardProblem } from '../board/validate'
import type { Size, Point } from '../layout/geometry'
import { bundleGroups } from '../canvas/bundles'
import { bundleKey } from '../canvas/bundleWords'
import { diffBoards } from '../layer/diff'
import {
  addLink,
  addMark,
  addNote,
  addProposal,
  archiveItems,
  confirmNote,
  deleteLink,
  deleteMark,
  deleteNote,
  deleteProposal,
  deleteReconnect,
  dropArchived,
  editLink,
  editNote,
  findItem,
  keepAnswer,
  moveCards,
  moveProposals,
  receiveAnswers,
  reconnect,
  recordSent,
  relinkNote,
  resizeCard,
  restoreArchived,
  updateMark,
  updateProposal,
} from '../layer/edits'
import { revisionSummary, summaryTotal, type RevisionSummary } from '../layer/revisionSummary'
import { layoutStamp } from '../layer/fingerprint'
import { KEPT_DIR } from '../workspace/folder'
import type { mergeLayers } from '../layer/merge'
import { dropRemovedPlaces, holdPlaces, placeRevision, tidyLayout, type PlacedRevision } from '../layer/places'
import { share } from '../layer/share'
import { emptyLayer, type Layer, type Mark, type Note, type Proposal, type Response, type Sent, type Target } from '../layer/model'
import { carryOver, emptyHistory, mapSteps, remember, stepBack, stepForward, type History } from './history'

/**
 * What is selected. A bundle is the set of connections between two blocks of the far view. It is keyed by its two ends
 * (`id` is the key of the pair), never by an index, so it holds across layouts and reimports.
 */
export type Selection =
  | { type: 'board' }
  | { type: 'component' | 'relationship' | 'link' | 'mark' | 'proposal'; id: string }
  | { type: 'bundle'; id: string; a: string; b: string }

/** The selection of the bundle between two ends, as `bundleGroups` names them. */
export const bundleSelection = (a: string, b: string): Selection => ({ type: 'bundle', id: bundleKey(a, b), a, b })

/** Why the latest `board.json` was not opened. The board that is open stays as it was. */
export type BoardProblemNotice =
  /** The file is not a valid board. `first` is its first problem. */
  | { kind: 'invalid'; count: number; first: string }
  /** The file is valid, but its revision (`found`) is not higher than the one open. */
  | { kind: 'not-rising'; found: number }

/** What a notice offers besides Dismiss. `dismissed` runs when the user dismisses the notice instead. */
export interface NoticeAction {
  label: string
  run: () => void
  dismissed?: () => void
}

/** A line of the notices: a warning of the board, or a message of the app, which may offer one action. */
export type Notice = BoardProblem & { action?: NoticeAction }

export interface AppState {
  board?: Board
  layer?: Layer
  /** Undo and redo of the layer. */
  history: History
  /** Versions of another window that the layer does not hold all of. Each is kept as a copy before the next save of the layer. */
  toKeep?: readonly Layer[]
  /** The layer as it was when the work of another window last came in. */
  merged?: Layer
  /** The board before the latest re-import of the same board. */
  previousBoard?: Board
  /** What the latest re-import added, removed, and changed. */
  changes?: ReturnType<typeof diffBoards>
  warnings: Notice[]
  openErrors?: { fileName: string; errors: BoardProblem[]; omitted?: number }
  selection?: Selection
  /** The revision had no room for a new part in its group, so the layout was tidied. One undo puts the still layout back. */
  roomMade?: true
  /** What the latest revision did. It stays until the user reviews or dismisses it. */
  revisionNotice?: RevisionSummary
  /** The latest file the agent wrote could not be opened, so this board stays open. */
  boardProblem?: BoardProblemNotice
  /** The walkthrough that is playing, and the step it shows. */
  walkthrough?: { id: string; step: number }
  /** Words typed into the open field of a note and not saved yet, by the ID of the note. */
  typed?: Readonly<Record<string, Typed>>
}

/**
 * Words typed into the field of a note. `start` is what the note said when the field opened, and `since` is `merged` then,
 * so words of another window that they replace can go to a copy first.
 */
export interface Typed {
  text: string
  now: Date
  start: string
  since: Layer | undefined
}

/** Every change to the user layer. Each one is a single step of undo. */
export type LayerAction =
  | { type: 'noteAdded'; kind: Note['kind']; text: string; target: Target; id: string; now: Date }
  | { type: 'noteEdited'; id: string; text: string; now: Date }
  | { type: 'noteDeleted'; id: string }
  | { type: 'noteConfirmed'; id: string; now: Date }
  | { type: 'noteRelinked'; id: string; target: Target; now: Date }
  | { type: 'linkAdded'; from: string; to: string; label: string; id: string; now: Date }
  | { type: 'linkEdited'; id: string; change: { from?: string; to?: string; label?: string } }
  | { type: 'linkDeleted'; id: string }
  /** One drop or one run of arrow keys. Several cards move together when a drop pushes others aside. Proposed parts move too. */
  | { type: 'cardsMoved'; positions: Readonly<Record<string, Point>> }
  /** One resize. `positions` holds the cards it pushed aside, so the whole change is one step of undo. */
  | { type: 'cardResized'; id: string; size: Size; positions?: Readonly<Record<string, Point>> }
  | { type: 'markAdded'; mark: Mark }
  | { type: 'markChanged'; id: string; mark: Mark }
  | { type: 'markDeleted'; id: string }
  | { type: 'proposalAdded'; proposal: Proposal }
  | { type: 'proposalChanged'; id: string; change: Partial<Omit<Proposal, 'id' | 'createdAt'>> }
  | { type: 'proposalDeleted'; id: string }
  | { type: 'reconnected'; relationshipId: string; end: 'from' | 'to'; part: string; id: string; now: Date }
  | { type: 'reconnectDeleted'; id: string }
  | { type: 'itemsArchived'; answers: readonly { id: string; response: Response }[]; now: Date }
  /** The user keeps an item with its answer: both stay, and the answer leaves the review. */
  | { type: 'answerKept'; id: string }
  | { type: 'archiveRestored'; id: string }
  | { type: 'archiveDropped'; id: string }
  /** Lays the board out again, as if it opened for the first time. Marks over a card go with it. */
  | { type: 'layoutTidied' }

export type Action =
  | LayerAction
  | {
      type: 'boardOpened'
      board: Board
      layer?: Layer | undefined
      warnings: BoardProblem[]
      /** The saved version of this board, when it is not the one open now. The changes are measured from it. */
      previous?: Board | undefined
      /** When it opened. Items the agent adopted are archived with this time. */
      now?: Date | undefined
    }
  | { type: 'closed' }
  /** `also` leaves the notices that are shown. Without it they go. */
  | { type: 'noticeShown'; message: string; also?: boolean; action?: NoticeAction }
  /** A save met the layer of another window. `base` is what the page handed to the save, and `theirs` is what the save wrote.
   * `merge` is the merge, which loads with the first folder. */
  | { type: 'layerMerged'; base: Layer | undefined; theirs: Layer; merge: typeof mergeLayers }
  /**
   * The notes of a safety copy come back. `copy` is the layer the server kept, and `base` is the layer the board opened with.
   * `merge` is the merge, which loads with the first folder.
   */
  | { type: 'copyRestored'; base: Layer; copy: Layer; merge: typeof mergeLayers; now: Date }
  /** The user's words are about to replace some of another window, so the layer as it is goes to the copies. */
  | { type: 'presentKept' }
  /** These layers are copies on the disk now. */
  | { type: 'copiesKept'; layers: readonly Layer[] }
  | { type: 'changesDismissed' }
  /** The banner for the latest revision goes. The changes stay for the Review tab. */
  | { type: 'revisionNoticeDismissed' }
  /** The latest file could not be opened, or, with `undefined`, it is no longer a problem. */
  | { type: 'boardProblem'; problem: BoardProblemNotice | undefined }
  /** The feedback was handed to the agent. Nothing before it can be undone. */
  | { type: 'feedbackSent'; sent: Sent }
  | { type: 'undo' }
  | { type: 'redo' }
  /** The words in the field of a note changed. Without `typed`, the field holds nothing new, or closed. */
  | { type: 'noteTyped'; id: string; typed?: Typed }
  /** The typed words of every open note field are saved into their notes, as Save would, before another board opens. */
  | { type: 'typedSaved' }
  | { type: 'openFailed'; fileName: string; errors: BoardProblem[]; /** How many problems the list leaves out, when the check knows. */ omitted?: number }
  | { type: 'dismissErrors' }
  /** Takes every notice away, or the one that says this. */
  | { type: 'dismissWarnings'; message?: string }
  | { type: 'select'; selection: Selection | undefined }
  | { type: 'walkthroughStarted'; id: string }
  | { type: 'walkthroughMoved'; index: number }
  | { type: 'walkthroughNext' }
  | { type: 'walkthroughPrevious' }
  | { type: 'walkthroughStopped' }

export const initialState: AppState = { warnings: [], history: emptyHistory }

type Edit<T extends LayerAction['type']> = (layer: Layer, board: Board, action: Extract<LayerAction, { type: T }>) => Layer

const onBoard = (b: Board, positions: Readonly<Record<string, Point>>) =>
  Object.fromEntries(Object.entries(positions).filter(([id]) => b.components.some((c) => c.id === id)))

const EDITS: { [T in LayerAction['type']]: Edit<T> } = {
  noteAdded: (l, b, a) => addNote(l, b, { kind: a.kind, text: a.text, target: a.target }, a.now, a.id),
  noteEdited: (l, _b, a) => editNote(l, a.id, a.text, a.now),
  noteDeleted: (l, _b, a) => deleteNote(l, a.id),
  noteConfirmed: (l, b, a) => confirmNote(l, b, a.id, a.now),
  noteRelinked: (l, b, a) => relinkNote(l, b, a.id, a.target, a.now),
  linkAdded: (l, b, a) => addLink(l, b, { from: a.from, to: a.to, label: a.label }, a.now, a.id).layer,
  linkEdited: (l, b, a) => editLink(l, b, a.id, a.change).layer,
  linkDeleted: (l, _b, a) => deleteLink(l, a.id),
  cardsMoved: (l, b, a) => moveProposals(moveCards(l, onBoard(b, a.positions)), a.positions),
  cardResized: (l, b, a) => {
    const part = b.components.some((c) => c.id === a.id)
    if (!part && !l.proposals.some((p) => p.id === a.id)) return l
    const sized = part ? resizeCard(l, a.id, a.size) : updateProposal(l, a.id, { width: a.size.width, height: a.size.height })
    const pushed = a.positions ?? {}
    return moveProposals(moveCards(sized, onBoard(b, pushed)), pushed)
  },
  // A mark is stored in board coordinates, so the first one holds the cards where they are drawn.
  markAdded: (l, b, a) => addMark(holdPlaces(l, b), a.mark),
  markChanged: (l, _b, a) => updateMark(l, a.id, () => a.mark),
  markDeleted: (l, _b, a) => deleteMark(l, a.id),
  proposalAdded: (l, b, a) => addProposal(holdPlaces(l, b), a.proposal),
  proposalChanged: (l, _b, a) => updateProposal(l, a.id, a.change),
  proposalDeleted: (l, _b, a) => deleteProposal(l, a.id),
  reconnected: (l, b, a) => reconnect(l, b, { relationshipId: a.relationshipId, end: a.end, part: a.part }, a.now, a.id).layer,
  reconnectDeleted: (l, _b, a) => deleteReconnect(l, a.id),
  itemsArchived: (l, _b, a) => archiveItems(l, a.answers, a.now),
  answerKept: (l, _b, a) => keepAnswer(l, a.id),
  archiveRestored: (l, _b, a) => restoreArchived(l, a.id),
  archiveDropped: (l, _b, a) => dropArchived(l, a.id),
  layoutTidied: (l, b) => tidyLayout(l, b),
}

const isLayerAction = (action: Action): action is LayerAction => Object.hasOwn(EDITS, action.type)

/** A revision seen again before it is marked seen keeps the places of the ghosts of the revisions before it. */
function withGhosts(placed: PlacedRevision, from: Layer, removed: readonly string[]): PlacedRevision {
  const ghosts = Object.fromEntries(removed.flatMap((id) => (from.placed?.[id] ? [[id, from.placed[id]]] : [])))
  return Object.keys(ghosts).length === 0 ? placed : { ...placed, layer: { ...placed.layer, placed: { ...ghosts, ...placed.layer.placed } } }
}

function selectionExists(board: Board, layer: Layer | undefined, selection: Selection | undefined): boolean {
  if (!selection) return false
  switch (selection.type) {
    case 'board':
      return true
    case 'component':
      return board.components.some((c) => c.id === selection.id)
    case 'bundle':
      return bundleGroups(board, layer?.links ?? [], layer?.reconnects ?? [], layer?.proposals ?? []).some((p) => p.a === selection.a && p.b === selection.b)
    case 'relationship':
      return board.relationships.some((r) => r.id === selection.id)
    case 'link':
    case 'mark':
    case 'proposal':
      return layer !== undefined && findItem(layer, selection.id)?.type === selection.type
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
  const before = new Set([...from.links, ...from.marks, ...from.proposals].map((x) => x.id))
  const back = [
    ...to.links.filter((x) => !before.has(x.id)).map((x) => ({ type: 'link' as const, id: x.id })),
    ...to.marks.filter((x) => !before.has(x.id)).map((x) => ({ type: 'mark' as const, id: x.id })),
    ...to.proposals.filter((x) => !before.has(x.id)).map((x) => ({ type: 'proposal' as const, id: x.id })),
  ]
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
  const opened = reducer(initialState, { type: 'boardOpened', board, layer: copy, warnings: [], now })
  if (!opened.layer) return state
  const next = takeMerged(state, { type: 'layerMerged', base, theirs: opened.layer, merge })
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

/**
 * `layer` with the typed words of the notes that `pick` names. Words of another window that they replace are kept as a copy, as
 * Save keeps them.
 */
function typeIn(state: AppState, layer: Layer, pick: (id: string) => boolean): { layer: Layer; toKeep?: readonly Layer[] } {
  let next = layer
  let keep = false
  for (const [id, typed] of Object.entries(state.typed ?? {})) {
    const note = pick(id) ? next.notes.find((n) => n.id === id) : undefined
    if (!note || note.text === typed.text) continue
    if (note.text !== typed.start && state.merged && state.merged !== typed.since) keep = true
    next = editNote(next, id, typed.text, typed.now)
  }
  return keep ? { layer: next, toKeep: [...(state.toKeep ?? []), layer] } : { layer: next }
}

/** Whether the layer holds a note with this ID. */
const hasNote = (layer: Layer, id: string) => layer.notes.some((n) => n.id === id)

export function reducer(state: AppState, action: Action): AppState {
  if (isLayerAction(action)) return edit(state, action)
  switch (action.type) {
    case 'boardOpened': {
      const { board } = action
      const old = action.previous ?? state.board
      const sameBoard = old !== undefined && old.id === board.id
      const keptLayer = sameBoard && state.layer?.boardId === board.id ? state.layer : undefined
      // The agent's answers in this revision go next to the user's items, and adopted items that landed are archived.
      const source = action.layer ?? keptLayer ?? emptyLayer(board.id)
      let received = receiveAnswers(source, board, action.now ?? new Date())
      // Typed words belong to the notes on the page, never to the notes of another folder.
      const ownTyped = !action.layer && keptLayer !== undefined
      // A note that the revision takes away while its field is open goes with the words typed into it, and so does every note
      // when the selection goes, because its field closes.
      const fieldsStay = !state.selection || selectionExists(board, received, state.selection)
      const typedIn = ownTyped ? typeIn(state, source, (id) => !fieldsStay || !hasNote(received, id)) : { layer: source }
      if (typedIn.layer !== source) received = receiveAnswers(typedIn.layer, board, action.now ?? new Date())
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
          ? withGhosts(placeRevision(received, from, board), received, changes.removed.components)
          : moves
            ? { layer: received }
            : // Otherwise no ghost is drawn, so the places of removed parts go.
              { layer: dropRemovedPlaces(received, board) }
      // Until the reader marks the changes seen, the layer keeps the board they are measured from.
      const baseline = moves || changes?.boardChanged ? was : board
      const layer =
        placed.layer.reviewed === baseline && placed.layer.laidOut === stamp ? placed.layer : { ...placed.layer, reviewed: baseline, laidOut: stamp }
      // A new revision is a barrier: undo never reaches back into the version before it. When the layout was tidied to make
      // room for a new part, one undo goes back to the still layout, with that part where it found a place.
      const history = placed.untidied ? remember(emptyHistory, placed.untidied) : emptyHistory
      // A copy that a notice names stays in the folder, and so does what is in it.
      const copies = sameBoard ? state.warnings.filter((w) => w.path === '' && w.message.includes(`${KEPT_DIR}/copy.`)) : []
      const next: AppState = { board, layer, warnings: [...action.warnings, ...copies], history }
      if (placed.untidied) next.roomMade = true
      if (state.layer?.boardId === board.id) {
        if (state.toKeep) next.toKeep = state.toKeep
        if (state.merged) next.merged = state.merged
        if (state.typed && ownTyped) next.typed = state.typed
      }
      if (typedIn.toKeep) next.toKeep = typedIn.toKeep
      if (was && changes) {
        next.previousBoard = was
        next.changes = changes
        const summary = revisionSummary(was, board, received.sent)
        if (summaryTotal(summary) > 0) next.revisionNotice = summary
        if (selectionExists(board, layer, state.selection)) next.selection = state.selection as Selection
      }
      return next
    }
    case 'closed':
      return initialState
    case 'feedbackSent':
      return state.layer ? { ...state, layer: recordSent(state.layer, action.sent), history: emptyHistory } : state
    case 'undo':
    case 'redo': {
      if (!state.layer) return state
      const go = (from: Layer) => (action.type === 'undo' ? stepBack(state.history, from) : stepForward(state.history, from))
      let step = go(state.layer)
      if (!step) return state
      // A step that cannot be made with the work of another window changes nothing, and leaves nothing to undo or redo.
      if (step.layer === state.layer) return { ...state, history: step.history }
      // A note that the step takes away while its field is open keeps the typed words in the step that brings it back.
      const to = step.layer
      const typedIn = typeIn(state, state.layer, (id) => !hasNote(to, id))
      if (typedIn.layer !== state.layer) step = go(typedIn.layer) ?? step
      const next = afterStep({ ...state, layer: step.layer, history: step.history }, state.layer, step.layer)
      return typedIn.toKeep ? { ...next, toKeep: typedIn.toKeep } : next
    }
    case 'noteTyped': {
      const { [action.id]: was, ...others } = state.typed ?? {}
      if (!action.typed && !was) return state
      const typed = action.typed ? { ...others, [action.id]: action.typed } : others
      const { typed: _dropped, ...rest } = state
      return Object.keys(typed).length > 0 ? { ...rest, typed } : rest
    }
    case 'typedSaved': {
      // Words that are saved are not saved again.
      const { typed, ...rest } = state
      const { layer, board } = rest
      if (!layer || !board || !typed) return state
      const typedIn = typeIn(state, layer, () => true)
      if (typedIn.layer === layer) return rest
      const next = withValidSelection({ ...rest, layer: typedIn.layer, history: remember(state.history, layer) })
      return typedIn.toKeep ? { ...next, toKeep: typedIn.toKeep } : next
    }
    case 'noticeShown': {
      const others = action.also ? state.warnings.filter((w) => w.message !== action.message) : []
      const shown: Notice = action.action ? { path: '', message: action.message, action: action.action } : { path: '', message: action.message }
      return { ...state, warnings: [...others, shown] }
    }
    case 'layerMerged':
      return takeMerged(state, action)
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
    case 'changesDismissed': {
      // The ghosts go, so the places they kept go too: they would hold new cards off, and leave Tidy layout work to do.
      // Undo and redo must not bring them back either.
      const { changes: _c, revisionNotice: _n, ...rest } = state
      const board = state.board
      if (!state.layer || !board) return rest
      const clean = (l: Layer): Layer => ({ ...dropRemovedPlaces(l, board), reviewed: board })
      return { ...rest, layer: clean(state.layer), history: mapSteps(state.history, clean) }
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
    case 'openFailed':
      return {
        ...state,
        openErrors: { fileName: action.fileName, errors: action.errors, ...(action.omitted === undefined ? {} : { omitted: action.omitted }) },
      }
    case 'dismissErrors': {
      const { openErrors: _dropped, ...rest } = state
      return rest
    }
    case 'dismissWarnings': {
      const left = action.message === undefined ? [] : state.warnings.filter((w) => w.message !== action.message)
      return left.length === state.warnings.length ? state : { ...state, warnings: left }
    }
    case 'select': {
      const { selection: _dropped, ...rest } = state
      return action.selection ? { ...rest, selection: action.selection } : rest
    }
    case 'walkthroughStarted': {
      if (!state.board?.scenarios.some((s) => s.id === action.id)) return state
      return { ...state, walkthrough: { id: action.id, step: 0 } }
    }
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
