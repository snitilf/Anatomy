import { LIMITS } from '../board/schema'
import { boardTooLargeMessage } from '../board/validate'
import { boardId as boardIdSchema } from '../layer/model'
import { openStore, StorageError, type BoardStore } from './db'
import { must } from '../util/must.ts'
import { folderAccess, stayAwake } from './access'
import { bridgeFolderAccess, bridgeToken, type BridgeEvents } from './bridge'

/** The files Anatomy reads and writes inside the `.anatomy` folder of a repository. */
export const ANATOMY_DIR = '.anatomy'
export const FILES = {
  /** Written by the agent. Only read here. */
  board: 'board.json',
  /** The user layer, saved a moment after each change. */
  layer: 'layer.json',
  /** A layer that could not be read, kept before it is replaced. */
  layerBackup: 'layer.backup.json',
  /** What the user sends to the agent. */
  feedback: 'feedback.json',
  /** The format notes for agents. */
  readme: 'README.md',
  /** The bundled `anatomy` tool that checks a board the way the app does. */
  script: 'anatomy.mjs',
  /** The JSON Schema of a board, for an agent's tools. */
  schema: 'board.schema.json',
} as const

/** The folder inside `.anatomy` for the topics of the authoring guide. */
export const GUIDE_DIR = 'guide'
/** The folder inside `.anatomy` for layers that are set aside. It holds a `.gitignore` that ignores the whole folder. */
export const KEPT_DIR = 'kept'
/** A topic file, `guide/<name>.md`. */
export type GuideFile = `${typeof GUIDE_DIR}/${string}.md`
/** The layer of a board that is not the one on disk now, kept until its board comes back. */
export type ParkedFile = `kept/parked.${string}.json`
/** A layer file that could not be used or merged. Written once and never replaced. */
export type CopyFile = `kept/copy.${string}.json`
export type FileName = (typeof FILES)[keyof typeof FILES] | GuideFile | ParkedFile | CopyFile

/** The SHA-256 of a file's bytes, as 64 lowercase hex characters. */
export type FileVersion = string & { readonly __brand: 'FileVersion' }

export async function versionOf(bytes: BufferSource): Promise<FileVersion> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('') as FileVersion
}

/** The version of a text, as the bytes a write puts on disk. */
export const versionOfText = (text: string): Promise<FileVersion> => versionOf(new TextEncoder().encode(text))

/** Thrown by `write` and `remove` when the file on disk is not the expected version. `actual` is null when the file is missing. */
export class FileChangedError extends Error {
  readonly file: string
  readonly actual: FileVersion | null
  constructor(file: string, actual: FileVersion | null) {
    super(`${file} changed on disk.`)
    this.name = 'FileChangedError'
    this.file = file
    this.actual = actual
  }
}

export interface WriteOptions {
  /** The version this write replaces. `null` means "only if the file does not exist". Left out: write without a check. */
  ifVersion?: FileVersion | null
}

/** Throws for a board ID that the board schema does not take, so no text from a file becomes part of a path. */
export function parkedFile(boardId: string): ParkedFile {
  if (!boardIdSchema.safeParse(boardId).success) {
    throw new StorageError('folder', `Anatomy writes only inside .anatomy, so it refused the board ID "${boardId}".`)
  }
  return `${KEPT_DIR}/parked.${boardId}.json`
}

/** The name of the kept copy of a text: `kept/copy.` plus the first 16 hex characters of its version. */
export function copyFile(version: FileVersion): CopyFile {
  return `${KEPT_DIR}/copy.${version.slice(0, 16)}.json`
}

/** The files straight inside `.anatomy`. */
const TOP_FILES = new Set<string>(Object.values(FILES))
/** A topic file name: lowercase words joined by single hyphens, then `.md`. */
const TOPIC_FILE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
const PARKED_FILE = /^parked\.([^.]+)\.json$/
const COPY_FILE = /^copy\.[0-9a-f]{16}\.json$/
const isParked = (file: string): boolean => {
  const id = PARKED_FILE.exec(file)?.[1]
  return id !== undefined && boardIdSchema.safeParse(id).success
}

