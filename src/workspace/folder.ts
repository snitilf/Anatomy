import { LIMITS } from '../board/schema'
import { boardTooLargeMessage } from '../board/validate'
import { boardId as boardIdSchema } from '../layer/model'
import { newFolderId, openStore, StorageError, type BoardStore } from './db'
import { must } from '../util/must.ts'
import { folderAccess, stayAwake } from './access'
import { bridgeFolderAccess, bridgeToken, type AskPath, type BridgeEvents } from './bridge'
import { recentRows } from './recent'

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
/** The file that makes the kept folder ignore itself. Written with the first kept file. No caller can name it. */
export const KEPT_IGNORE = { file: '.gitignore', text: '*\n' } as const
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

/** The version of a file with no bytes. */
const EMPTY_VERSION = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' as FileVersion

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
/**
 * The most kept copies of one folder. A full folder makes room by the rule in `kept.ts`. When it cannot, one more is refused, so the
 * save that needs it waits and nothing is dropped.
 */
export const MAX_COPIES = 200

const WRITE_FAILED = 'Anatomy could not write to the folder.'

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

const inKept = (name: string) => filePath(name).dir === KEPT_DIR
const isCopy = (name: string) => inKept(name) && COPY_FILE.test(filePath(name).file)

/** Whether a write looks at the file on disk first: when it names a version, and always for a kept file. */
export const isChecked = (name: FileName, options: WriteOptions): boolean => options.ifVersion !== undefined || inKept(name)

/**
 * Decides a checked write of a text with the version `next` over a file with the version `found`, null when it is missing.
 * Throws when the file must not be replaced. False when there is nothing to write: the same kept copy is there already.
 */
export function mayWrite(name: FileName, next: FileVersion, found: FileVersion | null, { ifVersion }: WriteOptions): boolean {
  if (name === FILES.board) throw new StorageError('folder', WRITE_FAILED, { cause: new Error('Only the agent writes the board.') })
  if (isCopy(name)) {
    if (name !== copyFile(next)) throw new StorageError('folder', WRITE_FAILED, { cause: new Error(`${name} is not the name of this text.`) })
    if (found === next) return false
    // A crash in the middle of the first write leaves the copy empty. Then there is nothing in it to lose.
    if (found === null || found === EMPTY_VERSION) return true
    throw new StorageError('folder', WRITE_FAILED, { cause: new Error(`${name} holds another text.`) })
  }
  if (ifVersion !== undefined && ifVersion !== found) throw new FileChangedError(name, found)
  return true
}

/** Throws when a folder with these file names in `kept` has no room for a copy that is not there yet. */
export function checkCopyRoom(name: FileName, keptFiles: string[]): void {
  if (!isCopy(name) || keptFiles.includes(filePath(name).file)) return
  if (keptFiles.filter((file) => COPY_FILE.test(file)).length >= MAX_COPIES) {
    throw new StorageError('folder', WRITE_FAILED, { cause: new Error(`The folder holds ${MAX_COPIES} kept copies already.`) })
  }
}

/** A file in `kept`, as the rule of room reads it. */
export interface KeptFile {
  readonly lastModified: number
  readonly size: number
  text(): Promise<string>
}

/** How the rule of room looks at the files in `kept` and removes one. */
export interface KeptFiles {
  /** Undefined when the file is not there, or is not a file. Throws when it is there but cannot be read. */
  open(file: string): Promise<KeptFile | undefined>
  remove(file: string): Promise<void>
}

/**
 * Makes room in a full `kept` folder for a copy that is not there yet: the copies that the rule in `kept.ts` lets go are removed.
 * Gives the names in `kept` after, without the files that are gone. Each copy is read once. A copy that cannot be read stays and
 * counts, and so does a copy that cannot be removed. When too few can go, `checkCopyRoom` then refuses the write.
 */
export async function makeCopyRoom(name: FileName, keptFiles: string[], files: KeptFiles): Promise<string[]> {
  if (!isCopy(name) || keptFiles.includes(filePath(name).file)) return keptFiles
  const copyFiles = keptFiles.filter((file) => COPY_FILE.test(file))
  if (copyFiles.length < MAX_COPIES) return keptFiles
  const { copiesToRemove, MAX_READ_BYTES, workIn } = await import('./kept')
  const gone = new Set<string>()
  const copies = await Promise.all(
    copyFiles.map(async (file) => {
      let found: KeptFile | undefined
      try {
        found = await files.open(file)
      } catch {
        // It is there and may hold anything. With no time of its own it is the oldest, which only a copy that can go needs.
        return [{ file, time: -Infinity, work: undefined }]
      }
      if (!found) {
        gone.add(file)
        return []
      }
      let work: Set<string> | undefined
      try {
        work = found.size > MAX_READ_BYTES ? undefined : workIn(await found.text())
      } catch {
        work = undefined
      }
      return [{ file, time: found.lastModified, work }]
    }),
  )
  for (const file of copiesToRemove(copies.flat()) ?? []) {
    try {
      await files.remove(file)
      gone.add(file)
    } catch {
      // It stays, and the count shows it.
    }
  }
  return keptFiles.filter((file) => !gone.has(file))
}

