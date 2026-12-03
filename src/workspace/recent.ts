import { bridgePath, type OpenPath } from './bridge'
import { StorageError } from './db'
import type { DirectoryHandle, Folder, RecentFolder } from './folder'

/** What the start screen says of a folder that is not there any more: the path for a folder of the bridge, else the name. */
export const goneMessage = (name: string, path?: string): string =>
  path === undefined ? `Anatomy could not find the folder ${name}.` : `Anatomy could not find the folder at ${path}.`

/** What to do about a folder that is not there. */
export const GONE_HINT = 'If you moved or renamed it, open it again.'

/** What a save says when its folder is not there any more. */
const goneSaveMessage = (name: string, path?: string): string => (path === undefined ? `The folder ${name} is gone.` : `The folder is not at ${path} any more.`)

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
  /** Takes the stored entry out of the list. */
  forget(entry: unknown): Promise<void>
}

/** The row for a folder that a path names. The server tells whether the path leads to a folder. */
function pathRow(entry: unknown, path: string, open: OpenPath, forget: RowSources['forget']): RecentFolder {
  return {
    key: `path:${path}`,
    name: folderName(path),
    path,
    async gone() {
      const found = await open(path)
      return typeof found === 'string' && found !== 'stopped'
    },
    async open() {
      const found = await open(path)
      if (typeof found !== 'string') return { folder: found }
      return found === 'stopped' ? 'stopped' : 'gone'
    },
    forget: () => forget(entry),
  }
}

/** The row for a folder that a handle names. Permission is asked first, in the turn of the click that calls `open`. */
function handleRow(entry: unknown, index: number, folder: Folder, forget: RowSources['forget']): RecentFolder {
  return {
    key: `handle:${index}:${folder.name}`,
    name: folder.name,
    gone: () => (folder.gone ? folder.gone().catch(() => false) : Promise.resolve(false)),
    open() {
      const permission = folder.permission(true)
      return (async () => {
        if ((await permission) !== 'granted') return 'denied'
        return (await folder.gone?.().catch(() => false)) ? 'gone' : { folder }
      })()
    },
    forget: () => forget(entry),
  }
}

/** The rows of the stored list, in its order. What this page cannot open, or what is no folder, has no row. */
export function recentRows(entries: readonly unknown[], { open, handleFolder, forget }: RowSources): RecentFolder[] {
  const rows: RecentFolder[] = []
  entries.forEach((entry, index) => {
    const path = bridgePath(entry)
    if (path !== undefined) {
      if (open) rows.push(pathRow(entry, path, open, forget))
    } else if (isHandle(entry) && handleFolder) rows.push(handleRow(entry, index, handleFolder(entry), forget))
  })
  return rows
}
