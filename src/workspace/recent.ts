import { bridgePath, type OpenPath } from './bridge'
import { StorageError } from './db'
import type { DirectoryHandle, Folder, RecentFolder } from './folder'
import { plain, plainPath } from './plain'

/** What the start screen says of a folder that is not there any more: the path for a folder of the bridge, else the name. */
export const goneMessage = (name: string, path?: string): string =>
  path === undefined ? `Anatomy could not find the folder ${plain(name)}.` : `Anatomy could not find the folder at ${plainPath(path)}.`

/** What the start screen says of a folder that is there but that the system does not let Anatomy read. */
export const unreadableMessage = (name: string, path?: string): string =>
  path === undefined ? `Anatomy has no permission to read the folder ${plain(name)}.` : `Anatomy has no permission to read the folder at ${plainPath(path)}.`

/** What to do about a folder that is not there. */
export const GONE_HINT = 'If you moved or renamed it, open it again.'

/** What to do about a folder that may not be read. */
export const UNREADABLE_HINT = 'Change who may read it, then open it again.'

/** The message for a folder that cannot be opened: why, from the way it failed. */
export const lostMessage = (name: string, path: string | undefined, unreadable: boolean | undefined): string =>
  unreadable === true ? unreadableMessage(name, path) : goneMessage(name, path)

/** What a save says when its folder is not there any more. */
const goneSaveMessage = (name: string, path?: string): string =>
  path === undefined ? `The folder ${plain(name)} is gone.` : `The folder is not at ${plainPath(path)} any more.`

/**
 * The error of a failed save into a folder, or the error that says the folder is gone when it is. A server that does not answer,
 * a folder that cannot tell, and a failure of the question itself leave the error as it was.
 */
export async function saveFailure(folder: Folder, error: unknown): Promise<unknown> {
  if (error instanceof StorageError && error.kind === 'stopped') return error
  const gone = await folder.gone?.().catch(() => false)
  return gone ? new StorageError('gone', goneSaveMessage(folder.name, folder.path), { cause: error }) : error
}

/** The name of a folder at the end of its path, for either kind of separator. A drive or the top of the disk has no name, so it is its own. */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  const last = parts.at(-1)
  return last === undefined || (parts.length === 1 && /^[A-Za-z]:$/.test(last)) ? path : last
}

/** A stored value that names a directory handle of the browser, by the one thing the page needs of it. */
const isHandle = (value: unknown): value is DirectoryHandle =>
  typeof value === 'object' &&
  value !== null &&
  (value as { kind?: unknown }).kind === 'directory' &&
  typeof (value as { getFileHandle?: unknown }).getFileHandle === 'function'

interface RowSources {
  /** Opens a path through the bridge. Without it, a path in the list is left out. */
  open?: OpenPath | undefined
  /** Makes the folder of a handle. Without it, a handle in the list is left out. */
  handleFolder?: ((handle: DirectoryHandle) => Folder) | undefined
  /** Makes the folder of a handle with the ID that the browser keeps with it, for the row that opens. Without it, that folder has none. */
  keyed?: ((handle: DirectoryHandle) => Promise<Folder>) | undefined
  /** Takes the stored entry out of the list. */
  forget(entry: unknown): Promise<void>
  /** When each entry was opened last, by the entry itself. */
  openedAt?: ReadonlyMap<unknown, number> | undefined
}

/** The row for a folder that a path names. The server tells whether the path leads to a folder, and whether it may be read. */
function pathRow(entry: unknown, path: string, open: OpenPath, forget: RowSources['forget'], openedAt: number | undefined): RecentFolder {
  /** One question to the server, for the two things that the list asks about the folder. */
  let asked: ReturnType<OpenPath> | undefined
  const check = () => (asked ??= open(path))
  return {
    key: `path:${path}`,
    name: folderName(path),
    path,
    ...(openedAt === undefined ? {} : { openedAt }),
    async gone() {
      const found = await check()
      return typeof found === 'string' && found !== 'stopped' && found !== 'denied'
    },
    async unreadable() {
      return (await check()) === 'denied'
    },
    async open() {
      const found = await open(path)
      if (typeof found !== 'string') return { folder: found }
      return found === 'stopped' ? 'stopped' : found === 'denied' ? 'unreadable' : 'gone'
    },
    forget: () => forget(entry),
  }
}

/** The row for a folder that a handle names. Permission is asked first, in the turn of the click that calls `open`. */
function handleRow(
  entry: DirectoryHandle,
  index: number,
  folder: Folder,
  { keyed, forget }: Pick<RowSources, 'keyed' | 'forget'>,
  openedAt: number | undefined,
): RecentFolder {
  return {
    key: `handle:${index}:${folder.name}`,
    name: folder.name,
    ...(openedAt === undefined ? {} : { openedAt }),
    gone: () => (folder.gone ? folder.gone().catch(() => false) : Promise.resolve(false)),
    open() {
      const permission = folder.permission(true)
      return (async () => {
        if ((await permission) !== 'granted') return 'denied'
        if (await folder.gone?.().catch(() => false)) return 'gone'
        return { folder: keyed ? await keyed(entry) : folder }
      })()
    },
    forget: () => forget(entry),
  }
}

/** The rows of the stored list, in its order. What this page cannot open, or what is no folder, has no row. */
export function recentRows(entries: readonly unknown[], { open, handleFolder, keyed, forget, openedAt }: RowSources): RecentFolder[] {
  const rows: RecentFolder[] = []
  entries.forEach((entry, index) => {
    const path = bridgePath(entry)
    if (path !== undefined) {
      if (open) rows.push(pathRow(entry, path, open, forget, openedAt?.get(entry)))
    } else if (isHandle(entry) && handleFolder) rows.push(handleRow(entry, index, handleFolder(entry), { keyed, forget }, openedAt?.get(entry)))
  })
  return rows
}
