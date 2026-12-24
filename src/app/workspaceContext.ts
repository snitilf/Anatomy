import { createContext, useContext } from 'react'
import { hasUserWork, type Layer } from '../layer/model'
import type { BoardSummary, StorageError } from '../workspace/db'
import { FileChangedError, FILES, type FileName, type Folder, type GuideFile } from '../workspace/folder'

/** What the toolbar says about saving. It says "saved" only after the write was confirmed. */
export type SaveState =
  | { kind: 'none' }
  | { kind: 'saving' }
  /** The file lost the work of the page, and nothing writes it until the page changes or leaves. */
  | { kind: 'unsaved' }
  | { kind: 'saved'; where: 'folder' | 'browser' }
  | { kind: 'error'; error: StorageError; startFailed?: true | undefined }

/**
 * The project folder. `open`: the app reads the board from it and saves the layer into it.
 * `missing`: it is open, but has no `.anatomy/board.json` yet.
 * `gone`: it was open last time, and is not where it was. Nothing is open.
 */
export type FolderStatus =
  /** `badBoard` is for a folder whose board cannot be read, so the page shows no map of it. */
  | { name: string; state: 'open' | 'missing'; badBoard?: boolean }
  /** `unreadable` is for a folder that is there but may not be read. */
  | { name: string; state: 'gone'; path: string; unreadable?: boolean }

/** One folder of the recent folders. A row that is `gone` has no folder to open. */
export interface RecentRow {
  key: string
  name: string
  path: string
  /** When it was opened last, in milliseconds. Absent when that is not known. */
  openedAt?: number
  /** The folder is older than the list of recent folders: the home page shows it, and the menu of the title does not. */
  older?: true
  gone: boolean
  /** The folder is there but the system does not let Anatomy read it. */
  unreadable: boolean
}

/** Where the open board came from. The top bar names it. */
export type BoardOrigin = 'folder' | 'file' | 'example'

export interface WorkspaceApi {
  folder: FolderStatus | undefined
  /** Where that folder is, when that is known. */
  folderPath?: string | undefined
  origin: BoardOrigin | undefined
  /** True while the first connection to browser storage is still being made. */
  starting: boolean
  /** Set when browser storage cannot be used at all. The app still works in memory. */
  unavailable: StorageError | undefined
  save: SaveState
  /** True while the server of the folder bridge does not answer. */
  stopped: boolean
  saved: readonly BoardSummary[]
  deleting: BoardSummary | undefined
  /** The title of the board that something else is about to replace while its changes are not saved. */
  leaving: string | undefined
  /** Answers that question. True goes on without the changes. */
  resolveLeaving: (go: boolean) => void
  /** Saves what is open and then runs `then`. At once when nothing waits, and not at all when the user stays. */
  leave: (then: () => void) => void
  /** False until the saved boards and the recent folders have been read once, so the home page does not say there is no map too early. */
  listed: boolean
  /** The folders opened before, newest first. */
  recentFolders: readonly RecentRow[]
  /** The boards of this browser whose notes could not be read when one was opened. The home page lists each, also an example. */
  unread: ReadonlySet<string>
  /** The folder of a recent row, to read from, or undefined when it is gone or may not be read. */
  recentFolder: (key: string) => Promise<Folder | undefined>
  /** Opens a recent folder. */
  openRecent: (key: string) => void
  /** Takes a recent folder out of the list. */
  forgetRecent: (key: string) => void
  /**
   * Writes a file into the open folder's `.anatomy` folder. False when no folder is open or the write failed.
   * `onlyIfMissing` leaves any existing file alone, and `keep` leaves an existing file alone when it returns true.
   */
  writeFolderFile: (
    file: Extract<FileName, 'feedback.json' | 'README.md' | 'anatomy.mjs' | 'board.schema.json'> | GuideFile,
    text: string,
    options?: { onlyIfMissing?: boolean; keep?: (existing: string) => boolean },
  ) => Promise<boolean>
  /** Opens the text of a bare board, as an example is. */
  openText: (fileName: string, text: string) => void
  openSaved: (id: string) => void
  askDelete: (board: BoardSummary | undefined) => void
  confirmDelete: () => void
  /** Saves a board that this browser keeps, with its notes, as a file. */
  downloadSaved: (id: string) => void
  exportNow: () => void
  /** Writes the failed save again. True when a write ran and was confirmed. */
  retrySave: () => Promise<boolean>
}

const nothing = () => {}

export const WorkspaceContext = createContext<WorkspaceApi>({
  folder: undefined,
  origin: undefined,
  starting: false,
  unavailable: undefined,
  save: { kind: 'none' },
  stopped: false,
  saved: [],
  deleting: undefined,
  leaving: undefined,
  resolveLeaving: nothing,
  leave: (then) => then(),
  listed: true,
  recentFolders: [],
  unread: new Set(),
  recentFolder: async () => undefined,
  openRecent: nothing,
  forgetRecent: nothing,
  writeFolderFile: async () => false,
  openText: nothing,
  openSaved: nothing,
  askDelete: nothing,
  confirmDelete: nothing,
  downloadSaved: nothing,
  exportNow: nothing,
  retrySave: async () => false,
})

export function useWorkspace(): WorkspaceApi {
  return useContext(WorkspaceContext)
}

/** True when trying the save again can help. Blocked storage needs the user to act first. */
export function canRetry(error: StorageError): boolean {
  return error.kind !== 'unavailable'
}

/**
 * True when a retry can write something: the save failed, the failure is one a second try can fix,
 * and a write is waiting. Browser storage that failed at start has no write waiting, and never connects again.
 */
export function canRetrySave(save: SaveState): boolean {
  return save.kind === 'error' && !save.startFailed && canRetry(save.error)
}

/**
 * True when closing the page now can lose work: a save is waiting or failed. Browser storage that failed at start never
 * saves anything, so only work the user made counts there.
 */
export function unsavedWork(save: SaveState, layer: Layer | undefined): boolean {
  if (save.kind === 'saving' || save.kind === 'unsaved') return true
  if (save.kind !== 'error') return false
  return !save.startFailed || (layer !== undefined && hasUserWork(layer))
}

/** The reason a save failed, in plain words. */
export function storageProblem(error: StorageError): string {
  switch (error.kind) {
    case 'quota':
      return 'This browser is out of storage space'
    case 'unavailable':
      return 'This browser blocks storage here'
    case 'blocked':
      return 'Another Anatomy tab is using browser storage'
    case 'failed':
      return error.cause instanceof FileChangedError ? `Another program keeps changing ${FILES.layer}` : 'The browser could not save'
    case 'folder':
      return 'Could not write to the folder'
    case 'stopped':
      return 'Anatomy stopped. Start it again'
    case 'gone':
      // The message names the folder, and ends in a period that the caller adds.
      return error.message.replace(/\.$/, '')
  }
}
