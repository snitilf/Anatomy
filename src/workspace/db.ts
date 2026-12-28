import type { Board } from '../board/schema'
import type { StoredLayer } from '../layer/model'
import { normalPath } from './normalPath'

/** The one browser database. Databases of earlier versions ("anatomy-home", "anatomy-work") are left as they are. */
export const DB_NAME = 'anatomy'

export interface SavedBoard {
  board: Board
  savedAt: string
}

export interface BoardSummary {
  id: string
  title: string
  revision: number
  savedAt: string
}

export type StorageErrorKind = 'unavailable' | 'quota' | 'blocked' | 'failed' | 'folder' | 'stopped' | 'gone'

export class StorageError extends Error {
  readonly kind: StorageErrorKind

  constructor(kind: StorageErrorKind, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'StorageError'
    this.kind = kind
  }
}

const DB_VERSION = 1
const BOARDS = 'boards'
const LAYERS = 'layers'
const META = 'meta'
/** Where `META` holds the layer of a board as an earlier version of Anatomy saved it. */
const layerBefore = (boardId: string) => `layerBefore:${boardId}`
const LAST_OPENED = 'lastOpened'
const FOLDER = 'folder'
const PREVIEWS = 'mapPreviews'
const RECENT_FOLDERS = 'recentFolders'
const OLDER_FOLDERS = 'olderFolders'
/** Where `META` holds what this browser saved or saw last of the layer of a folder. */
const seen = (key: string) => `seen:${key}`

/** The most folders the list of recent folders holds. */
export const MAX_RECENT_FOLDERS = 5
/** The most folders kept beside that list, of the ones that fell off its end. */
const MAX_OLDER_FOLDERS = 25
/** The most folders the two lists hold together, which the home page shows. */
export const MAX_WALL_FOLDERS = MAX_RECENT_FOLDERS + MAX_OLDER_FOLDERS

/** What to open again after a reload: a board saved in this browser, or the repository folder. */
export type LastOpened = { mode: 'file'; boardId: string } | { mode: 'folder' }

export interface BoardStore {
  /** Newest save first. */
  listBoards(): Promise<BoardSummary[]>
  /**
   * Returns the stored objects exactly as they were read.
   * Stored data is untrusted: the user or another tab may have edited it,
   * and an older version of the app may have written it.
   * The caller must validate both values before using them.
   */
  loadBoard(id: string): Promise<{ board: unknown; layer: unknown } | undefined>
  saveBoard(board: Board): Promise<void>
  saveLayer(layer: StoredLayer): Promise<void>
  /** Removes the board and its layer in one transaction. */
  deleteBoard(id: string): Promise<void>
  getLastOpened(): Promise<LastOpened | undefined>
  setLastOpened(last: LastOpened): Promise<void>
  /** What is stored of the folder that was open. Untrusted: the caller checks what it is. */
  getFolder(): Promise<unknown>
  setFolder(folder: unknown): Promise<void>
  /**
   * The folders that were opened before, newest first, at most `MAX_RECENT_FOLDERS`, each as the value `getFolder` gives. A store
   * that only knows the remembered folder lists that one. Untrusted: the caller checks what each entry is.
   */
  getRecentFolders(): Promise<unknown[]>
  /** The same list, each entry with the time it was opened last, in milliseconds. A folder that an older page listed has none. */
  getRecentOpened(): Promise<RecentOpenedEntry[]>
  /**
   * That list, and after it the older folders: the ones that fell off its end, newest first, each marked `older`. Losing the
   * older ones loses no work, so a stored value that does not read gives none.
   */
  getAllOpened(): Promise<RecentOpenedEntry[]>
  /**
   * Puts a folder first in the list and takes out the entry for the same path. The one that falls off the end goes first among
   * the older ones. Reads and writes the lists in one turn, in all tabs of the browser, so two tabs that add at the same moment
   * both keep their folder.
   */
  rememberRecentFolder(entry: unknown): Promise<void>
  /**
   * Writes `next` where `entry` is in either list, with the time of `entry`, for a path that the server spelled out. A folder that
   * is listed under `next` already is merged with it, at the place that comes first.
   */
  replaceRecentFolder(entry: unknown, next: unknown): Promise<void>
  /** Takes a folder out of both lists, and out of the remembered folder when that is the same one. */
  forgetRecentFolder(entry: unknown): Promise<void>
  /** The pictures of the maps of the recent folders, as stored. Untrusted: the caller checks what it is. Losing them loses nothing. */
  getPreviews(): Promise<unknown>
  setPreviews(value: unknown): Promise<void>
  /** What this browser keeps of a folder's layer (`app/lostWork.ts`). Untrusted: the caller checks what it is. */
  getSeen(key: string): Promise<unknown>
  /** Reads that record and writes what `change` makes of it, in one transaction. Undefined writes nothing. */
  updateSeen(key: string, change: (before: unknown) => unknown): Promise<void>
  close(): void
}