/** Throws unless the name is a parked layer, the only file that a page asks Anatomy to remove. */
export function checkRemove(name: string): void {
  if (inKept(name) && !isCopy(name)) return
  throw new StorageError('folder', `Anatomy removes only parked layers, so it refused the name "${name}".`)
}

export type Permission = 'granted' | 'prompt' | 'denied'

/** A repository folder the user opened. Files are named inside its `.anatomy` folder. */
export interface Folder {
  readonly name: string
  /** The absolute path, when the folder is reached through the bridge. */
  readonly path?: string
  /** What the other windows of this browser call this folder: what the server told, or the ID that the browser keeps with a picked handle. */
  readonly key?: string
  /** Whether the app may read and write the folder. Asking (`ask: true`) must happen in a user gesture. */
  permission(ask: boolean): Promise<Permission>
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
   * Whether the folder itself is not there any more. False when it is there, and when the answer cannot be found out: no
   * permission, or a server that does not answer. Absent in a folder that cannot tell.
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

/** What is left of a remembered folder that is not there any more: its name, and its path when it was opened through the bridge. */
export interface GoneFolder {
  readonly kind: 'gone'
  readonly name: string
  readonly path?: string
  /** The folder is there but may not be read, which is another thing to say than that it is gone. */
  readonly unreadable?: true
}

/** Whether a recalled folder is only what is left of one that is gone. */
export const isGoneFolder = (found: Folder | GoneFolder): found is GoneFolder => 'kind' in found

/**
 * What opening a recent folder gives: the folder, or why it did not open. `denied` is for a folder that the user did not allow,
 * and `unreadable` for a folder that the system does not let this app read.
 */
export type RecentOpened = { folder: Folder } | 'gone' | 'unreadable' | 'denied' | 'stopped'

/** One folder of the list of recent folders. */
export interface RecentFolder {
  /** The same for the same entry in one list, and different for another. */
  readonly key: string
  readonly name: string
  /** The absolute path, for a folder that is reached through the bridge. */
  readonly path?: string
  /** When the folder was opened last, in milliseconds. Absent for a folder that an older page listed. */
  readonly openedAt?: number
  /** Whether the folder is not there any more. False while that cannot be found out. */
  gone(): Promise<boolean>
  /** Whether the folder is there but the system does not let this app read it. Absent where that cannot be told apart. */
  unreadable?(): Promise<boolean>
  /** Opens the folder. A folder of the browser that needs permission asks for it first, so call this in a click. */
  open(): Promise<RecentOpened>
  /** Takes the folder out of the list. */
  forget(): Promise<void>
}

/** Where folders come from: the folder picker or a path, the folder remembered from the last visit, and the command that opened the page. */
export interface FolderAccess {
  /** Undefined when the user cancels. */
  pick(): Promise<Folder | undefined>
  remember(folder: Folder | undefined): Promise<void>
  recall(): Promise<Folder | GoneFolder | undefined>
  /** The folders opened before, newest first. Undefined where the access keeps no list. */
  recent?(): Promise<RecentFolder[]>
  /** The folder a launch ticket or this tab names, or why a ticket was refused. Undefined when there is none. A ticket is answered once, and then the tab. */
  launched?(): Promise<{ folder: Folder } | { notice: string } | undefined>
  /** The tab shows a board that is in no folder now. What the browser opened last is not touched. */
  leave?(): void
}

// The parts of the File System Access API used here. TypeScript's DOM types do not have all of them yet.
export interface DirectoryHandle {
  kind: 'directory'
  name: string
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryHandle>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>
  removeEntry(name: string): Promise<void>
  keys(): AsyncIterable<string>
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}
interface FileHandle {
  getFile(): Promise<File>
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>
}
declare global {
  interface Window {
    showDirectoryPicker?: (options?: { id?: string; mode?: 'readwrite' }) => Promise<DirectoryHandle>
  }
}
type PickerWindow = Pick<Window, 'showDirectoryPicker'>

const isMissing = (error: unknown) => error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')

function folderError(error: unknown): StorageError | FileChangedError {
  if (error instanceof StorageError || error instanceof FileChangedError) return error
  return new StorageError('folder', WRITE_FAILED, { cause: error })
}

function isHandle(value: unknown): value is DirectoryHandle {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'directory' &&
    typeof (value as { getFileHandle?: unknown }).getFileHandle === 'function'
  )
}

