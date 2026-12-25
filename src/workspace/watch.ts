import type { Board } from '../board/schema'
import { parseBoard, type BoardProblem } from '../board/validate'
import type { Layer } from '../layer/model'
import { readLayer } from '../layer/upgrade'
import { FILES, FileTooLargeError, versionOfText, type FileStamp, type FileVersion, type Folder } from './folder'
import type { LayerFileState } from './layerFile'
import type { Place } from './saveLog'

/**
 * Notices new revisions of `.anatomy/board.json` while an agent writes them.
 * A file is read only once it has stayed the same for two checks in a row, so a file caught halfway through a write
 * is never parsed. The second check comes 250 ms after the first. A file that stayed the same and still cannot be opened is reported once through `onProblem`, and the
 * board that is open stays as it was.
 */

export interface WatchState {
  /** The file as it was when it was last read, or when the board was opened. */
  seen?: FileStamp
  /** A changed file, waiting for the next check to show it has stopped changing. */
  pending?: FileStamp
}

const same = (a: FileStamp | undefined, b: FileStamp | undefined) =>
  a !== undefined && b !== undefined && a.lastModified === b.lastModified && a.size === b.size

/** One check. `read` is true when the file changed and then stayed the same since the last check. */
export function observe(state: WatchState, stamp: FileStamp | undefined): { state: WatchState; read: boolean } {
  if (stamp === undefined || same(stamp, state.seen)) return { state: state.seen ? { seen: state.seen } : {}, read: false }
  if (same(stamp, state.pending)) return { state, read: true }
  return { state: { ...(state.seen ? { seen: state.seen } : {}), pending: stamp }, read: false }
}

const POLL_MS = 2000
/** After a look that saw a change, the next look comes this soon, to see whether the file has stopped changing. */
const CONFIRM_MS = 250
/** While the page is hidden the folder is checked this often, so a revision that arrives in the background is still found. */
const HIDDEN_POLL_MS = 10_000

interface Timing {
  intervalMs?: number
  hiddenIntervalMs?: number
  /** How long after a look that saw a change the next look comes. */
  confirmMs?: number
}

/** Why a file the agent wrote was not opened. */
export type WatchProblem =
  /** It is not a valid board, or it is too large to read. */
  | { kind: 'invalid'; errors: BoardProblem[]; /** How many problems the list leaves out, when the check knows. */ omitted?: number }
  /** It is a valid board, but its revision is not higher than the one open. */
  | { kind: 'not-rising'; board: Board }

export interface WatchOptions extends Timing {
  /** The file as it was when the board was opened. */
  seen: FileStamp | undefined
  /** The revision open now. 0 when no board is open. */
  revision: () => number
  /** A valid board with a higher revision. */
  onBoard: (board: Board, warnings: BoardProblem[]) => void
  /** A file that was read and not opened. Called once for each change of the file. */
  onProblem?: (problem: WatchProblem) => void
}

/**
 * Looks at a folder every two seconds while the page is visible, every ten while it is hidden, and at once when the window
 * gains focus or the page becomes visible. A look that saw a change (`changing`) is followed by one 250 ms later. A look that
 * fails is made again by the next one. Returns a stop function.
 */