/**
 * Where a file goes inside `.anatomy`: straight in it when it is one of `FILES`, in its `guide` folder when it is a topic
 * file, or in its `kept` folder when it is a parked layer or a kept copy. Throws for any other name, so no caller can reach
 * a file outside `.anatomy`, whatever name it passes.
 */
export function filePath(name: string): { dir: typeof GUIDE_DIR | typeof KEPT_DIR | undefined; file: string } {
  if (TOP_FILES.has(name)) return { dir: undefined, file: name }
  const slash = name.indexOf('/')
  const [dir, file] = [name.slice(0, Math.max(slash, 0)), name.slice(slash + 1)]
  if (dir === GUIDE_DIR && TOPIC_FILE.test(file)) return { dir, file }
  if (dir === KEPT_DIR && (COPY_FILE.test(file) || isParked(file))) return { dir, file }
  throw new StorageError('folder', `Anatomy writes only inside .anatomy, so it refused the name "${name}".`)
}

/**
 * The most bytes `read` loads for each file. The size is checked first, so a file over its limit is never read.
 * The board has the board limit. The layer grows with the user's marks, so it has room for much more. The files the app
 * writes itself are small, so a bigger one is not the app's.
 */
const READ_LIMITS: Record<string, number> = {
  [FILES.board]: LIMITS.fileBytes,
  [FILES.layer]: 16_000_000,
}
const HELPER_READ_LIMIT = 2_000_000
export const readLimit = (name: string): number => {
  if (Object.hasOwn(READ_LIMITS, name)) return must(READ_LIMITS[name])
  // A kept file holds a whole layer.
  return name.startsWith(`${KEPT_DIR}/`) ? must(READ_LIMITS[FILES.layer]) : HELPER_READ_LIMIT
}

/** A file is over the size `read` accepts. Nothing of it was read. */
export class FileTooLargeError extends Error {
  readonly file: string
  readonly size: number
  readonly limit: number
  constructor(file: string, size: number, limit: number) {
    super(
      file === FILES.board
        ? boardTooLargeMessage(size)
        : `${file} is ${size.toLocaleString('en-US')} bytes. The limit is ${limit.toLocaleString('en-US')} bytes.`,
    )
    this.name = 'FileTooLargeError'
    this.file = file
    this.size = size
    this.limit = limit
  }
}

/** Throws a `FileTooLargeError` when a file of this size is over the limit for its name. */
export function checkReadSize(name: string, size: number): void {
  const limit = readLimit(name)
  if (size > limit) throw new FileTooLargeError(name, size, limit)
}

/** Enough to tell that a file changed without reading it. */
export interface FileStamp {
  lastModified: number
  size: number
}

/** Throws unless the name is a parked layer, the only file that a page asks Anatomy to remove. */
export function checkRemove(name: string): void {
  const { dir, file } = filePath(name)
  if (dir === KEPT_DIR && !COPY_FILE.test(file)) return
  throw new StorageError('folder', `Anatomy removes only parked layers, so it refused the name "${name}".`)
}

/** A project folder that is open. Files are named inside its `.anatomy` folder. */
export interface Folder {
  readonly name: string
  /** The absolute path of the project folder. */
  readonly path: string
  /** What the other windows of this browser call this folder, as the server told it. */
  readonly key?: string
  /** Undefined when the file does not exist. */
  stat(file: FileName): Promise<FileStamp | undefined>
  /** Undefined when the file does not exist. Throws a `FileTooLargeError`, without reading the file, when it is over its limit. */
  read(file: FileName): Promise<{ text: string; stamp: FileStamp; version: FileVersion; line?: string } | undefined>
  /**
   * Creates `.anatomy`, the folder in it that the file belongs to, and the file when they are missing. Refuses any other path.
   * Resolves with the version of the bytes it wrote. Rejects with a `FileChangedError`, and leaves the file as it is, when the
   * file is not the version in `ifVersion`. A server that keeps a line for `layer.json` tells it with a read and a write: the same
   * line means that only windows of the server wrote the versions between.
   */
  write(file: FileName, text: string, options?: WriteOptions): Promise<{ version: FileVersion; line?: string }>
  /** Removes a parked layer. Does nothing when the file is missing. Rejects with a `FileChangedError` when it is another version. */
  remove(file: ParkedFile, options: { ifVersion: FileVersion }): Promise<void>
  /**
   * Whether the folder itself is not there any more. False when it is there, and when the answer cannot be found out: it may
   * not be read, or the server does not answer. Absent in a folder that cannot tell.
   */
  gone?(): Promise<boolean>
  /** The safety copies that the local server keeps of the layers of this folder's boards (ADR 0013). Absent where there are none. */
  readonly copies?: SafetyCopies
}