/** How long a checked write waits for its turn. A wait that ends fails like any other write, so the page tries it again. */
const TURN_WAIT_MS = 10_000

/**
 * One turn at a time for every checked write to folders with this name, in all tabs of this browser profile and origin.
 * The wait is bounded, and a turn that has started is never cut off.
 */
async function inTurn<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const { locks } = navigator as { locks?: LockManager }
  return locks === undefined ? work() : locks.request(`anatomy:layer-write:${folder}`, { signal: AbortSignal.timeout(TURN_WAIT_MS) }, work)
}

/** Puts a text into a file, whole or not at all. `beforeClose` runs last, and nothing is replaced when it throws. */
async function putText(file: FileHandle, text: string, beforeClose?: () => Promise<void>): Promise<void> {
  const writable = await file.createWritable()
  try {
    await writable.write(text)
    await beforeClose?.()
    await writable.close()
  } catch (error) {
    // Without this, the swap file stays next to the file. The first error is the one that counts.
    await writable.abort().catch(() => undefined)
    throw error
  }
}

const unlessMissing = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await work()
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

/** `id` is the ID that the browser keeps with the handle. The windows of the folder name its save log by it. */
export function browserFolder(handle: DirectoryHandle, id?: string): Folder & { handle: DirectoryHandle } {
  const dirOf = async (name: FileName, create: boolean) => {
    const path = filePath(name)
    const anatomy = await handle.getDirectoryHandle(ANATOMY_DIR, { create })
    return path.dir === undefined ? anatomy : anatomy.getDirectoryHandle(path.dir, { create })
  }
  const handleOf = async (name: FileName, create: boolean) => (await dirOf(name, create)).getFileHandle(filePath(name).file, { create })
  const open = (name: FileName): Promise<File | undefined> => unlessMissing(async () => (await handleOf(name, false)).getFile())
  const versionAt = async (name: FileName): Promise<FileVersion | null> => {
    const f = await open(name)
    return f ? versionOf(await f.arrayBuffer()) : null
  }

  const prepareKept = async (name: FileName) => {
    const dir = await dirOf(name, true)
    const listed: string[] = []
    for await (const file of dir.keys()) listed.push(file)
    const files = await makeCopyRoom(name, listed, {
      open: (file) => unlessMissing(async () => (await dir.getFileHandle(file)).getFile()),
      remove: (file) => unlessMissing(() => dir.removeEntry(file)).then(() => {}),
    })
    checkCopyRoom(name, files)
    const ignore = await unlessMissing(async () => (await dir.getFileHandle(KEPT_IGNORE.file)).getFile())
    if (!ignore?.size) await putText(await dir.getFileHandle(KEPT_IGNORE.file, { create: true }), KEPT_IGNORE.text)
  }

  /** Takes back the empty file that opening a new file for a write creates, when that write failed. */
  const dropEmpty = async (name: FileName) => {
    try {
      if ((await open(name))?.size === 0) await (await dirOf(name, false)).removeEntry(filePath(name).file)
    } catch {
      // The write failed already, and its error is the one that counts.
    }
  }

  const checkedWrite = async (name: FileName, text: string, options: WriteOptions): Promise<{ version: FileVersion }> => {
    const version = await versionOfText(text)
    const found = await versionAt(name)
    if (!mayWrite(name, version, found, options)) return { version }
    if (inKept(name)) await prepareKept(name)
    try {
      await putText(await handleOf(name, true), text, async () => {
        if (options.ifVersion === undefined && !isCopy(name)) return
        // Another program takes no part in the lock, so the file is compared again just before it is replaced. A new file is
        // empty now, because opening it for the write created it.
        const now = await versionAt(name)
        if (now !== (found ?? EMPTY_VERSION)) throw new FileChangedError(name, now)
      })
    } catch (error) {
      if (found === null) await dropEmpty(name)
      throw error
    }
    return { version }
  }

  return {
    handle,
    name: handle.name,
    ...(id === undefined ? {} : { key: `picked:${id}` }),
    async permission(ask) {
      const options = { mode: 'readwrite' } as const
      return ask ? handle.requestPermission(options) : handle.queryPermission(options)
    },
    async stat(name) {
      const f = await open(name)
      return f ? { lastModified: f.lastModified, size: f.size } : undefined
    },
    async read(name) {
      const f = await open(name)
      if (!f) return undefined
      checkReadSize(name, f.size)
      // The text and the version come from one read, so they are of the same bytes.
      const bytes = await f.arrayBuffer()
      return { text: new TextDecoder().decode(bytes), stamp: { lastModified: f.lastModified, size: f.size }, version: await versionOf(bytes) }
    },
    async write(name, text, options = {}) {
      try {
        if (isChecked(name, options)) return await inTurn(handle.name, () => checkedWrite(name, text, options))
        await putText(await handleOf(name, true), text)
        return { version: await versionOfText(text) }
      } catch (error) {
        throw folderError(error)
      }
    },
    async gone() {
      try {
        // A folder that was removed cannot be listed. A folder that is there but not allowed fails in another way.
        const names = handle.keys()[Symbol.asyncIterator]()
        await names.next()
        await names.return?.()
        return false
      } catch (error) {
        return isMissing(error)
      }
    },
    async remove(name, { ifVersion }) {
      checkRemove(name)
      try {
        await inTurn(handle.name, async () => {
          const found = await versionAt(name)
          if (found === null) return
          if (found !== ifVersion) throw new FileChangedError(name, found)
          await unlessMissing(async () => (await dirOf(name, false)).removeEntry(filePath(name).file))
        })
      } catch (error) {
        throw folderError(error)
      }
    },
  }
}

