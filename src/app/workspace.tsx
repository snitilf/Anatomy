import { toast } from 'sonner'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Action } from './state'
import type { Board } from '../board/schema'
import { parseBoard, type BoardProblem } from '../board/validate'
import { makeExport, serializeExport } from '../layer/files'
import { emptyLayer, hasUserWork, type Layer } from '../layer/model'
import { share } from '../layer/share'
import { diffBoards } from '../layer/diff'
import { connectionLines } from '../feedback/build'
import { provideConnectionLines, readLayer, upgradeNotice } from '../layer/upgrade'
import { openStore, StorageError, type BoardStore, type BoardSummary } from '../workspace/db'
import { detectFolderAccess, FILES, FileTooLargeError, type CopyFile, type FileStamp, type Folder, type FolderAccess } from '../workspace/folder'
import type { AskPath, BridgeEvents, OpenPath } from '../workspace/bridge'
import type * as LayerFileModule from '../workspace/layerFile'
import type * as SafetyCopiesModule from './safetyCopies'
import { must } from '../util/must'
import { createSaveQueue, type SaveQueue, type SaveStatus } from '../workspace/saveQueue'
import { plain } from '../workspace/plain'
import { goneMessage, lostMessage, saveFailure, unreadableMessage } from '../workspace/recent'
import { untilReady } from '../workspace/untilReady'
import { folderKey, windowSaves, type SaveLog } from '../workspace/saveLog'
import { watchBoard, watchLayer } from '../workspace/watch'
import { writeAgentFiles } from './agentFiles'
import { downloadText } from './download'
import { FolderPathDialog } from './FolderPathDialog'
import { openFromText } from './openFile'
import { useRecentFolders } from './recentFolders'
import { startSource } from './startup'
import { useAppDispatch, useAppStore, useAppStoreApi } from './store'
import { isExampleBoard } from './examples'
import { unsavedWork, WorkspaceContext, type BoardOrigin, type FileChoice, type FolderStatus, type SaveState, type WorkspaceApi } from './workspaceContext'

/** Where the layer is saved: in this browser, next to the board, or in the repository folder. */
type Sink = { kind: 'browser' } | { kind: 'folder'; folder: Folder }

interface Job {
  sink: Sink
  board: Board
  layer: Layer
  /** Layers that this one replaces and does not hold all of. Each is a copy on the disk before this one is written. */
  toKeep: readonly Layer[]
}

/** The rules of the layer file. They load with the first folder, so they are no part of the first script. */
type LayerFileCode = typeof LayerFileModule
/** The offer of a safety copy. It loads with the first board of a folder of the bridge. */
type SafetyCopiesCode = typeof SafetyCopiesModule

