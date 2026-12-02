import { toast } from 'sonner'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Board } from '../board/schema'
import { parseBoard, type BoardProblem } from '../board/validate'
import { LESSON_IDS } from '../lessons/catalog'
import { makeExport, serializeExport } from '../layer/files'
import { emptyLayer, hasUserWork, serializeLayer, type Layer } from '../layer/model'
import { diffBoards } from '../layer/diff'
import { readLayer } from '../layer/upgrade'
import { openStore, StorageError, type BoardStore, type BoardSummary } from '../workspace/db'
import { detectFolderAccess, FILES, FileTooLargeError, type FileName, type FileStamp, type Folder, type FolderAccess } from '../workspace/folder'
import type { AskPath, BridgeEvents, OpenPath } from '../workspace/bridge'
import { createSaveQueue, type SaveQueue, type SaveStatus } from '../workspace/saveQueue'
import { untilReady } from '../workspace/untilReady'
import { watchBoard } from '../workspace/watch'
import { writeAgentFiles } from './agentFiles'
import { downloadText } from './download'
import { FolderPathDialog } from './FolderPathDialog'
import { openFromText } from './openFile'
import { useAppDispatch, useAppStore, useAppStoreApi } from './store'
import { isExampleBoard } from './examples'
import { unsavedWork, WorkspaceContext, type BoardOrigin, type FileChoice, type FolderStatus, type SaveState, type WorkspaceApi } from './workspaceContext'

/** Where the layer is saved: in this browser, next to the board, or in the repository folder. */
type Sink = { kind: 'browser' } | { kind: 'folder'; folder: Folder }

interface Job {
  sink: Sink
  board: Board
  layer: Layer
}

/** What the page knows about `layer.json` in a folder. */
interface LayerFile {
  /** The text it last read or wrote. Undefined when there was no file. */
  knownText: string | undefined
  /** True after a write that failed. Until one is confirmed, the file may have changed without the page. */
  doubt: boolean
}

/** What was last confirmed as written. The toolbar says "saved" when it matches the state. */
interface Persisted {
  sink: Sink
  board: Board
  json: string
}

const BROWSER: Sink = { kind: 'browser' }

/** Said once when the server of the folder bridge stops answering. It goes by itself when the server is back. */
const STOPPED_NOTICE = 'Anatomy stopped. Start it again and keep this page open.'

/** Said once when a save found another version of the layer file in the folder. */
const CHANGED_NOTICE = `${FILES.layer} changed on disk. The other version is in ${FILES.layerBackup}.`

/** Passes on what the bridge says about its server. The access that speaks is made before the page can listen. */
function bridgeNews(): BridgeEvents & { listen: (to: BridgeEvents) => () => void } {
  let listener: BridgeEvents | undefined
  return {
    stopped: () => listener?.stopped(),
    back: () => listener?.back(),
    listen(to) {
      listener = to
      return () => {
        if (listener === to) listener = undefined
      }
    },
  }
}

/** A question about a folder path that is waiting for the user. */
interface PathAsk {
  open: OpenPath
  resolve: (folder: Folder | undefined) => void
}

type Stored = { ok: true; board: Board; layer: Layer | undefined; warnings: BoardProblem[]; layerProblem: boolean } | { ok: false }

/** Stored data is untrusted. It is checked here before the app uses any of it. */
function checkStored(raw: { board: unknown; layer: unknown } | undefined): Stored {
  if (!raw) return { ok: false }
  const parsed = parseBoard(JSON.stringify(raw.board), { knownLessons: LESSON_IDS })
  if (!parsed.ok) return { ok: false }
  let layer: Layer | undefined
  let layerProblem = false
  if (raw.layer !== undefined) {
    const result = readLayer(raw.layer, parsed.board)
    if (result.ok && result.layer.boardId === parsed.board.id) layer = result.layer
    else layerProblem = true
  }
  return { ok: true, board: parsed.board, layer, warnings: parsed.warnings, layerProblem }
}

function stamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

function asStorageError(error: unknown): StorageError {
  return error instanceof StorageError ? error : new StorageError('failed', 'Could not use browser storage.', { cause: error })
}

/**
 * Reads the user layer from the folder. A file that cannot be used is kept as a backup and an empty layer starts. A file
 * from a later version opens without the fields this version does not know, and the whole file is kept as a backup, since
 * the next save leaves those fields out.
 */
async function readFolderLayer(folder: Folder, board: Board): Promise<{ layer: Layer; text: string | undefined; backedUp: boolean; keptNewer?: boolean }> {
  const file = await folder.read(FILES.layer)
  if (!file) return { layer: emptyLayer(board.id), text: undefined, backedUp: false }
  let result
  try {
    result = readLayer(JSON.parse(file.text), board)
  } catch {
    result = undefined
  }
  if (result?.ok && result.layer.boardId === board.id) {
    if (!result.dropped) return { layer: result.layer, text: file.text, backedUp: false }
    await folder.write(FILES.layerBackup, file.text)
    return { layer: result.layer, text: file.text, backedUp: false, keptNewer: true }
  }
  await folder.write(FILES.layerBackup, file.text)
  return { layer: emptyLayer(board.id), text: file.text, backedUp: true }
}

/**
 * Keeps the layer file of a folder as a backup when it is not the text the page knows, because somebody else wrote it while
 * the page could not save. True when it did. Rejects when the file cannot be read or kept, so the save that follows waits.
 */
async function keepChanged(folder: Folder, known: LayerFile): Promise<boolean> {
  try {
    const found = await folder.read(FILES.layer)
    if (!found || found.text === known.knownText) return false
    await folder.write(FILES.layerBackup, found.text)
    known.knownText = found.text
    return true
  } catch (error) {
    throw error instanceof StorageError ? error : new StorageError('folder', 'Anatomy could not write to the folder.', { cause: error })
  }
}

/**
 * Writes one file into a folder's `.anatomy`. `onlyIfMissing` leaves any existing file alone, and `keep` leaves an
 * existing file alone when it returns true. A file too large to be one of Anatomy's is somebody else's, so it is kept
 * without being read. False when the write failed.
 */
async function writeKept(folder: Folder, file: FileName, text: string, options: Parameters<WorkspaceApi['writeFolderFile']>[2] = {}): Promise<boolean> {
  try {
    if (options.onlyIfMissing && (await folder.stat(file)) !== undefined) return true
    if (options.keep) {
      const existing = await folder.read(file).catch((error: unknown) => {
        if (error instanceof FileTooLargeError) return { text: '', stamp: undefined, large: true as const }
        throw error
      })
      if (existing && ('large' in existing || options.keep(existing.text))) return true
    }
    await folder.write(file, text)
    return true
  } catch {
    return false
  }
}

/**
 * Brings the agent files in a folder that was just opened up to date: missing ones are written and Anatomy's own are
 * refreshed. It runs only with write permission, never throws, and the open does not wait for it.
 */
function refreshAgentFiles(folder: Folder): void {
  void (async () => {
    try {
      if ((await folder.permission(false)) !== 'granted') return
      await writeAgentFiles((file, text, options) => writeKept(folder, file, text, options))
    } catch {
      // The files are a convenience. A failure here must not touch the board that is open.
    }
  })()
}

/**
 * Connects the app state to where the work lives: a repository folder (its `.anatomy` files), or this browser.
 * It restores what was open last time, saves every change after a short pause, watches the folder for new revisions,
 * and decides what happens when a file meets saved work. The reducer stays pure. Everything that waits lives here.
 */