/** True when this browser has a folder picker. */
export function canPickFolders(win: PickerWindow = window): boolean {
  return typeof win.showDirectoryPicker === 'function'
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

/** The ID that the browser database keeps with a handle. */
const storedId = (handle: DirectoryHandle): Promise<string> => withStore((store) => store.folderId(handle))

/**
 * The folder of a handle with the ID that the browser keeps with it, so two folders of one name never share a save log. Without a
 * database, the ID is one of this page alone: the other windows then do not explain its saves, which costs a copy and never a note.
 */
export async function pickedFolder(handle: DirectoryHandle, idOf = storedId): Promise<Folder & { handle: DirectoryHandle }> {
  return browserFolder(handle, await idOf(handle).catch(newFolderId))
}

/**
 * Folders through the File System Access API. The handle is kept in the browser database, so a reload can ask for it again.
 * `idOf` gives the ID that the browser keeps with a handle.
 */
export function browserFolderAccess(
  win: PickerWindow = window,
  { idOf = storedId }: { idOf?: (handle: DirectoryHandle) => Promise<string> } = {},
): FolderAccess {
  const keyed = (handle: DirectoryHandle) => pickedFolder(handle, idOf)
  return {
    async pick() {
      const picker = win.showDirectoryPicker
      if (!picker) return undefined
      try {
        return await keyed(await picker.call(win, { id: 'anatomy-repository', mode: 'readwrite' }))
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return undefined
        throw error
      }
    },
    async remember(folder) {
      const handle = folder && 'handle' in folder ? (folder as { handle: unknown }).handle : undefined
      await withStore(async (store) => {
        await store.setFolder(handle)
        if (handle !== undefined) await store.rememberRecentFolder(handle)
      })
    },
    async recall() {
      const handle = await withStore((store) => store.getFolder())
      return isHandle(handle) ? keyed(handle) : undefined
    },
    async recent() {
      const items = await withStore((store) => store.getRecentOpened())
      const openedAt = new Map(items.flatMap(({ entry, openedAt }) => (openedAt === undefined ? [] : [[entry, openedAt] as const])))
      return recentRows(
        items.map((item) => item.entry),
        { handleFolder: browserFolder, keyed, forget: (entry) => withStore((store) => store.forgetRecentFolder(entry)), openedAt },
      )
    },
  }
}

/**
 * How this page opens a folder, chosen by what exists and never by the name of a browser: the picker when the browser has
 * one, else the bridge of the server that served the page (`ask` shows the user where to type the path), else nothing.
 * A folder that is named by its path takes the bridge, also where there is a picker.
 */
export function detectFolderAccess(ask: AskPath, win: PickerWindow = window, doc: Document = document, events?: BridgeEvents): FolderAccess | undefined {
  const picker = canPickFolders(win) ? browserFolderAccess(win) : undefined
  const token = bridgeToken(doc)
  if (token === undefined) return picker
  const bridge = bridgeFolderAccess(token, ask, fetch, events)
  stayAwake(bridge.ping)
  return folderAccess(bridge, picker)
}