/** The store of this tab, or one that keeps nothing where the browser blocks it. */
function tabStore(): SafetyCopiesModule.TabStore {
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

/** The repository folder of the page. A folder that is gone is not open: only its name and path are left to say so. */
type OpenedFolder = { folder: Folder; state: 'open' | 'missing' | 'reopen' } | { state: 'gone'; name: string; path?: string; unreadable?: true }

const statusOf = (opened: OpenedFolder | undefined): FolderStatus | undefined => {
  if (!opened) return undefined
  if ('folder' in opened) return { name: plain(opened.folder.name), state: opened.state }
  return {
    name: plain(opened.name),
    state: 'gone',
    ...(opened.path === undefined ? {} : { path: opened.path }),
    ...(opened.unreadable ? { unreadable: true } : {}),
  }
}

const BROWSER: Sink = { kind: 'browser' }

/** Said once when the server of the folder bridge stops answering. It goes by itself when the server is back. */
const STOPPED_NOTICE = 'Anatomy stopped. Start it again and keep this page open.'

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

/** A question about a folder path that is waiting for the user. */
interface PathAsk {
  open: OpenPath
  resolve: (folder: Folder | undefined) => void
}

type Stored = { ok: true; board: Board; layer: Layer | undefined; warnings: BoardProblem[]; layerProblem: boolean; upgraded?: string } | { ok: false }

// An arrow of an older layer ends on the line the map draws, which the layer cannot work out by itself.
provideConnectionLines(connectionLines)

/** Stored data is untrusted. It is checked here before the app uses any of it. */
function checkStored(raw: { board: unknown; layer: unknown } | undefined): Stored {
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
 * refreshed. It runs only with write permission, never throws, and the open does not wait for it.
 */
function refreshAgentFiles(folder: Folder, { writeKept }: LayerFileCode): void {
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
  const [queueStatus, setQueueStatus] = useState<SaveStatus>('idle')
  const [persisted, setPersisted] = useState<Persisted | undefined>()
  const [deleting, setDeleting] = useState<BoardSummary | undefined>()
  /** With the `go` of the open that waits for it. */
  const [choice, setChoice] = useState<(FileChoice & { go: () => void }) | undefined>()
  const [sink, setSink] = useState<Sink>(BROWSER)
  const [folder, setFolder] = useState<OpenedFolder | undefined>()
  const [origin, setOrigin] = useState<BoardOrigin | undefined>()

  const storeRef = useRef<BoardStore | undefined>(undefined)
  const persistedRef = useRef<Persisted | undefined>(undefined)
  /** The layer most recently handed to the save queue, until that is written. */
  const scheduledRef = useRef<Persisted | undefined>(undefined)
  /** Safety copies that could not be merged whole and wait to be kept as files, with what the page says then. */
  const restoredCopies = useRef(new WeakMap<Layer, (copy: CopyFile) => string>())
  /** What each folder that work is saved in holds in `layer.json`, as far as the page knows. */
  const layerFiles = useRef(new WeakMap<Sink, LayerFileModule.LayerFileState>())
  const layerCode = useRef<LayerFileCode | undefined>(undefined)
  /** Places that the page left while a save merged there. What still waits for them gets the merge first. */
  const adrift = useRef(new WeakMap<Sink, Adrift>())
  /** A folder whose next board waits until the notes of the open one are saved. */
  const pendingOpen = useRef<Folder | undefined>(undefined)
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
  }, [])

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
      if (toKeep.length === 0 && share(theirs, layer) === theirs) return layer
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
        const code = must(layerCode.current)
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
        if (!store) throw new StorageError('unavailable', 'This browser does not allow local storage here.')
        const done = persistedRef.current
        if (done?.sink !== job.sink || done.board !== job.board) {
          await store.saveBoard(job.board)
          await store.setLastOpened({ mode: 'file', boardId: job.board.id })
        }
        await store.saveLayer(layer)
      }
      // The write is confirmed. Only now does the toolbar say "saved".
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
    [alsoNotice, appStore, dispatch, refreshList, saveLog, takeIn],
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
      // Words typed into a note belong to the board that is open, so they are saved with it, as Save would.
      dispatch({ type: 'typedSaved' })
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
    [appStore, dispatch, saveOpen, unsavedJob],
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

  /** Opens a board from this browser's storage. */
  const openStored = useCallback(
    async (id: string, options: { quiet?: boolean } = {}) => {
      const store = storeRef.current
      if (!store) return
      const gen = ++generation.current
      const { clear, free, go } = leaveOpen(gen)
      let raw
      // The board may be the one that is open, so what is read before the last change was saved is read again.
      do {
        if (!(await free())) return
        try {
          raw = await store.loadBoard(id)
        } catch (error) {
          if (gen === generation.current && !options.quiet) notice(`That board could not be read from this browser. ${asStorageError(error).message}`)
          return
        }
        if (gen !== generation.current) return
      } while (!clear())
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
    [dispatch, leaveFolder, leaveOpen, leaveTab, markPersisted, notice],
  )

  /**
   * Offers the notes of a safety copy once, for a board that opened in a folder of the bridge with no work of the user (ADR 0013).
   * The offer goes when anything else opens, and when the user starts work first: a board with notes never shows one.
   * Its action merges the copy into the open layer, which the next save writes, so nothing that is there is replaced. The base of
   * the merge is the layer the board opened with, so what the user did not change since comes from the copy, places included.
   */
  const offerCopies = useCallback(
    (target: Folder, opened: Board, sink: Sink, gen: number) => {
      const { copies } = target
      const base = appStore.getState().layer
      if (!copies || !base) return
      const where = target.key ?? target.path ?? target.name
      const tab = tabStore()
      const current = () => gen === generation.current && sinkRef.current === sink && appStore.getState().board?.id === opened.id
      const empty = () => {
        const { layer } = appStore.getState()
        return layer !== undefined && !hasUserWork(layer)
      }
      if (!empty()) return
      void (async () => {
        let offers: SafetyCopiesCode
        try {
          offers = await import('./safetyCopies')
        } catch {
          return
        }
        if (!current() || offers.wasDismissed(tab, opened.id, where)) return
        const found = await offers.findOffer(copies, opened)
        const code = layerCode.current
        if (!found || !code || !current() || !empty()) return
        const { message, label } = offers.offerNotice(found.copy)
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
              dispatch({ type: 'copyRestored', base, copy: found.layer, merge: code.mergeLayers, now: new Date() })
              // A copy that could not be merged is kept as a file by the next save, which a layer with no change would not start.
              const after = appStore.getState()
              for (const kept of after.toKeep ?? []) if (!waiting.includes(kept)) restoredCopies.current.set(kept, offers.keptRestore)
              if (after.board && after.layer && after.toKeep?.length) {
                scheduledRef.current = { sink, board: after.board, json: JSON.stringify(after.layer) }
                queueRef.current?.schedule({ sink, board: after.board, layer: after.layer, toKeep: after.toKeep })
              }
            },
            dismissed: () => offers.rememberDismissed(tab, opened.id, where),
          },
        })
      })()
    },
    [appStore, dispatch],
  )

  /** Opens the board in a repository folder, reads the layer next to it, and starts watching for new revisions. */
  const openFolderNow = useCallback(
    async (target: Folder, { onlyWhenSaved = false }: { onlyWhenSaved?: boolean } = {}): Promise<void> => {
      const gen = ++generation.current
      const waiting = pendingOpen.current
      pendingOpen.current = undefined
      const { clear, free, go } = leaveOpen(gen, onlyWhenSaved ? () => (pendingOpen.current = target) : undefined)
      if (!(await free())) {
        // The user stays, so what waited for the notes to be saved waits on.
        if (gen === generation.current) pendingOpen.current ??= waiting
        return
      }
      let code: LayerFileCode
      try {
        code = layerCode.current ??= await import('../workspace/layerFile')
      } catch {
        if (gen === generation.current) notice(`Anatomy could not read the folder ${plain(target.name)}.`)
        return
      }
      if (gen !== generation.current) return
      let file: { text: string; stamp: FileStamp } | undefined
      let tooLarge: FileTooLargeError | undefined
      /** A folder that is not there cannot be read, and has no board: that is said as such, never as a missing board. */
      const sayGone = async (): Promise<boolean> => {
        if (!(await target.gone?.().catch(() => false))) return false
        if (gen !== generation.current) return true
        const message = goneMessage(target.name, target.path)
        // A board that is open stays: the folder that was asked for is not there, and that is all there is to say.
        if (appStore.getState().board) notice(message)
        else {
          go()
          leaveFolder()
          setFolder({ state: 'gone', name: target.name, ...(target.path === undefined ? {} : { path: target.path }) })
        }
        return true
      }
      try {
        file = await target.read(FILES.board)
      } catch (error) {
        if (error instanceof FileTooLargeError) tooLarge = error
        else {
          if (gen === generation.current && !(await sayGone())) notice(`Anatomy could not read the folder ${plain(target.name)}.`)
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
            const next: LayerFileModule.LayerFileState = { ...known, version, base: theirs, ...(place ? { place } : {}) }
            if (line === undefined) delete next.line
            else next.line = line
            layerFiles.current.set(sink, next)
            const held = takeIn(sink, base, theirs, code)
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
            if (problem.board.id === open.id) pendingOpen.current = undefined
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
        setFolder({ folder: target, state: 'open' })
        dispatch({ type: 'closed' })
        dispatch({ type: 'openFailed', fileName: `${plain(target.name)}/.anatomy/${FILES.board}`, errors: [{ path: '', message: tooLarge.message }] })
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
        setFolder({ folder: target, state: 'open' })
        dispatch({ type: 'closed' })
        dispatch({
          type: 'openFailed',
          fileName: `${plain(target.name)}/.anatomy/${FILES.board}`,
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
      // What the user adds meanwhile belongs to the board that is open. When that is saved in this folder, the file is another one.
      do {
        if (!(await free())) return
        held = persistedRef.current
        try {
          found = await code.openLayerFile(target, parsed.board, saveLog)
        } catch {
          found = undefined
        }
        if (gen !== generation.current) return
        if (!found) {
          notice(`Anatomy could not read ${FILES.layer} in ${plain(target.name)}, so the board was not opened.`)
          return
        }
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
      if (!found.state.blocked) offerCopies(target, parsed.board, sinkRef.current, gen)
    },
    [access, alsoNotice, appStore, dispatch, leaveFolder, leaveOpen, markPersisted, notice, offerCopies, refreshRecent, saveLog, stopWatch, switchSink, takeIn],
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
      }
      if (!live) {
        store?.close()
        return
      }
      if (store) {
        storeRef.current = store
        setPhase('ready')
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
      const source = await startSource({
        async lastOpened() {
          const last = await store?.getLastOpened()
          return untouched() ? last : undefined
        },
        access,
      })
      if (untouched()) {
        if (source.kind === 'file') await openStored(source.id, { quiet: true })
        else if (source.kind === 'folder') await openFolderNow(source.folder)
        else if (source.kind === 'reopen') setFolder({ folder: source.folder, state: 'reopen' })
        else if (source.kind === 'gone')
          setFolder({
            state: 'gone',
            name: source.name,
            ...(source.path === undefined ? {} : { path: source.path }),
            ...(source.unreadable ? { unreadable: true } : {}),
          })
      }
      // It stands beside what the open said, which may be why nothing opened.
      // The title of a gone folder says it already, so a notice that says the same adds nothing.
      const repeats = source.kind === 'gone' && source.notice === lostMessage(source.name, source.path, source.unreadable)
      if (live && source.notice !== undefined && !repeats) alsoNotice(source.notice)
    })()
    return () => {
      live = false
      shutdown()
    }
  }, [access, alsoNotice, openFolderNow, openStored, refreshRecent, refreshList, shutdown])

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

  const openFolder = useCallback(() => {
    if (!access) return
    void access
      .pick()
      .then((picked) => (picked ? openFolderNow(picked) : undefined))
      .catch(() => notice('Anatomy could not open that folder.'))
  }, [access, notice, openFolderNow])

  const reopenFolder = useCallback(() => {
    const remembered = folder && 'folder' in folder ? folder.folder : undefined
    if (!remembered) return
    void remembered
      .permission(true)
      .then((permission) => (permission === 'granted' ? openFolderNow(remembered) : undefined))
      .catch(() => notice(`Anatomy could not open ${plain(remembered.name)}.`))
  }, [folder, notice, openFolderNow])

  /** One click on a recent folder. The folder is asked for in the click itself, because a browser asks for permission only there. */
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
            if (appStore.getState().board) notice(goneMessage(row.name, row.path))
          } else if (opened === 'unreadable') {
            recent.markUnreadable(key)
            if (appStore.getState().board) notice(unreadableMessage(row.name, row.path))
          } else if (opened === 'stopped') notice(STOPPED_NOTICE)
          else if (opened !== 'denied') return openFolderNow(opened.folder)
        })
        .catch(() => notice(`Anatomy could not open ${plain(row.name)}.`))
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
        .catch(() => notice('Anatomy could not remove that folder from the list.'))
    },
    [notice, recent],
  )

  const writeFolderFile = useCallback<WorkspaceApi['writeFolderFile']>(
    async (file, text, options = {}) => {
      if (!folder || folder.state === 'gone' || folder.state === 'reopen' || !layerCode.current) return false
      return layerCode.current.writeKept(folder.folder, file, text, options)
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
      // A board that is opened from a file is kept in this browser. Some browsers allow the request only in the turn of a click, so it is made before anything waits.
      if (!askedToKeep.current) {
        askedToKeep.current = true
        void Promise.resolve(navigator.storage?.persist?.()).catch(() => {})
      }
      const gen = ++generation.current
      const { clear, free, go } = leaveOpen(gen)
      const { id } = action.board
      const { board: b, layer: l } = appStore.getState()
      const open = b?.id === id && l ? { board: b, layer: l } : undefined
      const store = storeRef.current
      const take = (next: Action) => {
        go()
        leaveTab()
        setOrigin(from)
        dispatch(next)
      }
      const decide = (existing: { board: Board; layer: Layer | undefined } | undefined) => {
        // A bare board keeps the notes already here and shows what changed.
        if (!action.layer) {
          take({ ...action, layer: existing?.layer, previous: existing?.board })
          return
        }
        if (existing?.layer && hasUserWork(existing.layer) && JSON.stringify(existing.layer) !== JSON.stringify(action.layer)) {
          setChoice({ title: action.board.title, file: action, origin: from, existing: { board: existing.board, layer: existing.layer }, go })
          return
        }
        take(existing ? { ...action, previous: existing.board } : action)
      }
      // The notes of a board from a folder stay in that folder. This browser may keep notes of its own for the board, maybe saved by
      // another tab since this one listed the boards.
      const fromFolder = open !== undefined && sinkRef.current.kind === 'folder' && store !== undefined
      // The notes on the page stay when the file is the board that is open.
      if (open && !fromFolder) {
        decide(open)
        return
      }
      const unread = `The notes this browser keeps for "${action.board.title}" could not be read, so the file was not opened.`
      /** What this browser keeps for the board, or nothing when it could not be read, which is said: the file never replaces it. */
      const load = async (from: BoardStore) => {
        try {
          return { raw: await from.loadBoard(id) }
        } catch (error) {
          if (gen === generation.current) notice(`${unread} ${asStorageError(error).message}`)
        }
      }
      void (async () => {
        let raw: Awaited<ReturnType<BoardStore['loadBoard']>>
        if (fromFolder) {
          const got = await load(store)
          if (!got || gen !== generation.current) return
          raw = got.raw
          const stored = checkStored(raw)
          if (stored.ok && stored.layerProblem) {
            notice(unread)
            return
          }
          // With no notes of its own here, the notes on the page come along, as they do for a board from this browser.
          if (!stored.ok || !stored.layer || !hasUserWork(stored.layer)) {
            const { board: b, layer: l } = appStore.getState()
            if (b?.id === id && l) decide({ board: b, layer: l })
            return
          }
        }
        do {
          if (!clear() && !(await free())) return
          if (store) {
            const got = await load(store)
            if (!got) return
            raw = got.raw
          }
          if (gen !== generation.current) return
        } while (!clear())
        const stored = checkStored(raw)
        if (raw !== undefined && !stored.ok) notice(`What this browser had saved for "${id}" could not be read, so the file opened without it.`)
        if (stored.ok) decide({ board: stored.board, layer: stored.layer })
        else take(action)
        if (stored.ok && stored.upgraded) alsoNotice(stored.upgraded)
      })()
    },
    [alsoNotice, appStore, dispatch, leaveOpen, leaveTab, notice],
  )

  const resolveChoice = useCallback(
    (use: 'file' | 'browser' | undefined) => {
      const pending = choice
      setChoice(undefined)
      if (!pending || use === undefined) return
      const layer = use === 'file' ? pending.file.layer : pending.existing.layer
      pending.go()
      leaveTab()
      setOrigin(pending.origin)
      dispatch({ ...pending.file, layer, previous: pending.existing.board })
    },
    [choice, dispatch, leaveTab],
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
      origin: board ? origin : undefined,
      canOpenFolder: access !== undefined,
      starting: phase === 'starting',
      unavailable,
      save,
      stopped,
      saved,
      deleting,
      choice,
      leaving: leaving?.title,
      resolveLeaving,
      leave,
      recentFolders: recent.rows,
      openRecent,
      forgetRecent,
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
      leaving,
      resolveLeaving,
      leave,
      recent.rows,
      openRecent,
      forgetRecent,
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