/** A folder of the list, and when it was opened last. */
export interface RecentOpenedEntry {
  readonly entry: unknown
  readonly openedAt?: number
  /** The folder is not in the list of recent folders any more. */
  readonly older?: true
}

const pathOf = (value: unknown): string | undefined =>
  typeof value === 'object' && value !== null && typeof (value as { bridgePath?: unknown }).bridgePath === 'string'
    ? normalPath((value as { bridgePath: string }).bridgePath)
    : undefined

/** The entry with its path in one spelling. An entry that is not a path is left as it is. */
const spelled = (entry: unknown): unknown => {
  const path = pathOf(entry)
  return path === undefined ? entry : { ...(entry as object), bridgePath: path }
}

/** How a folder of the list is stored when its time is known. A folder that a page of before the times listed is stored as it is. */
const isTimed = (item: unknown): item is { entry: unknown; openedAt: number } =>
  typeof item === 'object' && item !== null && 'entry' in item && typeof (item as { openedAt?: unknown }).openedAt === 'number'

const toItem = (item: unknown): RecentOpenedEntry => (isTimed(item) ? { entry: spelled(item.entry), openedAt: item.openedAt } : { entry: spelled(item) })
const toStored = ({ entry, openedAt }: RecentOpenedEntry): unknown => (openedAt === undefined ? entry : { entry, openedAt })

/** Whether two stored folders are one folder: the same path. */
const sameFolder = (a: unknown, b: unknown): boolean => {
  const path = pathOf(a)
  return path !== undefined && path === pathOf(b)
}

/** The items with one entry for each path, at the place of the first. What is no path is kept as it is. */
const onePerPath = (items: readonly RecentOpenedEntry[]): RecentOpenedEntry[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    const path = pathOf(item.entry)
    if (path === undefined) return true
    if (seen.has(path)) return false
    seen.add(path)
    return true
  })
}

/** How long a turn waits for the one before it. A wait that ends fails like any other write to the store. */
const TURN_WAIT_MS = 10_000
let lastTurn: Promise<unknown> = Promise.resolve()

/** One turn at a time for the lists of folders: in every tab by the lock of the browser, and in this page by a queue where there is no lock. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const { locks } = (typeof navigator === 'undefined' ? {} : navigator) as { locks?: LockManager }
  if (locks) return locks.request('anatomy:recent-folders', { signal: AbortSignal.timeout(TURN_WAIT_MS) }, work)
  const result = lastTurn.then(work, work)
  lastTurn = result.catch(() => undefined)
  return result
}

function errorName(error: unknown): string {
  return typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : ''
}

function toStorageError(error: unknown, fallback: string): StorageError {
  if (error instanceof StorageError) return error
  const name = errorName(error)
  if (name === 'QuotaExceededError') {
    return new StorageError('quota', 'This browser is out of storage space.', { cause: error })
  }
  if (name === 'SecurityError' || name === 'InvalidAccessError') {
    return new StorageError('unavailable', 'This browser blocks storage here.', { cause: error })
  }
  return new StorageError('failed', fallback, { cause: error })
}

export async function openStore(factory: Pick<IDBFactory, 'open'> | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): Promise<BoardStore> {
  if (!factory) throw new StorageError('unavailable', 'This browser blocks storage here.')
  const db = await openDatabase(DB_NAME, factory)
  return createStore(db)
}

function openDatabase(name: string, factory: Pick<IDBFactory, 'open'>): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    try {
      request = factory.open(name, DB_VERSION)
    } catch (error) {
      reject(toStorageError(error, 'Could not open browser storage.'))
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      for (const store of [BOARDS, LAYERS, META]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store)
      }
    }
    request.onblocked = () => {
      reject(new StorageError('blocked', 'Another Anatomy tab is using browser storage. Close it and try again.'))
    }
    request.onerror = () => {
      reject(toStorageError(request.error, 'Could not open browser storage.'))
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

/**
 * Runs `work` in one transaction and resolves with its result
 * only when the transaction has committed.
 */
