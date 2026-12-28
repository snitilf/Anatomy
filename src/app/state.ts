import type { Board } from '../board/schema'
import type { BoardProblem } from '../board/validate'
import type { Size, Point } from '../layout/geometry'
import type { diffBoards } from '../layer/diff'
import type { mergeLayers } from '../layer/merge'
import type { Layer, Mark, Note, Response, Sent, Target } from '../layer/model'
import { boardCode } from './boardCode'
import { emptyHistory, type History } from './history'

/**
 * What is selected. A bundle is the set of connections between two blocks of the far view. It is keyed by its two ends
 * (`id` is the key of the pair), never by an index, so it holds across layouts and reimports.
 */
export type Selection =
  | { type: 'board' }
  | { type: 'component' | 'group' | 'relationship' | 'mark'; id: string }
  | { type: 'bundle'; id: string; a: string; b: string }

/** The problems of a file that is not a valid board. `omitted` is how many the list leaves out, when the check knows. */
interface OpenErrors {
  fileName: string
  errors: BoardProblem[]
  omitted?: number
}

/** Why the latest `board.json` was not opened. The board that is open stays as it was. */
export type BoardProblemNotice =
  /** The file is not a valid board. */
  | ({ kind: 'invalid' } & OpenErrors)
  /** The file is valid, but its revision (`found`) is not higher than the one open. */
  | { kind: 'not-rising'; fileName: string; found: number }

/** What a notice offers besides Dismiss. `dismissed` runs when the user dismisses the notice instead. */
export interface NoticeAction {
  label: string
  run: () => void
  dismissed?: () => void
}

/** A line of the notices: a warning of the board, or a message of the app, which may offer one action. */
export type Notice = BoardProblem & {
  action?: NoticeAction
  /** It came up while the page was on its way away from its board, so nobody could read it yet. */
  unread?: true
}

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
  openErrors?: OpenErrors
  selection?: Selection
  /** The revision had no room for a new part in its group, so the layout was tidied. One undo puts the still layout back. */
  roomMade?: true
  /** A revision brought something to review, so the banner shows. It stays until the user reviews or dismisses it. */
  revisionNotice?: true
  /** The latest file the agent wrote could not be opened, so this board stays open. */
  boardProblem?: BoardProblemNotice
  /** The walkthrough that the user is in, and its step. `playingOf` says whether the map shows it. */
  walkthrough?: { id: string; step: number }
  /** The walkthrough that is open in the list of the panel: the one started last or the row picked since. None is the first, null is no row. */
  walkOpen?: string | null
  /** The key of the project folder that is open, or none for the browser. Drafts are kept by it. */
  place?: string
}

/** Every change to the user layer. Each one is a single step of undo. */
export type LayerAction =
  | { type: 'noteAdded'; kind: Note['kind']; text: string; target: Target; id: string; now: Date }
  | { type: 'noteEdited'; id: string; text: string; now: Date }
  | { type: 'noteDeleted'; id: string }
  | { type: 'noteConfirmed'; id: string; now: Date }
  | { type: 'noteRelinked'; id: string; target: Target; now: Date }
  /** One drop or one run of arrow keys. Several cards move together when a drop pushes others aside. */
  | { type: 'cardsMoved'; positions: Readonly<Record<string, Point>> }
  | { type: 'cardResized'; id: string; size: Size; positions?: Readonly<Record<string, Point>> }
  | { type: 'markAdded'; mark: Mark }
  | { type: 'markChanged'; id: string; mark: Mark }
  /** A clean shape takes the place of the lines of the pen that drew it. */
  | { type: 'markTidied'; lines: readonly string[]; mark: Mark }
  | { type: 'markDeleted'; id: string }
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
  /** The board on the page is about to be replaced. `read` are the notices it had when that started: a later one is unread. */
  | { type: 'boardLeft'; read: readonly Notice[] }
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
  | { type: 'roundApproved' }
  /** The banner for the latest revision goes. The changes stay for the notes. */
  | { type: 'revisionNoticeDismissed' }
  /** The latest file could not be opened, or, with `undefined`, it is no longer a problem. */
  | { type: 'boardProblem'; problem: BoardProblemNotice | undefined }
  /** The feedback was handed to the agent. Nothing before it can be undone. */
  | { type: 'feedbackSent'; sent: Sent }
  | { type: 'undo' }
  | { type: 'redo' }
  /** A project folder opened, or, with no place, the browser is where the board is kept again. */
  | { type: 'placeChanged'; place: string | undefined }
  | ({ type: 'openFailed' } & OpenErrors)
  | { type: 'dismissErrors' }
  /** Takes every notice away, or the one that says this. */
  | { type: 'dismissWarnings'; message?: string }
  /** Chosen on the map or in the panel beside it, it puts a walkthrough aside. Chosen anywhere else, it stands `alone`: a walkthrough ends. */
  | { type: 'select'; selection: Selection | undefined; alone?: true }
  | { type: 'walkthroughStarted'; id: string }
  | { type: 'walkthroughPicked'; id: string | null }
  | { type: 'walkthroughMoved'; index: number }
  | { type: 'walkthroughNext' }
  | { type: 'walkthroughPrevious' }
  | { type: 'walkthroughStopped' }

/** Whether a thing is chosen, which the whole board is not. */
export const isThing = (selection: Selection | undefined) => selection !== undefined && selection.type !== 'board'

/**
 * The walkthrough whose step the map shows. The map has one focus: nothing, one chosen thing or one step. A thing that is
 * chosen puts the walkthrough aside, which keeps its place and has no light until nothing is chosen any more.
 */
export const playingOf = (state: { selection?: Selection | undefined; walkthrough?: AppState['walkthrough'] | undefined }) =>
  isThing(state.selection) ? undefined : state.walkthrough

export const initialState: AppState = { warnings: [], history: emptyHistory }

/** What the start screen does with the state: notices, the errors of an open that failed, and the place. The rest needs an open board. */
type StartAction = Extract<Action, { type: 'closed' | 'placeChanged' | 'noticeShown' | 'openFailed' | 'dismissErrors' | 'dismissWarnings' }>
/** Everything that works on an open board. It is the part of the reducer that loads with the code of the board. */
export type BoardAction = Exclude<Action, StartAction>

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    // An unread notice names a copy that stays in the folder, so the start screen shows it.
    case 'closed':
      return {
        ...(state.place === undefined ? initialState : { ...initialState, place: state.place }),
        warnings: state.warnings.filter((w) => w.unread),
      }
    case 'placeChanged': {
      if (state.place === action.place) return state
      const { place: _was, ...rest } = state
      return action.place === undefined ? rest : { ...rest, place: action.place }
    }
    case 'noticeShown': {
      const others = action.also ? state.warnings.filter((w) => w.message !== action.message) : []
      const shown: Notice = action.action ? { path: '', message: action.message, action: action.action } : { path: '', message: action.message }
      return { ...state, warnings: [...others, shown] }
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
    // An open board is in the state only after its code has loaded, so everything else may use it.
    default:
      return boardCode().reduceBoard(state, action)
  }
}
