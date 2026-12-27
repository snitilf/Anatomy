import { toast } from './toast'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Board } from '../board/schema'
import type { BoardProblem } from '../board/validate'
import { emptyLayer, hasUserWork, type Layer, type StoredLayer } from '../layer/model'
import { openStore, StorageError, type BoardStore, type BoardSummary } from '../workspace/db'
import { detectFolderAccess, FILES, FileTooLargeError, type CopyFile, type FileStamp, type Folder, type FolderAccess } from '../workspace/folder'
import type { BridgeEvents } from '../workspace/bridge'
import type { LayerFileState } from '../workspace/layerFile'
import { must } from '../util/must'
import { createSaveQueue, type SaveQueue, type SaveStatus } from '../workspace/saveQueue'
import { plain } from '../workspace/plain'
import { goneMessage, lostMessage, saveFailure, unreadableMessage } from '../workspace/recent'
import { untilReady } from '../workspace/untilReady'
import { folderKey, windowSaves, type SaveLog } from '../workspace/saveLog'
import { writeAgentFiles } from './agentFiles'
import { boardCode, loadBoardCode, loadedBoardCode, type BoardCode } from './boardCode'
import { downloadText } from './download'
import { wayFromLocalhost } from './localhost'
import { useRecentFolders } from './recentFolders'
import { loadForBoard } from './onDemand'
import type { TabStore } from './safetyCopies'
import { startSource } from './startup'
import { useAppDispatch, useAppStore, useAppStoreApi } from './store'
import { isExampleBoard } from './examples'
import { unsavedWork, WorkspaceContext, type BoardOrigin, type FolderStatus, type SaveState, type WorkspaceApi } from './workspaceContext'

/** Where the layer is saved: in this browser, next to the board, or in the repository folder. */
type Sink = { kind: 'browser' } | { kind: 'folder'; folder: Folder }

interface Job {
  sink: Sink
  board: Board
  layer: Layer
  /** Layers that this one replaces and does not hold all of. Each is a copy on the disk before this one is written. */
  toKeep: readonly Layer[]
}

/** The rules of the layer file. They are part of the board code, which loads before any board opens. */
type LayerFileCode = BoardCode['layerFile']

/** Said when the board code cannot load, for example because the local server stopped. The next try loads it again. */
const CODE_FAILED = 'Could not open the board. Try again.'

/** The store of this tab, or one that keeps nothing where the browser blocks it. */
function tabStore(): TabStore {
  try {
    return window.sessionStorage
  } catch {
    return { getItem: () => null, setItem: () => {} }
  }
}

/** What was last confirmed as written. The toolbar says "saved" when it matches the state. */
interface Persisted {
  sink: Sink
  board: Board
  json: string
  /** The layer file does not hold the notes of the page any more, and nothing writes it until the page changes or leaves. */
  gone?: true
}

/** What a save wrote over the layer it was given, for a page that shows something else by now. */
interface Adrift {
  base: Layer | undefined
  theirs: Layer
}

/** The project folder of the page. A folder that is gone is not open: only its name and path are left to say so. */
type OpenedFolder = { folder: Folder; state: 'open' | 'missing'; badBoard?: true } | { state: 'gone'; name: string; path: string; unreadable?: true }

const statusOf = (opened: OpenedFolder | undefined): FolderStatus | undefined => {
  if (!opened) return undefined
  if ('folder' in opened) return { name: plain(opened.folder.name), state: opened.state, ...(opened.badBoard ? { badBoard: true } : {}) }
  return { name: plain(opened.name), state: 'gone', path: opened.path, ...(opened.unreadable ? { unreadable: true } : {}) }
}

const BROWSER: Sink = { kind: 'browser' }

/** Said once when the server of the folder bridge stops answering. It goes by itself when the server is back. */
const STOPPED_NOTICE = 'Anatomy stopped. Start it again and keep this page open.'

const DOWNLOAD_FAILED = 'Could not download. Try again.'

/** Said in place of a board whose notes in this browser cannot be read. The board stays in the lists, with its Download. */
const unreadNotes = (title: string) => `Could not read your notes on "${title}", so it was not opened.`

/** A save that takes longer than this is no reason to make the user wait for what they opened. */
const SLOW_SAVE_MS = 1000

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

type Stored = { ok: true; board: Board; layer: Layer | undefined; warnings: BoardProblem[]; layerProblem: boolean; upgraded?: string } | { ok: false }

/** Stored data is untrusted. It is checked here before the app uses any of it. */
function checkStored({ parseBoard, readLayer, upgradeNotice }: BoardCode, raw: { board: unknown; layer: unknown } | undefined): Stored {
  if (!raw) return { ok: false }
  const parsed = parseBoard(JSON.stringify(raw.board))
  if (!parsed.ok) return { ok: false }
  let layer: Layer | undefined
  let layerProblem = false
  let upgraded: string | undefined
  if (raw.layer !== undefined) {
    const result = readLayer(raw.layer, parsed.board)
    if (result.ok && result.layer.boardId === parsed.board.id) {
      layer = result.layer
      upgraded = result.upgraded && upgradeNotice(result.upgraded, 'The old version is kept in this browser.')
    } else layerProblem = true
  }
  return { ok: true, board: parsed.board, layer, warnings: parsed.warnings, layerProblem, ...(upgraded ? { upgraded } : {}) }
}