function transact<T>(
  db: IDBDatabase,
  stores: string[],
  mode: IDBTransactionMode,
  work: (tx: IDBTransaction) => IDBRequest | IDBRequest[] | undefined,
  read: (requests: IDBRequest[]) => T,
): Promise<T> {
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction
    let requests: IDBRequest[] = []
    try {
      tx = db.transaction(stores, mode)
    } catch (error) {
      reject(toStorageError(error, 'Could not open browser storage.'))
      return
    }
    let failure: unknown
    tx.oncomplete = () => {
      try {
        resolve(read(requests))
      } catch (error) {
        reject(toStorageError(error, 'Could not read browser storage.'))
      }
    }
    tx.onerror = () => {
      failure ??= tx.error
    }
    tx.onabort = () => {
      reject(toStorageError(tx.error ?? failure, 'Could not write to browser storage.'))
    }
    try {
      const result = work(tx)
      requests = result === undefined ? [] : Array.isArray(result) ? result : [result]
    } catch (error) {
      failure = error
      try {
        tx.abort()
      } catch {
        // The transaction already finished.
      }
      reject(toStorageError(error, 'Could not write to browser storage.'))
    }
  })
}

function createStore(db: IDBDatabase): BoardStore {
  const getMeta = (key: string) =>
    transact(
      db,
      [META],
      'readonly',
      (tx) => tx.objectStore(META).get(key),
      ([request]): unknown => request?.result,
    )
  const setMeta = (key: string, value: unknown) =>
    transact(
      db,
      [META],
      'readwrite',
      (tx) => (value === undefined ? tx.objectStore(META).delete(key) : tx.objectStore(META).put(value, key)),
      () => undefined,
    )
  /**
   * The list as stored, or the remembered folder of a store that never kept a list. A path has one spelling, and the entries of
   * one path that an older page wrote in two are one, at the place of the first.
   */
  const readItems = async (): Promise<RecentOpenedEntry[]> => {
    const list = await getMeta(RECENT_FOLDERS)
    const stored = Array.isArray(list) ? (list as unknown[]) : list !== undefined ? [] : [await getMeta(FOLDER)].filter((folder) => folder !== undefined)
    return onePerPath(stored.map(toItem)).slice(0, MAX_RECENT_FOLDERS)
  }
  const readRecent = async (): Promise<unknown[]> => (await readItems()).map((item) => item.entry)
  /** The items without the ones that are the folder of `entry`. */
  const without = (items: readonly RecentOpenedEntry[], entry: unknown) => items.filter((item) => !sameFolder(entry, item.entry))
  /** The older folders: only paths, and none that `recent` holds, which a page of before this list can leave in both. */
  const readOlder = async (recent: readonly RecentOpenedEntry[]): Promise<RecentOpenedEntry[]> => {
    const stored = await getMeta(OLDER_FOLDERS)
    const items = Array.isArray(stored) ? (stored as unknown[]).map(toItem).filter((item) => pathOf(item.entry) !== undefined) : []
    return onePerPath(items)
      .filter((item) => !recent.some((kept) => sameFolder(kept.entry, item.entry)))
      .slice(0, MAX_OLDER_FOLDERS)
  }
  /**
   * Writes both lists in one transaction, the older one first, so a stop can never take a folder out of one list before the
   * other holds it.
   */
  const writeLists = (older: readonly RecentOpenedEntry[], recent: readonly RecentOpenedEntry[]) =>
    transact(
      db,
      [META],
      'readwrite',
      (tx) => {
        const meta = tx.objectStore(META)
        return [
          meta.put(older.slice(0, MAX_OLDER_FOLDERS).map(toStored), OLDER_FOLDERS),
          meta.put(recent.slice(0, MAX_RECENT_FOLDERS).map(toStored), RECENT_FOLDERS),
        ]
      },
      () => undefined,
    )
  return {
    listBoards() {
      return transact(
        db,
        [BOARDS],
        'readonly',
        (tx) => tx.objectStore(BOARDS).getAll(),
        ([request]) => {
          const rows = (request?.result ?? []) as SavedBoard[]
          const summaries: BoardSummary[] = []
          for (const row of rows) {
            const board = row?.board as Partial<Board> | undefined
            if (!board || typeof board.id !== 'string') continue
            summaries.push({
              id: board.id,
              title: typeof board.title === 'string' ? board.title : board.id,
              revision: typeof board.revision === 'number' ? board.revision : 0,
              savedAt: typeof row.savedAt === 'string' ? row.savedAt : '',
            })
          }
          return summaries.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0))
        },
      )
    },

    loadBoard(id) {
      return transact(
        db,
        [BOARDS, LAYERS],
        'readonly',
        (tx) => [tx.objectStore(BOARDS).get(id), tx.objectStore(LAYERS).get(id)],
        ([boardRequest, layerRequest]) => {
          const saved = boardRequest?.result as Partial<SavedBoard> | undefined
          if (saved === undefined) return undefined
          return { board: saved.board, layer: layerRequest?.result as unknown }
        },
      )
    },

    saveBoard(board) {
      const row: SavedBoard = { board, savedAt: new Date().toISOString() }
      return transact(
        db,
        [BOARDS],
        'readwrite',
        (tx) => tx.objectStore(BOARDS).put(row, board.id),
        () => undefined,
      )
    },

    saveLayer(layer) {
      return transact(
        db,
        [LAYERS, META],
        'readwrite',
        (tx) => {
          const layers = tx.objectStore(LAYERS)
          const stored = layers.get(layer.boardId)
          // A layer of an older version is kept aside, as it was, before the first save writes over it.
          stored.onsuccess = () => {
            const old = stored.result as { schemaVersion?: unknown } | undefined
            if (old && old.schemaVersion !== layer.schemaVersion) tx.objectStore(META).put(old, layerBefore(layer.boardId))
            layers.put(layer, layer.boardId)
          }
          return stored
        },
        () => undefined,
      )
    },

    deleteBoard(id) {
      return transact(
        db,
        [BOARDS, LAYERS, META],
        'readwrite',
        (tx) => [tx.objectStore(BOARDS).delete(id), tx.objectStore(LAYERS).delete(id), tx.objectStore(META).delete(layerBefore(id))],
        () => undefined,
      )
    },

    async getLastOpened() {
      const value = (await getMeta(LAST_OPENED)) as Partial<Record<string, unknown>> | undefined
      if (value?.mode === 'folder') return { mode: 'folder' }
      if (value?.mode === 'file' && typeof value.boardId === 'string') return { mode: 'file', boardId: value.boardId }
      return undefined
    },

    setLastOpened(last) {
      return setMeta(LAST_OPENED, last)
    },

    getFolder() {
      return getMeta(FOLDER)
    },

    setFolder(handle) {
      return setMeta(FOLDER, handle)
    },

    getRecentFolders: readRecent,

    getRecentOpened: readItems,

    async getAllOpened() {
      const recent = await readItems()
      const older = await readOlder(recent)
      return [...recent, ...older.map((item) => ({ ...item, older: true as const }))]
    },

    rememberRecentFolder(entry) {
      return inTurn(async () => {
        const before = await readItems()
        const recent = [{ entry: spelled(entry), openedAt: Date.now() }, ...without(before, entry)]
        const fallen = recent.slice(MAX_RECENT_FOLDERS).filter((item) => pathOf(item.entry) !== undefined)
        await writeLists([...fallen, ...without(await readOlder(before), entry)], recent)
      })
    },

    replaceRecentFolder(entry, next) {
      return inTurn(async () => {
        const renamed = (items: readonly RecentOpenedEntry[]) =>
          onePerPath(items.map((item) => (sameFolder(entry, item.entry) ? { ...item, entry: spelled(next) } : item)))
        const before = await readItems()
        const recent = renamed(before)
        const older = renamed(await readOlder(before)).filter((item) => !recent.some((kept) => sameFolder(kept.entry, item.entry)))
        await writeLists(older, recent)
      })
    },

    forgetRecentFolder(entry) {
      return inTurn(async () => {
        const recent = await readItems()
        await writeLists(without(await readOlder(recent), entry), without(recent, entry))
        if (sameFolder(entry, await getMeta(FOLDER))) await setMeta(FOLDER, undefined)
      })
    },

    getPreviews() {
      return getMeta(PREVIEWS)
    },

    setPreviews(value) {
      return setMeta(PREVIEWS, value)
    },

    getSeen(key) {
      return getMeta(seen(key))
    },

    updateSeen(key, change) {
      return transact(
        db,
        [META],
        'readwrite',
        (tx) => {
          const meta = tx.objectStore(META)
          const stored = meta.get(seen(key))
          stored.onsuccess = () => {
            const next = change(stored.result)
            if (next !== undefined) meta.put(next, seen(key))
          }
          return stored
        },
        () => undefined,
      )
    },

    close() {
      db.close()
    },
  }
}