export function WorkspaceProvider({ children, folderAccess }: { children: ReactNode; folderAccess?: FolderAccess | undefined }) {
  const appStore = useAppStoreApi()
  const dispatch = useAppDispatch()
  const board = useAppStore((s) => s.board)
  const layer = useAppStore((s) => s.layer)
  const [phase, setPhase] = useState<'starting' | 'ready' | 'unavailable'>('starting')
  const [unavailable, setUnavailable] = useState<StorageError | undefined>()
  const [saved, setSaved] = useState<readonly BoardSummary[]>([])
  const [queueStatus, setQueueStatus] = useState<SaveStatus>('idle')
  const [persisted, setPersisted] = useState<Persisted | undefined>()
  const [deleting, setDeleting] = useState<BoardSummary | undefined>()
  const [choice, setChoice] = useState<FileChoice | undefined>()
  const [sink, setSink] = useState<Sink>(BROWSER)
  const [folder, setFolder] = useState<{ folder: Folder; state: FolderStatus['state'] } | undefined>()
  const [origin, setOrigin] = useState<BoardOrigin | undefined>()

  const storeRef = useRef<BoardStore | undefined>(undefined)
  const persistedRef = useRef<Persisted | undefined>(undefined)
  /** The layer most recently handed to the save queue. It may not be written yet. */
  const scheduledRef = useRef<Persisted | undefined>(undefined)
  /** What each folder that work is saved in holds in `layer.json`, as far as the page knows. */
  const layerFiles = useRef(new WeakMap<Sink, LayerFile>())
  const stopWatching = useRef<() => void>(() => {})
  const savedRef = useRef<readonly BoardSummary[]>(saved)
  const sinkRef = useRef<Sink>(sink)
  /** Counts every change of what is open, so a slow read that finishes late is dropped. */
  const generation = useRef(0)
  const [pathAsk, setPathAsk] = useState<PathAsk | undefined>()
  /** Shows the dialog where the user types a folder path. */
  const askPath = useCallback<AskPath>((open) => new Promise((resolve) => setPathAsk({ open, resolve })), [])
  const [stopped, setStopped] = useState(false)
  const [{ access, server }] = useState(() => {
    const server = bridgeNews()
    return { server, access: folderAccess ?? detectFolderAccess(askPath, window, document, server) }
  })
  const openFolderLater = useRef<(folder: Folder) => Promise<void>>(async () => {})

  useEffect(() => {
    savedRef.current = saved
  })

  const layerJson = useMemo(() => (layer ? JSON.stringify(layer) : ''), [layer])

  const notice = useCallback((message: string) => dispatch({ type: 'noticeShown', message }), [dispatch])

  const markPersisted = useCallback((value: Persisted | undefined) => {
    persistedRef.current = value
    setPersisted(value)
  }, [])

  const refreshList = useCallback(async () => {
    const store = storeRef.current
    if (!store) return
    try {
      const list = await store.listBoards()
      if (storeRef.current === store) setSaved(list)
    } catch {
      // The list is a convenience. A failed read keeps the old one.
    }
  }, [])

  const write = useCallback(
    async (job: Job) => {
      if (job.sink.kind === 'folder') {
        const { folder } = job.sink
        const file = layerFiles.current.get(job.sink) ?? { knownText: undefined, doubt: false }
        layerFiles.current.set(job.sink, file)
        if (file.doubt && (await keepChanged(folder, file))) notice(CHANGED_NOTICE)
        const text = serializeLayer(job.layer)
        try {
          await folder.write(FILES.layer, text)
        } catch (error) {
          file.doubt = true
          throw error
        }
        file.knownText = text
        file.doubt = false
      } else {
        const store = storeRef.current
        if (!store) throw new StorageError('unavailable', 'This browser does not allow local storage here.')
        const done = persistedRef.current
        if (done?.sink !== job.sink || done.board !== job.board) {
          await store.saveBoard(job.board)
          await store.setLastOpened({ mode: 'file', boardId: job.board.id })
        }
        await store.saveLayer(job.layer)
      }
      // The write is confirmed. Only now does the toolbar say "saved".
      persistedRef.current = { sink: job.sink, board: job.board, json: JSON.stringify(job.layer) }
      setPersisted(persistedRef.current)
      if (job.sink.kind === 'browser') void refreshList()
    },
    [notice, refreshList],
  )
  const queueRef = useRef<SaveQueue<Job> | undefined>(undefined)
  useEffect(() => {
    const queue = createSaveQueue<Job>(write)
    queueRef.current = queue
    const off = queue.onStatus(setQueueStatus)
    return () => {
      off()
      void queue.flush()
    }
  }, [write])

  const switchSink = useCallback((next: Sink) => {
    sinkRef.current = next
    setSink(next)
  }, [])

  const stopWatch = useCallback(() => {
    stopWatching.current()
    stopWatching.current = () => {}
  }, [])

  const leaveFolder = useCallback(() => {
    stopWatch()
    setFolder(undefined)
    if (sinkRef.current.kind === 'folder') switchSink(BROWSER)
  }, [stopWatch, switchSink])

  /** Opens a board from this browser's storage. */
  const openStored = useCallback(
    async (id: string, options: { quiet?: boolean } = {}) => {
      const store = storeRef.current
      if (!store) return
      const gen = ++generation.current
      let raw
      try {
        raw = await store.loadBoard(id)
      } catch (error) {
        if (gen === generation.current && !options.quiet) notice(`That board could not be read from this browser. ${asStorageError(error).message}`)
        return
      }
      if (gen !== generation.current) return
      const stored = checkStored(raw)
      if (!stored.ok) {
        if (raw !== undefined || !options.quiet) {
          notice(`The board "${id}" saved in this browser could not be read, so it was not opened. Open its file again to replace it.`)
        }
        return
      }
      if (stored.layerProblem) {
        notice(
          `The notes saved in this browser for "${stored.board.title}" could not be read, so the board was not opened. Open its file again to replace them.`,
        )
        return
      }
      const layer = stored.layer ?? emptyLayer(stored.board.id)
      leaveFolder()
      // The stored board is already saved. Only the choice of what was opened last is new.
      markPersisted({ sink: BROWSER, board: stored.board, json: JSON.stringify(layer) })
      setOrigin(isExampleBoard(stored.board.id) ? 'example' : 'file')
      void store.setLastOpened({ mode: 'file', boardId: stored.board.id }).catch(() => {})
      dispatch({ type: 'boardOpened', board: stored.board, layer, warnings: stored.warnings, now: new Date() })
    },
    [dispatch, leaveFolder, markPersisted, notice],
  )

  /** Opens the board in a repository folder, reads the layer next to it, and starts watching for new revisions. */
  const openFolderNow = useCallback(
    async (target: Folder): Promise<void> => {
      const gen = ++generation.current
      await queueRef.current?.flush()
      if (gen !== generation.current) return
      let file: { text: string; stamp: FileStamp } | undefined
      let tooLarge: FileTooLargeError | undefined
      try {
        file = await target.read(FILES.board)
      } catch (error) {
        if (error instanceof FileTooLargeError) tooLarge = error
        else {
          if (gen === generation.current) notice(`Anatomy could not read the folder ${target.name}.`)
          return
        }
      }
      if (gen !== generation.current) return
      // The folder becomes the place work is saved only once it is settled what opens, in the same step as the dispatch.
      // Until then the board that is open keeps its own place, so its layer is never written into this folder.
      const settle = () => {
        stopWatch()
        void access?.remember(target).catch(() => {})
        void storeRef.current?.setLastOpened({ mode: 'folder' }).catch(() => {})
        switchSink({ kind: 'folder', folder: target })
        markPersisted(undefined)
      }

      const watch = (seen: FileStamp | undefined) => {
        stopWatching.current = watchBoard(target, {
          seen,
          knownLessons: LESSON_IDS,
          revision: () => appStore.getState().board?.revision ?? 0,
          onBoard: (next, warnings) => {
            const open = appStore.getState().board
            // A new revision of the open board goes through the update review. Anything else opens like the folder itself.
            if (open?.id === next.id) dispatch({ type: 'boardOpened', board: next, warnings, previous: open, now: new Date() })
            else void openFolderLater.current(target)
          },
          onProblem: (problem) => {
            const open = appStore.getState().board
            if (!open) return
            if (problem.kind === 'invalid') {
              const first = problem.errors[0]
              dispatch({
                type: 'boardProblem',
                problem: {
                  kind: 'invalid',
                  count: problem.errors.length,
                  first: first ? (first.path ? `${first.path}: ${first.message}` : first.message) : '',
                },
              })
              return
            }
            // A file that is the board that is open, written again, is no problem. One with other words and the same number is.
            const differs =
              problem.board.id === open.id &&
              (() => {
                const d = diffBoards(open, problem.board)
                return d.boardChanged || [d.added, d.removed, d.changed].some((c) => c.components.length + c.relationships.length > 0)
              })()
            dispatch({ type: 'boardProblem', problem: differs ? { kind: 'not-rising', found: problem.board.revision } : undefined })
          },
        })
      }

      if (tooLarge) {
        // The folder opened, but the board in it is too large to read. It is reported the way a bad board is.
        settle()
        setFolder({ folder: target, state: 'open' })
        dispatch({ type: 'closed' })
        dispatch({ type: 'openFailed', fileName: `${target.name}/.anatomy/${FILES.board}`, errors: [{ path: '', message: tooLarge.message }] })
        watch(undefined)
        refreshAgentFiles(target)
        return
      }
      if (!file) {
        settle()
        setFolder({ folder: target, state: 'missing' })
        dispatch({ type: 'closed' })
        watch(undefined)
        return
      }
      const parsed = parseBoard(file.text, { knownLessons: LESSON_IDS })
      if (!parsed.ok) {
        settle()
        setFolder({ folder: target, state: 'open' })
        dispatch({ type: 'closed' })
        dispatch({
          type: 'openFailed',
          fileName: `${target.name}/.anatomy/${FILES.board}`,
          errors: parsed.errors,
          ...(parsed.omitted === undefined ? {} : { omitted: parsed.omitted }),
        })
        watch(file.stamp)
        refreshAgentFiles(target)
        return
      }
      let found
      try {
        found = await readFolderLayer(target, parsed.board)
      } catch {
        found = undefined
      }
      if (gen !== generation.current) return
      if (!found) {
        notice(`Anatomy could not read ${FILES.layer} in ${target.name}, so the board was not opened.`)
        return
      }
      settle()
      layerFiles.current.set(sinkRef.current, { knownText: found.text, doubt: false })
      setFolder({ folder: target, state: 'open' })
      setOrigin('folder')
      markPersisted({ sink: sinkRef.current, board: parsed.board, json: JSON.stringify(found.layer) })
      dispatch({ type: 'boardOpened', board: parsed.board, layer: found.layer, warnings: parsed.warnings, now: new Date() })
      if (found.backedUp) notice(`${FILES.layer} could not be read, so it was kept as ${FILES.layerBackup} and a new one starts.`)
      if (found.keptNewer) notice(`Some saved work from a newer version of Anatomy was kept in ${FILES.layerBackup}.`)
      watch(file.stamp)
      refreshAgentFiles(target)
    },
    [access, appStore, dispatch, markPersisted, notice, stopWatch, switchSink],
  )

  useEffect(() => {
    openFolderLater.current = openFolderNow
  }, [openFolderNow])

  const shutdown = useCallback(() => {
    generation.current++
    stopWatch()
    storeRef.current?.close()
    storeRef.current = undefined
  }, [stopWatch])

  // Connect once. A second run (React strict mode) closes the first connection and opens its own.
  useEffect(() => {
    let live = true
    void (async () => {
      let store: BoardStore
      try {
        store = await openStore()
      } catch (error) {
        if (!live) return
        setUnavailable(asStorageError(error))
        setPhase('unavailable')
        return
      }
      if (!live) {
        store.close()
        return
      }
      storeRef.current = store
      setPhase('ready')
      // A folder opened while storage was starting could not be remembered yet.
      const early = sinkRef.current
      if (early.kind === 'folder') {
        void access?.remember(early.folder).catch(() => {})
        void store.setLastOpened({ mode: 'folder' }).catch(() => {})
      }
      await refreshList()
      let last
      try {
        last = await store.getLastOpened()
      } catch {
        return
      }
      // A board the user opened while storage was starting wins over the last one.
      if (!live || last === undefined || appStore.getState().board !== undefined || sinkRef.current.kind === 'folder') return
      if (last.mode === 'file') {
        await openStored(last.boardId, { quiet: true })
        return
      }
      const remembered = await access?.recall().catch(() => undefined)
      if (!remembered || !live) return
      const permission = await remembered.permission(false).catch(() => 'denied' as const)
      if (!live) return
      if (permission === 'granted') await openFolderNow(remembered)
      else setFolder({ folder: remembered, state: 'reopen' })
    })()
    return () => {
      live = false
      shutdown()
    }
  }, [access, appStore, openFolderNow, openStored, refreshList, shutdown])

  // Save after every change to the board or the layer.
  useEffect(() => {
    const queue = queueRef.current
    if (!board || !layer || !queue) return
    if (sink.kind === 'browser' && phase !== 'ready') return
    const done = persistedRef.current
    // The folder's board is the agent's file, so only the layer counts there.
    const same = (p: Persisted | undefined): p is Persisted => p?.sink === sink && (sink.kind === 'folder' || p.board === board)
    const sameBoard = same(done)
    // Compared with what is waiting to be written, not only with what was written: an undo and a quick redo bring
    // back the written layer while the undone one still waits, and that one must not be the last write.
    const waiting = scheduledRef.current
    if (sameBoard && (same(waiting) ? waiting.json : done.json) === layerJson) return
    if (sameBoard) {
      scheduledRef.current = { sink, board, json: layerJson }
      queue.schedule({ sink, board, layer })
      return
    }
    scheduledRef.current = undefined
    // A new board, a new version, or a new place: write it now, after anything still waiting for the old one.
    void queue.flush().then(() => {
      const s = appStore.getState()
      if (s.board && s.layer && sinkRef.current === sink) {
        queue.schedule({ sink, board: s.board, layer: s.layer })
        void queue.flush()
      }
    })
  }, [appStore, board, layer, layerJson, phase, sink])

  // Write what is waiting when the page is hidden or closed.
  useEffect(() => {
    const flush = () => void queueRef.current?.flush()
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', flush)
    }
  }, [])

  const openFolder = useCallback(() => {
    if (!access) return
    void access
      .pick()
      .then((picked) => (picked ? openFolderNow(picked) : undefined))
      .catch(() => notice('Anatomy could not open that folder.'))
  }, [access, notice, openFolderNow])

  const reopenFolder = useCallback(() => {
    const remembered = folder?.folder
    if (!remembered) return
    void remembered
      .permission(true)
      .then((permission) => (permission === 'granted' ? openFolderNow(remembered) : undefined))
      .catch(() => notice(`Anatomy could not open ${remembered.name}.`))
  }, [folder, notice, openFolderNow])

  const writeFolderFile = useCallback<WorkspaceApi['writeFolderFile']>(
    async (file, text, options = {}) => {
      if (!folder || folder.state === 'reopen') return false
      return writeKept(folder.folder, file, text, options)
    },
    [folder],
  )

  const openText = useCallback(
    (fileName: string, text: string, from: Exclude<BoardOrigin, 'folder'> = 'file') => {
      const action = openFromText(fileName, text)
      if (action.type !== 'boardOpened') {
        dispatch(action)
        return
      }
      generation.current++
      leaveFolder()
      setOrigin(from)
      const id = action.board.id
      const current = appStore.getState()
      const open = current.board?.id === id && current.board && current.layer ? { board: current.board, layer: current.layer } : undefined
      const known = open !== undefined || savedRef.current.some((b) => b.id === id)
      const store = storeRef.current
      if (!known || !store) {
        dispatch(action)
        return
      }

      const decide = (existing: { board: Board; layer: Layer | undefined } | undefined) => {
        // A bare board keeps the notes already here and shows what changed.
        if (!action.layer) {
          dispatch({ ...action, layer: existing?.layer, previous: existing?.board })
          return
        }
        if (existing?.layer && hasUserWork(existing.layer) && JSON.stringify(existing.layer) !== JSON.stringify(action.layer)) {
          setChoice({ title: action.board.title, file: action, existing: { board: existing.board, layer: existing.layer } })
          return
        }
        dispatch(existing ? { ...action, previous: existing.board } : action)
      }

      if (open) {
        decide(open)
        return
      }
      const gen = generation.current
      void store
        .loadBoard(id)
        .then((raw) => {
          if (gen !== generation.current) return
          const stored = checkStored(raw)
          if (stored.ok) {
            decide({ board: stored.board, layer: stored.layer })
          } else {
            if (raw !== undefined) notice(`What this browser had saved for "${id}" could not be read, so the file opened without it.`)
            dispatch(action)
          }
        })
        .catch(() => {
          if (gen === generation.current) dispatch(action)
        })
    },
    [appStore, dispatch, leaveFolder, notice],
  )

  const resolveChoice = useCallback(
    (use: 'file' | 'browser' | undefined) => {
      const pending = choice
      setChoice(undefined)
      if (!pending || use === undefined) return
      const layer = use === 'file' ? pending.file.layer : pending.existing.layer
      dispatch({ ...pending.file, layer, previous: pending.existing.board })
    },
    [choice, dispatch],
  )

  const openSaved = useCallback((id: string) => void openStored(id), [openStored])

  const confirmDelete = useCallback(() => {
    const target = deleting
    setDeleting(undefined)
    const store = storeRef.current
    if (!target || !store) return
    const state = appStore.getState()
    if (state.board?.id === target.id && sinkRef.current.kind === 'browser') {
      queueRef.current?.cancel()
      markPersisted(undefined)
      dispatch({ type: 'closed' })
    }
    void store
      .deleteBoard(target.id)
      .then(refreshList)
      .catch((error: unknown) => notice(`The board could not be deleted. ${asStorageError(error).message}`))
  }, [appStore, deleting, dispatch, markPersisted, notice, refreshList])

  const exportNow = useCallback(() => {
    const { board: b, layer: l } = appStore.getState()
    if (!b || !l) return
    try {
      const now = new Date()
      downloadText(`anatomy-${b.id}-${stamp(now)}.json`, serializeExport(makeExport(b, l, now)))
      toast('Downloaded')
    } catch {
      notice('The export file could not be made. Try again.')
    }
  }, [appStore, notice])

  // The serializer loads on first use, so it stays out of the first load.
  const exportSvg = useCallback(() => {
    const { board: b, layer: l } = appStore.getState()
    if (!b || !l) return
    import('../export/saveSvg')
      .then((m) => m.saveBoardSvg(b, l))
      .then(() => toast('Downloaded'))
      .catch(() => notice('The SVG file could not be made. Try again.'))
  }, [appStore, notice])

  const retrySave = useCallback(async () => {
    const queue = queueRef.current
    if (!queue) return false
    // Only a write that ran and was confirmed counts: with nothing kept to write, nothing was saved.
    let saved = false
    const off = queue.onStatus((status) => {
      saved = status === 'saved'
    })
    try {
      await queue.retry()
    } finally {
      off()
    }
    return saved
  }, [])

  // The bridge tells the page once that its server stopped, and once that it is back. The notice says it where the user is
  // looking, whatever failed first.
  useEffect(
    () =>
      server.listen({
        stopped: () => {
          setStopped(true)
          notice(STOPPED_NOTICE)
        },
        back: () => {
          setStopped(false)
          const { warnings } = appStore.getState()
          if (warnings.length === 1 && warnings[0]?.message === STOPPED_NOTICE) dispatch({ type: 'dismissWarnings' })
          void retrySave().then((saved) => {
            if (saved) toast('Anatomy is back. Your work is saved.')
          })
        },
      }),
    [appStore, dispatch, notice, retrySave, server],
  )

  const save: SaveState = useMemo(() => {
    if (!board) return { kind: 'none' }
    if (sink.kind === 'browser' && phase === 'unavailable' && unavailable) return { kind: 'error', error: unavailable, startFailed: true }
    if (typeof queueStatus === 'object') return { kind: 'error', error: queueStatus.error }
    const clean = persisted?.sink === sink && (sink.kind === 'folder' || persisted.board === board) && persisted.json === layerJson
    return clean ? { kind: 'saved', where: sink.kind } : { kind: 'saving' }
  }, [board, sink, phase, unavailable, queueStatus, persisted, layerJson])

  // Ask before the page closes or reloads with work that is not saved yet, and start writing it.
  const unsaved = unsavedWork(save, layer)
  useEffect(() => {
    if (!unsaved) return
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      void queueRef.current?.flush()
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [unsaved])

  // Only with `npm run dev`: the Vite client reloads the page when its server is back, after the listeners of this event are
  // done. The reload waits until the folder answers and every change is saved.
  const unsavedRef = useRef(unsaved)
  useEffect(() => {
    unsavedRef.current = unsaved
  })
  useEffect(() => {
    const { hot } = import.meta
    if (!hot) return
    // Vite waits for what a listener returns, which its types do not say.
    const hold: () => unknown = () =>
      untilReady(async () => {
        const { current } = sinkRef
        if (current.kind === 'folder') await current.folder.stat(FILES.layer)
        return !unsavedRef.current
      })
    hot.on('vite:ws:disconnect', hold)
    return () => hot.off('vite:ws:disconnect', hold)
  }, [])

  const api = useMemo<WorkspaceApi>(
    () => ({
      folder: folder ? { name: folder.folder.name, state: folder.state } : undefined,
      origin: board ? origin : undefined,
      canOpenFolder: access !== undefined,
      starting: phase === 'starting',
      unavailable,
      save,
      stopped,
      saved,
      deleting,
      choice,
      openFolder,
      reopenFolder,
      writeFolderFile,
      openText,
      openSaved,
      askDelete: setDeleting,
      confirmDelete,
      resolveChoice,
      exportNow,
      exportSvg,
      retrySave,
    }),
    [
      folder,
      board,
      origin,
      access,
      phase,
      unavailable,
      save,
      stopped,
      saved,
      deleting,
      choice,
      openFolder,
      reopenFolder,
      writeFolderFile,
      openText,
      openSaved,
      confirmDelete,
      resolveChoice,
      exportNow,
      exportSvg,
      retrySave,
    ],
  )
  // A question that is replaced or left behind (a second ask, or the page closing) ends as a cancel.
  useEffect(() => () => pathAsk?.resolve(undefined), [pathAsk])
  const answerPath = (picked: Folder | undefined) => {
    pathAsk?.resolve(picked)
    setPathAsk(undefined)
  }
  return (
    <WorkspaceContext.Provider value={api}>
      {children}
      {pathAsk && <FolderPathDialog open={pathAsk.open} done={answerPath} />}
    </WorkspaceContext.Provider>
  )
}