function keepLooking(look: (stopped: () => boolean) => Promise<void>, changing: () => boolean, options: Timing): () => void {
  let stopped = false
  let busy = false
  let timer: number | undefined

  const tick = async () => {
    if (stopped || busy) return
    busy = true
    try {
      await look(() => stopped)
    } catch {
      // A folder that cannot be read right now is checked again on the next tick.
    } finally {
      busy = false
    }
  }

  const schedule = () => {
    window.clearTimeout(timer)
    if (stopped) return
    const hidden = document.visibilityState === 'hidden'
    const wait = changing() ? (options.confirmMs ?? CONFIRM_MS) : hidden ? (options.hiddenIntervalMs ?? HIDDEN_POLL_MS) : (options.intervalMs ?? POLL_MS)
    timer = window.setTimeout(() => void tick().then(schedule), wait)
  }
  const now = () => {
    void tick().then(schedule)
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') now()
    else schedule()
  }
  schedule()
  window.addEventListener('focus', now)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    stopped = true
    window.clearTimeout(timer)
    window.removeEventListener('focus', now)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

/** Watches the board file. A look that finds it changed and then still reads it. Returns a stop function. */
export function watchBoard(folder: Folder, options: WatchOptions): () => void {
  let state: WatchState = options.seen ? { seen: options.seen } : {}

  const look = async (stopped: () => boolean) => {
    const step = observe(state, await folder.stat(FILES.board))
    state = step.state
    if (!step.read || stopped()) return
    let file
    try {
      file = await folder.read(FILES.board)
    } catch (error) {
      // A board over the size limit is never read. It counts as seen, so it is looked at again only when it changes.
      if (error instanceof FileTooLargeError) {
        if (step.state.pending) state = { seen: step.state.pending }
        options.onProblem?.({ kind: 'invalid', errors: [{ path: '', message: error.message }] })
      }
      throw error
    }
    if (!file || stopped()) return
    state = { seen: file.stamp }
    const parsed = parseBoard(file.text)
    if (!parsed.ok) options.onProblem?.({ kind: 'invalid', errors: parsed.errors, ...(parsed.omitted === undefined ? {} : { omitted: parsed.omitted }) })
    else if (parsed.board.revision > options.revision()) options.onBoard(parsed.board, parsed.warnings)
    else options.onProblem?.({ kind: 'not-rising', board: parsed.board })
  }

  return keepLooking(look, () => state.pending !== undefined, options)
}

/** A layer of the open board that somebody else wrote. */
export interface FoundLayer {
  layer: Layer
  version: FileVersion
  /** The line of the file, when the server told one. */
  line?: string
  /** Where the saves of the windows stood before the file was read. Undefined when the watch was given no log. */
  place?: Place
  /** What the page knew of the file when it was read. Nothing was saved since. */
  known: LayerFileState
}

export interface LayerWatchOptions extends Timing {
  /** The board whose layer it is. */
  board: () => Board | undefined
  /** What the page knows of the file. Undefined while a save runs, and then nothing is looked at. Every save gives a new one. */
  known: () => LayerFileState | undefined
  onLayer: (found: FoundLayer) => void
  /** The file that the page knows of is not there any more. */
  onGone: (known: LayerFileState) => void
  /** The file changed, and holds no layer of the board that the page can take: the layer of another board, or one it cannot read. */
  onForeign?: (known: LayerFileState) => void
  /** Where the saves of the windows stand now. It is asked before every read of the file. */
  place?: () => Place
}

async function layerIn({ text, version }: { text: string; version: FileVersion }, board: Board): Promise<Layer | undefined> {
  // Bytes that are not text, which the rules of the save keep as they are.
  if (text.includes('\ufffd') && (await versionOfText(text)) !== version) return undefined
  try {
    const found = readLayer(JSON.parse(text), board)
    // A layer of a later or an older version, or of another board, is for the rules of the save too, which keep a copy first.
    return found.ok && found.dropped === undefined && found.upgraded === undefined && found.layer.boardId === board.id ? found.layer : undefined
  } catch {
    return undefined
  }
}

/**
 * Watches the layer file of the open board for what another window writes. What this page wrote itself is nothing new, and a
 * file that holds no layer of the board is left to the save. Nothing is handed over that was read before a save ended, since
 * the page may know more by then. Returns a stop function.
 */
export function watchLayer(folder: Folder, options: LayerWatchOptions): () => void {
  let state: WatchState = {}
  let missing = false

  const look = async (stopped: () => boolean) => {
    const known = options.known()
    if (!known) return
    const isOver = () => stopped() || options.known() !== known
    try {
      const stamp = await folder.stat(FILES.layer)
      if (isOver()) return
      if (!stamp) {
        state = {}
        // A file that is being replaced can be missing for one look.
        if (missing) options.onGone(known)
        missing = !missing && known.version !== null
        return
      }
      missing = false
      const step = observe(state, stamp)
      state = step.state
      if (!step.read) return
      const place = options.place?.()
      const file = await folder.read(FILES.layer)
      const board = options.board()
      const changed = file !== undefined && board !== undefined && file.version !== known.version
      const layer = changed ? await layerIn(file, board) : undefined
      if (!file || isOver()) return
      state = { seen: file.stamp }
      if (layer) options.onLayer({ layer, version: file.version, known, ...(file.line === undefined ? {} : { line: file.line }), ...(place ? { place } : {}) })
      else if (changed) options.onForeign?.(known)
    } catch (error) {
      // A file over the size limit is looked at again only when it changes, and any other failure as often as a quiet file.
      const seen = error instanceof FileTooLargeError ? state.pending : state.seen
      state = seen ? { seen } : {}
      missing = false
    }
  }

  return keepLooking(look, () => missing || state.pending !== undefined, options)
}
