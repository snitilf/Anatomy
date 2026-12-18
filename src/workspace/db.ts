import type { Board } from '../board/schema'
import type { Layer } from '../layer/model'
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
const RECENT_FOLDERS = 'recentFolders'
const FOLDER_IDS = 'folderIds'

/** The most folders the list of recent folders holds. */
export const MAX_RECENT_FOLDERS = 5
/** The most picked folders that keep an ID. The one used longest ago goes first, and gets a new ID when it comes back. */
export const MAX_FOLDER_IDS = 32
const FOLDER_ID = /^[0-9a-f]{32}$/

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
  saveLayer(layer: Layer): Promise<void>
  /** Removes the board and its layer in one transaction. */
  deleteBoard(id: string): Promise<void>
  getLastOpened(): Promise<LastOpened | undefined>
  setLastOpened(last: LastOpened): Promise<void>
  /** The stored handle of the repository folder. Untrusted: the caller checks what it is. */
  getFolder(): Promise<unknown>
  setFolder(handle: unknown): Promise<void>
  /**
   * The folders that were opened before, newest first, at most `MAX_RECENT_FOLDERS`, each as the value `getFolder` gives. A store
   * that only knows the remembered folder lists that one. Untrusted: the caller checks what each entry is.
   */
  getRecentFolders(): Promise<unknown[]>
  /** The same list, each entry with the time it was opened last, in milliseconds. A folder that an older page listed has none. */
  getRecentOpened(): Promise<RecentOpenedEntry[]>
  /**
   * Puts a folder first in the list and takes out the entry for the same folder. Reads and writes the list in one turn, in all
   * tabs of the browser, so two tabs that add at the same moment both keep their folder. `same` decides whether two entries name
   * one folder, and a comparison that fails says no.
   */
  rememberRecentFolder(entry: unknown, same?: SameFolder): Promise<void>
  /**
   * Writes `next` where `entry` is in the list, with the time of `entry`, for a path that the server spelled out. A folder that
   * is in the list under `next` already is merged with it, at the place that comes first.
   */
  replaceRecentFolder(entry: unknown, next: unknown, same?: SameFolder): Promise<void>
  /** Takes a folder out of the list, and out of the remembered folder when that is the same one. */
  forgetRecentFolder(entry: unknown, same?: SameFolder): Promise<void>
  /**
   * The ID that this browser keeps with a picked folder: 32 hex characters, made the first time the folder is used. Every tab that
   * has a handle of the same folder gets the same one, and a folder of the same name gets another one. A comparison that fails says
   * that the folders differ, so it costs a new ID and never gives the ID of another folder.
   */
  folderId(handle: unknown, same?: SameFolder): Promise<string>
  close(): void
}

export type SameFolder = (a: unknown, b: unknown) => Promise<boolean>

/** A folder of the list, and when it was opened last. */
export interface RecentOpenedEntry {
  readonly entry: unknown
  readonly openedAt?: number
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

/** Whether two stored folders are one folder: the same path for the bridge, `isSameEntry` for handles. */
export const sameFolder: SameFolder = async (a, b) => {
  const [first, second] = [pathOf(a), pathOf(b)]
  if (first !== undefined || second !== undefined) return first === second
  const isSameEntry = (a as { isSameEntry?: unknown } | null | undefined)?.isSameEntry
  if (typeof isSameEntry !== 'function') return false
  const same: unknown = await (isSameEntry as (other: unknown) => Promise<unknown>).call(a, b)
  return same === true
}

/** A new ID for a picked folder. */
export function newFolderId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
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
    return new StorageError('quota', 'The browser has no storage space left for this board.', { cause: error })
  }
  if (name === 'SecurityError' || name === 'InvalidAccessError') {
    return new StorageError('unavailable', 'This browser does not allow local storage here.', { cause: error })
  }
  return new StorageError('failed', fallback, { cause: error })
}

function unavailable(cause?: unknown): StorageError {
  return new StorageError('unavailable', 'This browser does not allow local storage here.', {
    cause,
  })
}

export async function openStore(factory: Pick<IDBFactory, 'open'> | undefined = typeof indexedDB === 'undefined' ? undefined : indexedDB): Promise<BoardStore> {
  if (!factory) throw unavailable()
  const db = await openDatabase(DB_NAME, factory)
  return createStore(db)
}