function stamp(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

function asStorageError(error: unknown): StorageError {
  return error instanceof StorageError ? error : new StorageError('failed', 'Could not use browser storage.', { cause: error })
}

/**
 * Brings the agent files in a folder that was just opened up to date: missing ones are written and Anatomy's own are
 * refreshed. It never throws, and the open does not wait for it.
 */
function refreshAgentFiles(folder: Folder, { writeKept }: LayerFileCode): void {
  void (async () => {
    try {
      await writeAgentFiles((file, text, options) => writeKept(folder, file, text, options))
    } catch {
      // The files are a convenience. A failure here must not touch the board that is open.
    }
  })()
}

/**
 * Connects the app state to where the work lives: a project folder (its `.anatomy` files), or this browser for an example.
 * It restores what was open last time, saves every change after a short pause, watches the folder for new revisions,
 * and decides what happens when a board meets saved work. The reducer stays pure. Everything that waits lives here.
 */
export function WorkspaceProvider({
  children,
  folderAccess,
  saveLog = windowSaves,
}: {
  children: ReactNode
  folderAccess?: FolderAccess | undefined
  /** What the windows of this browser tell each other about their saves. Tests give each window its own. */
  saveLog?: SaveLog | undefined
}) {
  const appStore = useAppStoreApi()
  const dispatch = useAppDispatch()
  const board = useAppStore((s) => s.board)
  const layer = useAppStore((s) => s.layer)
  const [phase, setPhase] = useState<'starting' | 'ready' | 'unavailable'>('starting')
  const [unavailable, setUnavailable] = useState<StorageError | undefined>()
  const [saved, setSaved] = useState<readonly BoardSummary[]>([])
  const [unread, setUnread] = useState<ReadonlySet<string>>(() => new Set())
  const [savedListed, setSavedListed] = useState(false)
  const [queueStatus, setQueueStatus] = useState<SaveStatus>('idle')
  const [persisted, setPersisted] = useState<Persisted | undefined>()
  const [deleting, setDeleting] = useState<BoardSummary | undefined>()
  const [sink, setSink] = useState<Sink>(BROWSER)
  const [folder, setFolder] = useState<OpenedFolder | undefined>()
  const [origin, setOrigin] = useState<BoardOrigin | undefined>()

  const storeRef = useRef<BoardStore | undefined>(undefined)
  /** Ends when it is known whether this browser has a store, and `storeRef` holds it when it has. */
  const [storage] = useState(() => {
    let settle = () => {}
    const settled = new Promise<void>((resolve) => {
      settle = resolve
    })
    return { settled, settle }
  })
  const persistedRef = useRef<Persisted | undefined>(undefined)
  /** The layer most recently handed to the save queue, until that is written. */
  const scheduledRef = useRef<Persisted | undefined>(undefined)
  /** Safety copies that could not be merged whole and wait to be kept as files, with what the page says then. */
  const restoredCopies = useRef(new WeakMap<Layer, (copy: CopyFile) => string>())
  /** What each folder that work is saved in holds in `layer.json`, as far as the page knows. */
  const layerFiles = useRef(new WeakMap<Sink, LayerFileState>())
  /** Places that the page left while a save merged there. What still waits for them gets the merge first. */
  const adrift = useRef(new WeakMap<Sink, Adrift>())
  /** A folder whose next board waits until the notes of the open one are saved. */
  const pendingOpen = useRef<Folder | undefined>(undefined)
  const stopWatching = useRef<() => void>(() => {})
  const savedRef = useRef<readonly BoardSummary[]>(saved)
  const sinkRef = useRef<Sink>(sink)
  /** Counts every change of what is open, so a slow read that finishes late is dropped. */
  const generation = useRef(0)
  const [stopped, setStopped] = useState(false)
  const [{ access, server }] = useState(() => {
    const server = bridgeNews()
    return { server, access: folderAccess ?? detectFolderAccess(document, server) }
  })
  const openFolderLater = useRef<(folder: Folder, options?: { onlyWhenSaved?: boolean }) => Promise<void>>(async () => {})
  const recent = useRecentFolders(access)
  const refreshRecent = recent.refresh
  /** Whether the browser was asked to keep its store. It is asked once, when a board is kept in the browser. */
  const askedToKeep = useRef(false)

  useEffect(() => {
    savedRef.current = saved
  })

  const layerJson = useMemo(() => (layer ? JSON.stringify(layer) : ''), [layer])

  const notice = useCallback((message: string) => dispatch({ type: 'noticeShown', message }), [dispatch])
  /** A notice about files. It leaves the ones that are shown, since each names a file of its own. */
  const alsoNotice = useCallback((message: string) => dispatch({ type: 'noticeShown', message, also: true }), [dispatch])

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
    setSavedListed(true)
  }, [])

  /** Reads or changes the record of what this browser saw. It is a help, so a store that is not there or fails changes nothing. */
  const onRecord = useCallback(
    async <T,>(run: (store: BoardStore, lostWork: BoardCode['lostWork']) => Promise<T>): Promise<T | undefined> => {
      await storage.settled
      const store = storeRef.current
      return store ? run(store, boardCode().lostWork).catch(() => undefined) : undefined
    },
    [storage],
  )

  const queueRef = useRef<SaveQueue<Job> | undefined>(undefined)
  const saving = useRef(false)
  /**
   * Counts the times the user left work without saving. Each save notes the count when it is handed to the queue, so a save with
   * a lower count is for work that was left: it is still written when it can be, but its failure is not said and not tried again.
   */
  const left = useRef(0)
  const leftCount = useRef(new WeakMap<Job, number>())
  /** The generation of an open that the user asked for, while it saves what is open or asks. A board from the folder waits for it. */
  const userFree = useRef<number | undefined>(undefined)
  /**
   * Puts the work of another window on the page. Returns the layer when it is what the file holds. Otherwise it is saved. A job
   * that waits was made before, and reads as if the user had deleted what came in. It must not be written.
   */
  const takeIn = useCallback(
    (sink: Sink, base: Layer | undefined, theirs: Layer, { mergeLayers }: LayerFileCode): Layer | undefined => {
      dispatch({ type: 'layerMerged', base, theirs, merge: mergeLayers })
      const { board, layer, toKeep = [] } = appStore.getState()
      scheduledRef.current = board && { sink, board, json: JSON.stringify(layer) }
      if (!board || !layer) return theirs
      if (toKeep.length === 0 && boardCode().share(theirs, layer) === theirs) return layer
      queueRef.current?.schedule({ sink, board, layer, toKeep })
      return undefined
    },
    [appStore, dispatch],
  )
  const write = useCallback(
    async (job: Job) => {
      let { layer } = job
      if (job.sink.kind === 'folder') {
        const { sink } = job
        // It loaded before the folder became the place where work is saved.
        const code = boardCode().layerFile
        const { keepLayers, LayerSaveError, mergeLayers, saveLayerFile } = code
        const target = sink.folder
        const live = () => sinkRef.current === sink && appStore.getState().board?.id === job.board.id
        const say = (message: string) => {
          if (live()) alsoNotice(message)
        }
        let toKeep = job.toKeep
        const moved = adrift.current.get(sink)
        if (moved) {
          const merged = mergeLayers(moved.base, layer, moved.theirs)
          if (merged.ok) ({ layer } = merged)
          if (!merged.ok || !merged.keepsTheirs) toKeep = [...toKeep, moved.theirs]
        }
        if (toKeep.length > 0) {
          for (const kept of toKeep) await keepLayers(target, [kept], say, restoredCopies.current.get(kept))
          dispatch({ type: 'copiesKept', layers: toKeep })
        }
        const before = layerFiles.current.get(sink) ?? { version: null, base: undefined }
        try {
          const { state, merged, over } = await saveLayerFile(target, job.board, before, layer, say, saveLog)
          layerFiles.current.set(sink, state)
          for (const message of over) dispatch({ type: 'dismissWarnings', message })
          if (merged) layer = merged.theirs
          if ((merged || moved) && !live()) adrift.current.set(sink, { base: job.layer, theirs: layer })
          else if (merged) {
            const held = takeIn(sink, job.layer, layer, code)
            if (held) {
              layer = held
              queueRef.current?.cancel()
            }
          }
        } catch (error) {
          if (!(error instanceof LayerSaveError)) throw error
          layerFiles.current.set(sink, error.state)
          throw error.cause
        }
      } else {
        const store = storeRef.current
        if (!store) throw new StorageError('unavailable', 'This browser blocks storage here.')
        const done = persistedRef.current
        if (done?.sink !== job.sink || done.board !== job.board) {
          await store.saveBoard(job.board)
          await store.setLastOpened({ mode: 'file', boardId: job.board.id })
        }
        await store.saveLayer(boardCode().storedLayer(layer))
      }
      // The write is confirmed. Only now does the toolbar say "saved".
      const { sink } = job
      if (sink.kind === 'folder') void onRecord((store, lostWork) => lostWork.remember(store, sink.folder, job.board, layer))
      const written = { sink: job.sink, board: job.board, json: JSON.stringify(layer) }
      const waiting = scheduledRef.current
      if (waiting?.sink === job.sink && waiting.board === job.board && waiting.json === written.json) scheduledRef.current = undefined
      // The save of a board that left says nothing about the one that is open.
      const open = appStore.getState().board
      if (sinkRef.current === job.sink && (!open || open.id === job.board.id)) {
        persistedRef.current = written
        setPersisted(written)
      }
      if (job.sink.kind === 'browser') void refreshList()
    },
    [alsoNotice, appStore, dispatch, onRecord, refreshList, saveLog, takeIn],
  )
  const statusRef = useRef<SaveStatus>('idle')
  useEffect(() => {
    // A save into a folder that is gone says so, instead of "could not write".
    const saves = createSaveQueue<Job>(async (job) => {
      saving.current = true
      try {
        await write(job)
      } catch (error) {
        const failure = job.sink.kind === 'folder' ? await saveFailure(job.sink.folder, error) : error
        // The failure of work that the user left, even while the page looked at its folder, is not the failure of what is open now.
        if ((leftCount.current.get(job) ?? left.current) >= left.current) throw failure
      } finally {
        saving.current = false
      }
    })
    const queue: SaveQueue<Job> = {
      ...saves,
      schedule(job) {
        leftCount.current.set(job, left.current)
        saves.schedule(job)
      },
    }
    queueRef.current = queue
    const off = queue.onStatus((status) => {
      setQueueStatus(status)
      statusRef.current = status
      const next = pendingOpen.current
      // Nobody at this page asked for it, so it waits again for what cannot be saved meanwhile.
      if (status === 'saved' && next) void openFolderLater.current(next, { onlyWhenSaved: true })
    })
    return () => {
      off()
      void queue.flush()
    }
  }, [write])

  const switchSink = useCallback(
    (next: Sink) => {
      sinkRef.current = next
      setSink(next)
      dispatch({ type: 'placeChanged', place: next.kind === 'folder' ? folderKey(next.folder) : undefined })
    },
    [dispatch],
  )

  const stopWatch = useCallback(() => {
    stopWatching.current()
    stopWatching.current = () => {}
  }, [])

  const leaveFolder = useCallback(() => {
    stopWatch()
    pendingOpen.current = undefined
    setFolder(undefined)
    if (sinkRef.current.kind === 'folder') switchSink(BROWSER)
  }, [stopWatch, switchSink])

  /** For a board that the user opened. One that opens by itself leaves the tab the folder it waits for. */
  const leaveTab = useCallback(() => {
    leaveFolder()
    access?.leave?.()
  }, [access, leaveFolder])

  /** The save of what is on the page, when the place where it is kept does not hold it yet. The page may not have drawn it. */
  const unsavedJob = useCallback((): Job | undefined => {
    const { board, layer, toKeep = [] } = appStore.getState()
    if (!board || !layer) return undefined
    const sink = sinkRef.current
    const same = (p: Persisted | undefined): p is Persisted => p?.sink === sink && (sink.kind === 'folder' || p.board === board)
    const done = persistedRef.current
    // While a later save waits or failed, its layer may be in the file instead.
    const held = same(done) && done.json === JSON.stringify(layer) && !same(scheduledRef.current)
    return held ? undefined : { sink, board, layer, toKeep }
  }, [appStore])

  /** Saves what is on the page, and what changes while it saves. A save that failed is tried once more. */
  const saveOpen = useCallback(async () => {
    const queue = must(queueRef.current)
    // A board that left may still have a save that waits, and a new one must not take its place.
    await queue.flush()
    let last: Layer | undefined
    // A job that comes back was not saved.
    for (let job = unsavedJob(); job && job.layer !== last; job = unsavedJob()) {
      last = job.layer
      scheduledRef.current = { sink: job.sink, board: job.board, json: JSON.stringify(job.layer) }
      queue.schedule(job)
      await queue.flush()
    }
  }, [unsavedJob])

  const [leaving, setLeaving] = useState<{ title: string; resolve: (go: boolean) => void } | undefined>()
  // A question that is replaced or left behind ends as a stay.
  useEffect(() => () => leaving?.resolve(false), [leaving])
  const resolveLeaving = useCallback(
    (go: boolean) => {
      leaving?.resolve(go)
      setLeaving(undefined)
    },
    [leaving],
  )

  /**
   * For whatever is about to replace what is open. `clear` is true in the moment when nothing would be lost. `free` saves until
   * that is so, and asks when it cannot: true when the replacing may go on. `wait` is for one that nobody at this page asked
   * for, which waits instead. `go` is for the moment it happens.
   */
  const leaveOpen = useCallback(
    (gen: number, wait?: () => void) => {
      let givenUp: Layer | undefined
      const clear = () => {
        if (unsavedJob()) return givenUp !== undefined && appStore.getState().layer === givenUp
        // What was saved after all is not given up any more, and an undo can bring back the same layer.
        givenUp = undefined
        return true
      }
      const ask = async (title: string) => {
        let off = () => {}
        const answer = await new Promise<boolean>((resolve) => {
          setLeaving({ title, resolve })
          // The question is over when the save works after all.
          off = must(queueRef.current).onStatus((status) => {
            if (status !== 'saved' || unsavedJob()) return
            resolve(true)
            setLeaving(undefined)
          })
        })
        off()
        return answer
      }
      const free = async (): Promise<boolean> => {
        if (!wait) userFree.current = gen
        try {
          return await freeing()
        } finally {
          if (userFree.current === gen) userFree.current = undefined
        }
      }
      const freeing = async (): Promise<boolean> => {
        while (!clear()) {
          await Promise.race([saveOpen(), new Promise((resolve) => setTimeout(resolve, SLOW_SAVE_MS))])
          if (gen !== generation.current) return false
          if (clear()) break
          const { board, layer } = appStore.getState()
          if (!board || !layer) break
          if (hasUserWork(layer)) {
            if (wait) {
              wait()
              return false
            }
            if (!(await ask(board.title)) || gen !== generation.current) return false
          }
          givenUp = appStore.getState().layer
        }
        return true
      }
      /** What the user chose to leave is still written when it can be. A save of it that fails is not the failure of the next board. */
      const go = () => {
        if (!givenUp) return
        left.current++
        if (typeof statusRef.current !== 'object') return
        queueRef.current?.cancel()
        statusRef.current = 'idle'
        setQueueStatus('idle')
      }
      return { clear, free, go }
    },
    [appStore, saveOpen, unsavedJob],
  )

  const leave = useCallback(
    (then: () => void) => {
      void (async () => {
        const { clear, free, go } = leaveOpen(++generation.current)
        if (!clear() && !(await free())) return
        go()
        then()
      })()
    },
    [leaveOpen],
  )

  /** A board that this browser keeps, with its notes, as a file. Nothing is checked or changed, so what no longer reads gets out too. */
  const downloadSaved = useCallback(
    (id: string) => {
      const download = async () => {
        await queueRef.current?.flush()
        const raw = await storeRef.current?.loadBoard(id)
        if (!raw) throw new Error('not stored')
        const { serializeExport } = await loadBoardCode()
        const now = new Date()
        const file = { format: 'anatomy-export', schemaVersion: 2, exportedAt: now.toISOString() } as const
        const layer = raw.layer ?? emptyLayer(id)
        downloadText(`anatomy-${id}-${stamp(now)}.json`, serializeExport({ ...file, board: raw.board as Board, layer: layer as StoredLayer }))
        toast('Downloaded')
      }
      void download().catch(() => notice(DOWNLOAD_FAILED))
    },
    [notice],
  )

  /** Says that the notes of a kept board cannot be read, with the way to save them. The home page then lists the board, also an example. */
  const sayUnread = useCallback(
    (id: string, message: string) => {
      setUnread((now) => new Set(now).add(id))
      dispatch({ type: 'noticeShown', message, action: { label: 'Download', run: () => downloadSaved(id) } })
    },
    [dispatch, downloadSaved],
  )

  /** Opens a board from this browser's storage. */
  const openStored = useCallback(
    async (id: string, options: { quiet?: boolean } = {}) => {
      const store = storeRef.current
      if (!store) return
      const gen = ++generation.current
      // The code that reads a board loads first: after the loop below nothing may wait, or work typed meanwhile could be replaced.
      let code: BoardCode
      try {
        code = await loadBoardCode()
      } catch {
        if (gen === generation.current) notice(CODE_FAILED)
        return
      }
      if (gen !== generation.current) return
      const { clear, free, go } = leaveOpen(gen)
      let raw
      // The board may be the one that is open, so what is read before the last change was saved is read again.
      do {
        if (!(await free())) return
        try {
          raw = await store.loadBoard(id)
        } catch (error) {
          if (gen === generation.current && !options.quiet) notice(`Could not read that board. ${asStorageError(error).message}`)
          return
        }
        if (gen !== generation.current) return
      } while (!clear())
      const stored = checkStored(code, raw)
      if (!stored.ok) {
        const message = `Could not read "${id}", so it was not opened.`
        if (raw !== undefined) sayUnread(id, message)
        else if (!options.quiet) notice(message)
        return
      }
      if (stored.layerProblem) {
        sayUnread(id, unreadNotes(stored.board.title))
        return
      }
      const layer = stored.layer ?? emptyLayer(stored.board.id)
      go()
      if (options.quiet) leaveFolder()
      else leaveTab()
      // The stored board is already saved. Only the choice of what was opened last is new, and a layer that was upgraded,
      // which is saved at once so it is told of once.
      markPersisted({ sink: BROWSER, board: stored.board, json: stored.upgraded ? '' : JSON.stringify(layer) })
      setOrigin(isExampleBoard(stored.board.id) ? 'example' : 'file')
      void store.setLastOpened({ mode: 'file', boardId: stored.board.id }).catch(() => {})
      const warnings = stored.upgraded ? [...stored.warnings, { path: '', message: stored.upgraded }] : stored.warnings
      dispatch({ type: 'boardOpened', board: stored.board, layer, warnings, now: new Date() })
    },
    [dispatch, leaveFolder, leaveOpen, leaveTab, markPersisted, notice, sayUnread],
  )

  /**
   * A notice whose action merges work into the open layer, which the next save writes, so nothing that is there is replaced.
   * `work` is asked at the click: `copy` is the layer the work comes from, and `base` a layer that both started from, so what
   * the user did not change since comes from the copy, places included. Nothing is done when there is nothing to bring.
   */
  const offerMerge = useCallback(
    (sink: Sink, opened: Board, offer: { message: string; label: string; work: () => { base: Layer; copy: Layer } | undefined; dismissed: () => void }) => {
      const { layerFile: code, safetyCopies: offers } = boardCode()
      const { message, label, work, dismissed } = offer
      dispatch({
        type: 'noticeShown',
        message,
        also: true,
        action: {
          label,
          run: () => {
            dispatch({ type: 'dismissWarnings', message })
            const { board, toKeep: waiting = [] } = appStore.getState()
            if (sinkRef.current !== sink || board?.id !== opened.id) return
            const found = work()
            if (!found) return
            dispatch({ type: 'copyRestored', ...found, merge: code.mergeLayers, now: new Date() })
            // A copy that could not be merged is kept as a file by the next save, which a layer with no change would not start.
            const after = appStore.getState()
            for (const kept of after.toKeep ?? []) if (!waiting.includes(kept)) restoredCopies.current.set(kept, offers.keptRestore)
            if (after.board && after.layer && after.toKeep?.length) {
              scheduledRef.current = { sink, board: after.board, json: JSON.stringify(after.layer) }
              queueRef.current?.schedule({ sink, board: after.board, layer: after.layer, toKeep: after.toKeep })
            }
          },
          dismissed,
        },
      })
    },
    [appStore, dispatch],
  )

  /**
   * Offers the notes of a safety copy once, for a board that opened in a folder of the bridge with no work of the user (ADR 0013).
   * The offer goes when anything else opens, and when the user starts work first: a board with notes never shows one. Gives the
   * layer that the offer holds when one is shown.
   */
  const offerCopies = useCallback(
    async (target: Folder, opened: Board, sink: Sink, gen: number): Promise<Layer | undefined> => {
      const { copies } = target
      const base = appStore.getState().layer
      if (!copies || !base) return
      const where = target.key ?? target.path
      const tab = tabStore()
      const current = () => gen === generation.current && sinkRef.current === sink && appStore.getState().board?.id === opened.id
      const empty = () => {
        const { layer } = appStore.getState()
        return layer !== undefined && !hasUserWork(layer)
      }
      if (!empty()) return
      const { safetyCopies: offers, lostWork } = boardCode()
      if (!current() || offers.wasDismissed(tab, opened.id, where)) return
      const found = await offers.findOffer(copies, opened)
      if (!found || !current() || !empty()) return
      const dismissed = () => {
        offers.rememberDismissed(tab, opened.id, where)
        lostWork.hush(tab, target, opened, found.layer)
      }
      offerMerge(sink, opened, { ...offers.offerNotice(found.copy), work: () => ({ base, copy: found.layer }), dismissed })
      return found.layer
    },
    [appStore, offerMerge],
  )

  /** Offers what `layer.json` lost since this browser last had the board, less what a safety copy offers. It is never added unasked. */
  const offerLost = useCallback(
    (target: Folder, opened: Board, sink: Sink, lost: Layer, held: Layer | undefined) => {
      const { lostWork } = boardCode()
      const tab = tabStore()
      const { layer } = appStore.getState()
      if (!layer) return
      const offered = lostWork.unsaid(tab, target, opened, lost, layer, held)
      if (!hasUserWork(offered)) return
      const work = () => {
        const now = appStore.getState().layer
        // Another tab may have brought it back meanwhile.
        const still = now && lostWork.unsaid(tab, target, opened, offered, now)
        // A base of its own, so the merge runs and keeps the limits of a layer.
        return still && hasUserWork(still) ? { base: { ...now }, copy: lostWork.restore(opened, now, still) } : undefined
      }
      offerMerge(sink, opened, { ...lostWork.lostNotice(offered), work, dismissed: () => lostWork.hush(tab, target, opened, offered) })
    },
    [appStore, offerMerge],
  )

  /** Opens the board in a repository folder, reads the layer next to it, and starts watching for new revisions. */
  const openFolderNow = useCallback(
    async (target: Folder, { onlyWhenSaved = false }: { onlyWhenSaved?: boolean } = {}): Promise<void> => {
      const gen = ++generation.current
      const waiting = pendingOpen.current
      pendingOpen.current = undefined
      // The code that opens a board loads meanwhile. A failure is said below, where the code is needed.
      const loading = loadBoardCode()
      loading.catch(() => undefined)
      const { clear, free, go } = leaveOpen(gen, onlyWhenSaved ? () => (pendingOpen.current = target) : undefined)
      if (!(await free())) {
        // The user stays, so what waited for the notes to be saved waits on.
        if (gen === generation.current) pendingOpen.current ??= waiting
        return
      }
      // The board is read while the code still loads. A failure is said below, where the text is needed.
      const reading = target.read(FILES.board)
      reading.catch(() => undefined)
      let script: BoardCode
      try {
        script = await loading
      } catch {
        if (gen === generation.current) notice(`Could not read the folder ${plain(target.name)}.`)
        return
      }
      if (gen !== generation.current) return
      const { diffBoards, parseBoard, watchBoard, watchLayer, layerFile: code } = script
      let file: { text: string; stamp: FileStamp } | undefined
      let tooLarge: FileTooLargeError | undefined
      /** A folder that is not there cannot be read, and has no board: that is said as such, never as a missing board. */
      const sayGone = async (): Promise<boolean> => {
        if (!(await target.gone?.().catch(() => false))) return false
        if (gen !== generation.current) return true
        const message = goneMessage(target.path)
        // A board that is open stays: the folder that was asked for is not there, and that is all there is to say.
        if (appStore.getState().board) notice(message)
        else {
          go()
          leaveFolder()
          setFolder({ state: 'gone', name: target.name, path: target.path })
        }
        return true
      }
      try {
        file = await reading
      } catch (error) {
        if (error instanceof FileTooLargeError) tooLarge = error
        else {
          if (gen === generation.current && !(await sayGone())) notice(`Could not read the folder ${plain(target.name)}.`)
          return
        }
      }
      if (gen !== generation.current) return
      if (!file && !tooLarge && (await sayGone())) return
      // The folder becomes the place work is saved only once it is settled what opens, in the same step as the dispatch.
      // Until then the board that is open keeps its own place, so its layer is never written into this folder.
      const settle = () => {
        go()
        stopWatch()
        // What waited was for the board that leaves.
        pendingOpen.current = undefined
        void access
          ?.remember(target)
          .catch(() => {})
          .then(refreshRecent)
        void storeRef.current?.setLastOpened({ mode: 'folder' }).catch(() => {})
        switchSink({ kind: 'folder', folder: target })
        markPersisted(undefined)
      }

      /**
       * The layer file does not hold the notes of the page any more: it was deleted, or holds the layer of another board. Nothing
       * writes it now, since `git stash -u` gives the file back later. The page says that it is not saved, so leaving saves it first.
       */
      const notInFile = (sink: Sink) => {
        const { board, layer } = appStore.getState()
        if (sinkRef.current !== sink || !board || !layer || !hasUserWork(layer)) return
        markPersisted({ sink, board, json: '', gone: true })
      }

      /** Looks for what another window writes. What the page and the file disagree on after it is saved like a change. */
      const watchNotes = (sink: Sink) =>
        watchLayer(target, {
          board: () => appStore.getState().board,
          known: () => (saving.current || sinkRef.current !== sink ? undefined : layerFiles.current.get(sink)),
          place: () => saveLog.place(folderKey(target)),
          onLayer: ({ layer: theirs, version, known, line, place }) => {
            const { board, layer, toKeep = [] } = appStore.getState()
            if (!board || !layer) return
            // The rules of the save settle what the page could not read before, and a write of its own that may have landed.
            if (known.blocked || known.toPark || known.parked || known.tried?.some((t) => t.version === version)) {
              queueRef.current?.schedule({ sink, board, layer, toKeep })
              return
            }
            // The work of another window shows also while the page cannot write, such as in a read-only folder.
            const base = code.sharedBase(known, layer)
            // Two layers that are too large for one stay apart until the next save, which keeps a copy.
            const merged = code.mergeLayers(base, layer, theirs)
            if (!merged.ok) return
            // A version that no window saved can lack what the page holds. Nobody deleted that, so the save keeps a copy of it first.
            const explained = (line !== undefined && line === known.line) || saveLog.explains(folderKey(target), known.place, known.version, version)
            if (!explained && code.losesWork(layer, merged.layer)) {
              queueRef.current?.schedule({ sink, board, layer, toKeep })
              return
            }
            const waits = scheduledRef.current?.sink === sink || statusRef.current === 'pending' || typeof statusRef.current === 'object'
            const next: LayerFileState = { ...known, version, base: theirs, ...(place ? { place } : {}) }
            if (line === undefined) delete next.line
            else next.line = line
            layerFiles.current.set(sink, next)
            const held = takeIn(sink, base, theirs, code)
            if (held) void onRecord((store, lostWork) => lostWork.remember(store, target, board, held))
            if (held && waits) queueRef.current?.schedule({ sink, board, layer: held, toKeep: [] })
            else if (held) {
              scheduledRef.current = undefined
              markPersisted({ sink, board, json: JSON.stringify(held) })
            }
          },
          // The next save writes it again. What it held is not known any more, so nothing in the next file counts as deleted.
          onGone: (known) => {
            if (!known.blocked && !known.toPark && !known.parked && !known.tried) layerFiles.current.set(sink, { ...known, version: null, base: undefined })
            notInFile(sink)
          },
          // The next save settles it by the rules of the save: the notes of the page are parked when the file holds another board.
          onForeign: () => notInFile(sink),
        })

      const fileName = `${plain(target.name)}/.anatomy/${FILES.board}`
      const watch = (seen: FileStamp | undefined) => {
        const stopBoard = watchBoard(target, {
          seen,
          revision: () => appStore.getState().board?.revision ?? 0,
          onBoard: (next, warnings) => {
            const open = appStore.getState().board
            // A new revision of the open board goes through the update review. Anything else opens like the folder itself.
            if (open?.id === next.id) {
              pendingOpen.current = undefined
              dispatch({ type: 'boardOpened', board: next, warnings, previous: open, now: new Date() })
              return
            }
            // Nobody at this page asked for the other board, so it waits for notes that could not be saved.
            void openFolderLater.current(target, { onlyWhenSaved: true })
          },
          onProblem: (problem) => {
            const open = appStore.getState().board
            if (problem.kind === 'invalid') {
              const { kind, ...found } = problem
              if (open) dispatch({ type: 'boardProblem', problem: { kind, fileName, ...found } })
              else {
                // The first board of an agent, or one more try: the page says what is wrong with the file as it is now.
                setFolder({ folder: target, state: 'open', badBoard: true })
                dispatch({ type: 'openFailed', fileName, ...found })
              }
              return
            }
            if (!open) return
            if (problem.board.id === open.id) pendingOpen.current = undefined
            // A file that is the board that is open, written again, is no problem. One with other words and the same number is.
            const differs =
              problem.board.id === open.id &&
              (() => {
                const d = diffBoards(open, problem.board)
                return d.boardChanged || [d.added, d.removed, d.changed].some((c) => c.components.length + c.relationships.length > 0)
              })()
            dispatch({ type: 'boardProblem', problem: differs ? { kind: 'not-rising', fileName, found: problem.board.revision } : undefined })
          },
        })
        const stopNotes = watchNotes(sinkRef.current)
        stopWatching.current = () => {
          stopBoard()
          stopNotes()
        }
      }

      const parsed = file && parseBoard(file.text)
      if (!parsed?.ok && !(await free())) return
      if (tooLarge) {
        // The folder opened, but the board in it is too large to read. It is reported the way a bad board is.
        settle()
        setFolder({ folder: target, state: 'open', badBoard: true })
        dispatch({ type: 'closed' })
        dispatch({ type: 'openFailed', fileName, errors: [{ path: '', message: tooLarge.message }] })
        watch(undefined)
        refreshAgentFiles(target, code)
        return
      }
      if (!file) {
        settle()
        setFolder({ folder: target, state: 'missing' })
        dispatch({ type: 'closed' })
        watch(undefined)
        return
      }
      if (!parsed?.ok) {
        settle()
        setFolder({ folder: target, state: 'open', badBoard: true })
        dispatch({ type: 'closed' })
        dispatch({
          type: 'openFailed',
          fileName,
          errors: parsed?.errors ?? [],
          ...(parsed?.omitted === undefined ? {} : { omitted: parsed.omitted }),
        })
        watch(file.stamp)
        refreshAgentFiles(target, code)
        return
      }
      // A checkout can put the layer of the next board in place before its board, and the page may not have looked at it yet.
      const was = sinkRef.current
      const open = appStore.getState().board
      if (open && open.id !== parsed.board.id && was.kind === 'folder' && folderKey(was.folder) === folderKey(target)) {
        const there = await target.read(FILES.layer).then(
          (f) => (f === undefined ? null : f.version),
          () => undefined,
        )
        if (gen !== generation.current) return
        if (there !== layerFiles.current.get(was)?.version) notInFile(was)
      }
      let found
      let held
      let lost: Promise<Layer | undefined> | undefined
      // What the user adds meanwhile belongs to the board that is open. When that is saved in this folder, the file is another one.
      do {
        if (!(await free())) return
        held = persistedRef.current
        const past = await onRecord((store, code) => code.snapshot(store, target, parsed.board))
        try {
          found = await code.openLayerFile(target, parsed.board, saveLog)
        } catch {
          found = undefined
        }
        if (gen !== generation.current) return
        if (!found) {
          notice(`Could not read ${FILES.layer} in ${plain(target.name)}, so the board was not opened.`)
          return
        }
        // Before the board is on the page, so no save of it comes first. A file that cannot be read says nothing.
        const { layer, state } = found
        const noted = state.blocked ? undefined : await onRecord((store, code) => code.findLost(store, target, parsed.board, layer, state.version, past))
        lost = noted?.lost
        if (gen !== generation.current) return
      } while (!clear() || persistedRef.current !== held)
      settle()
      layerFiles.current.set(sinkRef.current, found.state)
      setFolder({ folder: target, state: 'open' })
      setOrigin('folder')
      // Notes that only the parked file holds are saved like a change.
      markPersisted({ sink: sinkRef.current, board: parsed.board, json: found.unsaved ? '' : JSON.stringify(found.layer) })
      dispatch({ type: 'boardOpened', board: parsed.board, layer: found.layer, warnings: parsed.warnings, now: new Date() })
      found.notices.forEach(alsoNotice)
      watch(file.stamp)
      refreshAgentFiles(target, code)
      // A layer.json that cannot be read is not replaced, so notes brought back could not be saved.
      if (found.state.blocked) return
      const place = sinkRef.current
      void offerCopies(target, parsed.board, place, gen).then(async (held) => {
        const found = await lost?.catch(() => undefined)
        if (found && gen === generation.current) offerLost(target, parsed.board, place, found, held)
      })
    },
    [
      access,
      alsoNotice,
      appStore,
      dispatch,
      leaveFolder,
      leaveOpen,
      markPersisted,
      notice,
      offerCopies,
      offerLost,
      onRecord,
      refreshRecent,
      saveLog,
      stopWatch,
      switchSink,
      takeIn,
    ],
  )

  // A board that arrives while an open of the user saves what is open, or asks, waits for it, so the click and the answer still count.
  useEffect(() => {
    openFolderLater.current = async (target, options) => {
      if (leaving || userFree.current === generation.current) pendingOpen.current = target
      else await openFolderNow(target, options)
    }
  }, [leaving, openFolderNow])

  const shutdown = useCallback(() => {
    generation.current++
    stopWatch()
    storeRef.current?.close()
    storeRef.current = undefined
  }, [stopWatch])

  // Connect once. A second run (React strict mode) closes the first connection and opens its own.
  useEffect(() => {
    let live = true
    const gen = generation.current
    // What the user opened meanwhile, or is opening, wins over what the page finds by itself.
    const untouched = () => live && gen === generation.current
    void (async () => {
      let store: BoardStore | undefined
      try {
        store = await openStore()
      } catch (error) {
        if (!live) return
        // A folder still opens, so a launch ticket and the folder of the tab still count.
        setUnavailable(asStorageError(error))
        setPhase('unavailable')
        storage.settle()
      }
      if (!live) {
        store?.close()
        return
      }
      if (store) {
        storeRef.current = store
        setPhase('ready')
        storage.settle()
        // A folder opened while storage was starting could not be remembered yet.
        const early = sinkRef.current
        if (early.kind === 'folder') {
          void access?.remember(early.folder).catch(() => {})
          void store.setLastOpened({ mode: 'folder' }).catch(() => {})
        }
        await refreshList()
        void refreshRecent()
        if (!live) return
      }
      // A page that stays at `localhost` opens nothing by itself: its start screen says where the user is.
      if (wayFromLocalhost() !== undefined) return
      const source = await startSource({
        async lastOpened() {
          const last = await store?.getLastOpened()
          if (!last || !untouched()) return undefined
          // Something to open: what shows it loads while the board is read, so the map is ready when it opens.
          loadForBoard()
          return last
        },
        access,
      })
      if (untouched()) {
        if (source.kind === 'file') await openStored(source.id, { quiet: true })
        else if (source.kind === 'folder') await openFolderNow(source.folder)
        else if (source.kind === 'gone') setFolder({ state: 'gone', name: source.name, path: source.path, ...(source.unreadable ? { unreadable: true } : {}) })
      }
      // It stands beside what the open said, which may be why nothing opened.
      // The title of a gone folder says it already, so a notice that says the same adds nothing.
      const repeats = source.kind === 'gone' && source.notice === lostMessage(source.path, source.unreadable)
      if (live && source.notice !== undefined && !repeats) alsoNotice(source.notice)
    })()
    return () => {
      live = false
      shutdown()
    }
  }, [access, alsoNotice, openFolderNow, openStored, refreshRecent, refreshList, shutdown, storage])

  // Save after every change to the board or the layer.
  useEffect(() => {
    const queue = queueRef.current
    if (!board || !layer || !queue) return
    if (sink.kind === 'browser' && phase !== 'ready') return
    // A save that merged put a newer layer on the page after this render, and the render of that one follows.
    const newest = appStore.getState()
    if (sinkRef.current === sink && newest.board?.id === board.id && newest.layer !== layer) return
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
      queue.schedule({ sink, board, layer, toKeep: newest.toKeep ?? [] })
      return
    }
    scheduledRef.current = undefined
    // A new board, a new version, or a new place: write it now, after anything still waiting for the old one.
    void queue.flush().then(() => {
      const s = appStore.getState()
      if (s.board && s.layer && sinkRef.current === sink) {
        queue.schedule({ sink, board: s.board, layer: s.layer, toKeep: s.toKeep ?? [] })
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

  // A folder can go while the page is open, so the start screen asks again when it comes back.
  const onStart = phase !== 'starting' && !board
  useEffect(() => {
    if (onStart) void refreshRecent()
  }, [onStart, refreshRecent])

  /** One click on a recent folder. */
  const openRecent = useCallback(
    (key: string) => {
      const opening = recent.open(key)
      const row = recent.find(key)
      if (!opening || !row) return
      void opening
        .then((opened) => {
          if (opened === 'gone') {
            recent.markGone(key)
            // On the start screen the row says it. Over a board, only the notice does.
            if (appStore.getState().board) notice(goneMessage(row.path))
          } else if (opened === 'unreadable') {
            recent.markUnreadable(key)
            if (appStore.getState().board) notice(unreadableMessage(row.path))
          } else if (opened === 'stopped') notice(STOPPED_NOTICE)
          else return openFolderNow(opened.folder)
        })
        .catch(() => notice(`Could not open ${plain(row.name)}.`))
    },
    [appStore, notice, openFolderNow, recent],
  )

  const forgetRecent = useCallback(
    (key: string) => {
      const row = recent.find(key)
      void recent
        .forget(key)
        .then(() => {
          // The title that said this folder is gone has nothing left to say.
          setFolder((now) => (row && now?.state === 'gone' && now.name === row.name && now.path === row.path ? undefined : now))
        })
        .catch(() => notice('Could not remove that folder from the list.'))
    },
    [notice, recent],
  )

  const writeFolderFile = useCallback<WorkspaceApi['writeFolderFile']>(
    async (file, text, options = {}) => {
      // A folder is open only after the board code loaded.
      if (!folder || folder.state === 'gone') return false
      return boardCode().layerFile.writeKept(folder.folder, file, text, options)
    },
    [folder],
  )

  /** Asks the browser to keep what it stores. It asks once, when a board is kept in the browser. Some browsers allow it only in the turn of a click. */
  const askToKeep = useCallback(() => {
    if (askedToKeep.current) return
    askedToKeep.current = true
    void Promise.resolve(navigator.storage?.persist?.()).catch(() => {})
  }, [])

  /** Opens the text of a bare board, as an example is. Its notes are kept in this browser. */
  const openChecked = useCallback(
    (code: BoardCode, fileName: string, text: string) => {
      const parsed = code.parseBoard(text)
      if (!parsed.ok) {
        dispatch({ type: 'openFailed', fileName, errors: parsed.errors, ...(parsed.omitted === undefined ? {} : { omitted: parsed.omitted }) })
        return
      }
      const action = { type: 'boardOpened', board: parsed.board, warnings: parsed.warnings } as const
      askToKeep()
      const gen = ++generation.current
      const { clear, free, go } = leaveOpen(gen)
      const { id } = action.board
      const { board: b, layer: l } = appStore.getState()
      const open = b?.id === id && l ? { board: b, layer: l } : undefined
      const store = storeRef.current
      /** A board keeps the notes already here and shows what changed. */
      const take = (existing: { board: Board; layer: Layer | undefined } | undefined) => {
        go()
        leaveTab()
        setOrigin(isExampleBoard(id) ? 'example' : 'file')
        dispatch({ ...action, layer: existing?.layer, previous: existing?.board })
      }
      // The notes of a board from a folder stay in that folder. This browser may keep notes of its own for the board, maybe saved by
      // another tab since this one listed the boards.
      const fromFolder = open !== undefined && sinkRef.current.kind === 'folder' && store !== undefined
      // The notes on the page stay when the board is the one that is open.
      if (open && !fromFolder) {
        take(open)
        return
      }
      const unread = unreadNotes(action.board.title)
      /** What this browser keeps for the board, or nothing when it or its notes could not be read, which is said: the board never replaces them. */
      const load = async (from: BoardStore) => {
        try {
          const raw = await from.loadBoard(id)
          const stored = checkStored(code, raw)
          // Notes under a board that no longer reads are not checked, so they count as unread.
          const unreadable = stored.ok ? stored.layerProblem : raw?.layer !== undefined
          if (!unreadable) return { raw, stored }
          if (gen === generation.current) sayUnread(id, unread)
        } catch (error) {
          if (gen === generation.current) sayUnread(id, `${unread} ${asStorageError(error).message}`)
        }
      }
      void (async () => {
        let kept: Awaited<ReturnType<typeof load>>
        if (fromFolder) {
          kept = await load(store)
          if (!kept || gen !== generation.current) return
          // With no notes of its own here, the notes on the page come along, as they do for a board from this browser.
          if (!kept.stored.ok || !kept.stored.layer || !hasUserWork(kept.stored.layer)) {
            const { board: b, layer: l } = appStore.getState()
            if (b?.id === id && l) take({ board: b, layer: l })
            return
          }
        }
        do {
          if (!clear() && !(await free())) return
          if (store) {
            kept = await load(store)
            if (!kept) return
          }
          if (gen !== generation.current) return
        } while (!clear())
        if (kept?.raw !== undefined && !kept.stored.ok) notice(`Could not read the saved copy of "${id}", so it opened without it.`)
        take(kept?.stored.ok ? kept.stored : undefined)
        if (kept?.stored.ok && kept.stored.upgraded) alsoNotice(kept.stored.upgraded)
      })()
    },
    [alsoNotice, appStore, askToKeep, dispatch, leaveOpen, leaveTab, notice, sayUnread],
  )

  const openText = useCallback(
    (fileName: string, text: string) => {
      const code = loadedBoardCode()
      if (code && phase !== 'starting') {
        openChecked(code, fileName, text)
        return
      }
      // The code of a board or the store is not here yet, so the click asks to keep the board now, and the last click wins while
      // they load. A board that opened before the store would come without the notes that are kept there, and save over them.
      if (!code || code.parseBoard(text).ok) askToKeep()
      const claimed = ++generation.current
      Promise.all([loadBoardCode(), storage.settled]).then(
        ([loaded]) => {
          if (claimed === generation.current) openChecked(loaded, fileName, text)
        },
        () => {
          if (claimed === generation.current) notice(CODE_FAILED)
        },
      )
    },
    [askToKeep, notice, openChecked, phase, storage],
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
      .then(() => {
        // The drafts of a board go with it, once it is gone.
        void loadBoardCode().then(
          ({ draftScope, dropDrafts }) => dropDrafts(draftScope(undefined, target.id)),
          () => undefined,
        )
        return refreshList()
      })
      .catch((error: unknown) => notice(`Could not delete the board. ${asStorageError(error).message}`))
  }, [appStore, deleting, dispatch, markPersisted, notice, refreshList])

  const exportNow = useCallback(() => {
    const { board: b, layer: l } = appStore.getState()
    if (!b || !l) return
    try {
      const now = new Date()
      const { makeExport, serializeExport } = boardCode()
      downloadText(`anatomy-${b.id}-${stamp(now)}.json`, serializeExport(makeExport(b, l, now)))
      toast('Downloaded')
    } catch {
      notice(DOWNLOAD_FAILED)
    }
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
    // Before the caller says how it went, so its message is not held back by the error.
    if (saved) toast.clearError('saved')
    return saved
  }, [])

  // The bridge tells the page once that its server stopped, and once that it is back. The notice says it where the user is
  // looking, whatever failed first.
  useEffect(
    () =>
      server.listen({
        stopped: () => {
          setStopped(true)
          alsoNotice(STOPPED_NOTICE)
        },
        back: () => {
          setStopped(false)
          dispatch({ type: 'dismissWarnings', message: STOPPED_NOTICE })
          void retrySave().then((saved) => {
            if (saved) toast('Anatomy is back. Your work is saved.')
          })
        },
      }),
    [alsoNotice, dispatch, retrySave, server],
  )

  const save: SaveState = useMemo(() => {
    if (!board) return { kind: 'none' }
    if (sink.kind === 'browser' && phase === 'unavailable' && unavailable) return { kind: 'error', error: unavailable, startFailed: true }
    if (typeof queueStatus === 'object') return { kind: 'error', error: queueStatus.error }
    const clean = persisted?.sink === sink && (sink.kind === 'folder' || persisted.board === board) && persisted.json === layerJson
    const busy = queueStatus === 'pending' || queueStatus === 'saving'
    if (busy || clean) return busy ? { kind: 'saving' } : { kind: 'saved', where: sink.kind }
    return persisted?.sink === sink && persisted.gone ? { kind: 'unsaved' } : { kind: 'saving' }
  }, [board, sink, phase, unavailable, queueStatus, persisted, layerJson])

  // An error that said the work is not saved goes once it is.
  useEffect(() => {
    if (save.kind === 'saved') toast.clearError('saved')
  }, [save.kind])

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
      folder: statusOf(folder),
      folderPath: folder && ('folder' in folder ? folder.folder.path : folder.path),
      origin: board ? origin : undefined,
      starting: phase === 'starting',
      unavailable,
      save,
      stopped,
      saved,
      unread,
      deleting,
      leaving: leaving?.title,
      resolveLeaving,
      leave,
      // With no storage there is nothing to list.
      listed: phase === 'unavailable' || (savedListed && recent.listed),
      recentFolders: recent.rows,
      recentFolder: recent.folderOf,
      openRecent,
      forgetRecent,
      writeFolderFile,
      openText,
      openSaved,
      askDelete: setDeleting,
      confirmDelete,
      downloadSaved,
      exportNow,
      retrySave,
    }),
    [
      folder,
      board,
      origin,
      phase,
      unavailable,
      save,
      stopped,
      saved,
      unread,
      savedListed,
      recent.listed,
      deleting,
      leaving,
      resolveLeaving,
      leave,
      recent.rows,
      recent.folderOf,
      openRecent,
      forgetRecent,
      writeFolderFile,
      openText,
      openSaved,
      confirmDelete,
      downloadSaved,
      exportNow,
      retrySave,
    ],
  )
  // A question that is replaced or left behind (a second ask, or the page closing) ends as a cancel.
  return <WorkspaceContext.Provider value={api}>{children}</WorkspaceContext.Provider>
}