/** One safety copy of a layer, as the local server lists it. Its `folder` is a path that the server saw, and only data. */
export interface SafetyCopy {
  readonly id: string
  /** The folder whose layer this copies. */
  readonly folder: string
  /** Whether it is a copy of the open folder. */
  readonly here: boolean
  readonly savedAt: Date
  /** How many items of the user it holds. */
  readonly items: number
}

/** The safety copies of one folder's boards. The server answers only for the board that the folder holds. */
export interface SafetyCopies {
  /** The copies of the board, of this folder and of other folders with the same board. */
  list(boardId: string): Promise<readonly SafetyCopy[]>
  /** The text of one copy, or undefined when it is gone or too large. */
  read(boardId: string, id: string): Promise<string | undefined>
}

/** What is left of a remembered folder that is not there any more. */
export interface GoneFolder {
  readonly kind: 'gone'
  readonly name: string
  readonly path: string
  /** The folder is there but may not be read, which is another thing to say than that it is gone. */
  readonly unreadable?: true
}

/** Whether a recalled folder is only what is left of one that is gone. */
export const isGoneFolder = (found: Folder | GoneFolder): found is GoneFolder => 'kind' in found

/** What opening a recent folder gives: the folder, or why it did not open. `unreadable` is for a folder that the system does not let this app read. */
export type RecentOpened = { folder: Folder } | 'gone' | 'unreadable' | 'stopped'

/** One folder of the list of recent folders. */
export interface RecentFolder {
  /** The same for the same entry in one list, and different for another. */
  readonly key: string
  readonly name: string
  /** The absolute path. */
  readonly path: string
  /** When the folder was opened last, in milliseconds. Absent for a folder that an older page listed. */
  readonly openedAt?: number
  /** The folder is older than the list of recent folders: only the home page shows it. */
  readonly older?: true
  /** Whether the folder is not there any more. False while that cannot be found out. */
  gone(): Promise<boolean>
  /** Whether the folder is there but the system does not let this app read it. */
  unreadable(): Promise<boolean>
  /** The folder that the check behind `gone` opened already, or undefined when it is gone or may not be read. It is no new way to read. */
  folder?(): Promise<Folder | undefined>
  /** Opens the folder. */
  open(): Promise<RecentOpened>
  /** Takes the folder out of the list. */
  forget(): Promise<void>
}

/** Where folders come from: the command that opened the page, the folder of this tab, and the folder remembered from the last visit. */
export interface FolderAccess {
  remember(folder: Folder | undefined): Promise<void>
  recall(): Promise<Folder | GoneFolder | undefined>
  /** The folders opened before, newest first. Undefined where the access keeps no list. */
  recent?(): Promise<RecentFolder[]>
  /** The folder a launch ticket or this tab names, or why a ticket was refused. Undefined when there is none. A ticket is answered once, and then the tab. */
  launched?(): Promise<{ folder: Folder } | { notice: string } | undefined>
  /** The tab shows a board that is in no folder now. What the browser opened last is not touched. */
  leave?(): void
}

/** Runs one step with its own connection to the browser database. */
export async function withStore<T>(work: (store: BoardStore) => Promise<T>): Promise<T> {
  const store = await openStore()
  try {
    return await work(store)
  } finally {
    store.close()
  }
}

/** How this page opens folders: through the bridge of the server that served it. A page with no such server, as the public demo, opens none. */
export function detectFolderAccess(doc: Document = document, events?: BridgeEvents): FolderAccess | undefined {
  const token = bridgeToken(doc)
  if (token === undefined) return undefined
  const bridge = bridgeFolderAccess(token, undefined, events)
  stayAwake(bridge.ping)
  return folderAccess(bridge)
}