function openDatabase(name: string, factory: Pick<IDBFactory, 'open'>): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let request: IDBOpenDBRequest
    try {
      request = factory.open(name, DB_VERSION)
    } catch (error) {
      reject(toStorageError(error, 'Could not open local storage.'))
      return
    }
    request.onupgradeneeded = () => {
      const db = request.result
      for (const store of [BOARDS, LAYERS, META]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store)
      }
    }
    request.onblocked = () => {
      reject(new StorageError('blocked', 'Local storage is in use by another tab. Close other Anatomy tabs and try again.'))
    }
    request.onerror = () => {
      reject(toStorageError(request.error, 'Could not open local storage.'))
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
      reject(toStorageError(error, 'Local storage is not available.'))
      return
    }
    let failure: unknown
    tx.oncomplete = () => {
      try {
        resolve(read(requests))
      } catch (error) {
        reject(toStorageError(error, 'Could not read from local storage.'))
      }
    }
    tx.onerror = () => {
      failure ??= tx.error
    }
    tx.onabort = () => {
      reject(toStorageError(tx.error ?? failure, 'Could not write to local storage.'))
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
      reject(toStorageError(error, 'Could not write to local storage.'))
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
    const seen = new Set<string>()
    const items: RecentOpenedEntry[] = []
    for (const item of stored.map(toItem)) {
      const path = pathOf(item.entry)
      if (path !== undefined) {
        if (seen.has(path)) continue
        seen.add(path)
      }
      items.push(item)
    }
    return items.slice(0, MAX_RECENT_FOLDERS)
  }
  const readRecent = async (): Promise<unknown[]> => (await readItems()).map((item) => item.entry)
  const writeItems = (items: readonly RecentOpenedEntry[]) => setMeta(RECENT_FOLDERS, items.slice(0, MAX_RECENT_FOLDERS).map(toStored))
  /** The handles with their IDs, the one used last first. Anything else that is stored is left out. */
  const readIds = async (): Promise<{ handle: unknown; id: string }[]> => {
    const list = await getMeta(FOLDER_IDS)
    if (!Array.isArray(list)) return []
    return list.filter((entry): entry is { handle: unknown; id: string } => {
      const id = (entry as { id?: unknown } | null)?.id
      return typeof id === 'string' && FOLDER_ID.test(id)
    })
  }
  /** The items without the ones that are the folder of `entry`. */
  const without = async (items: readonly RecentOpenedEntry[], entry: unknown, same: SameFolder) => {
    const rest: RecentOpenedEntry[] = []
    for (const item of items) if (!(await same(entry, item.entry).catch(() => false))) rest.push(item)
    return rest
  }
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

    rememberRecentFolder(entry, same = sameFolder) {
      return inTurn(async () => writeItems([{ entry: spelled(entry), openedAt: Date.now() }, ...(await without(await readItems(), entry, same))]))
    },

    replaceRecentFolder(entry, next, same = sameFolder) {
      return inTurn(async () => {
        const merged: RecentOpenedEntry[] = []
        for (const item of await readItems()) {
          const here = (await same(entry, item.entry).catch(() => false)) ? { ...item, entry: spelled(next) } : item
          if (!(await Promise.all(merged.map((kept) => same(kept.entry, here.entry).catch(() => false)))).includes(true)) merged.push(here)
        }
        await writeItems(merged)
      })
    },

    forgetRecentFolder(entry, same = sameFolder) {
      return inTurn(async () => {
        await writeItems(await without(await readItems(), entry, same))
        const remembered = await getMeta(FOLDER)
        if (remembered !== undefined && (await same(entry, remembered).catch(() => false))) await setMeta(FOLDER, undefined)
      })
    },

    folderId(handle, same = sameFolder) {
      return inTurn(async () => {
        const list = await readIds()
        let found: { handle: unknown; id: string } | undefined
        for (const entry of list) if (!found && (await same(handle, entry.handle).catch(() => false))) found = entry
        const kept = found ?? { handle, id: newFolderId() }
        await setMeta(FOLDER_IDS, [kept, ...list.filter((entry) => entry !== found)].slice(0, MAX_FOLDER_IDS))
        return kept.id
      })
    },

    close() {
      db.close()
    },
  }
}
