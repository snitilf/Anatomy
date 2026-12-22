import { bridgePath, type OpenPath } from './bridge'
import { StorageError } from './db'
import type { Folder, RecentFolder } from './folder'
import { plainPath } from './plain'

/** What the start screen says of a folder that is not there any more. */
export const goneMessage = (path: string): string => `Anatomy could not find the folder at ${plainPath(path)}.`

/** What the start screen says of a folder that is there but that the system does not let Anatomy read. */
export const unreadableMessage = (path: string): string => `Anatomy has no permission to read the folder at ${plainPath(path)}.`

/** What to do about a folder that is not there. */
export const GONE_HINT = 'If you moved or renamed it, run anatomy in it again.'

/** What to do about a folder that may not be read. */
export const UNREADABLE_HINT = 'Change who may read it, then run anatomy in it again.'

/** The message for a folder that cannot be opened: why, from the way it failed. */
export const lostMessage = (path: string, unreadable: boolean | undefined): string => (unreadable === true ? unreadableMessage(path) : goneMessage(path))

/**
 * The error of a failed save into a folder, or the error that says the folder is gone when it is. A server that does not answer,
 * a folder that cannot tell, and a failure of the question itself leave the error as it was.
 */
export async function saveFailure(folder: Folder, error: unknown): Promise<unknown> {
  if (error instanceof StorageError && error.kind === 'stopped') return error
  const gone = await folder.gone?.().catch(() => false)
  return gone ? new StorageError('gone', `The folder is not at ${plainPath(folder.path)} any more.`, { cause: error }) : error
}

/** The name of a folder at the end of its path, for either kind of separator. A drive or the top of the disk has no name, so it is its own. */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean)
  const last = parts.at(-1)
  return last === undefined || (parts.length === 1 && /^[A-Za-z]:$/.test(last)) ? path : last
}

interface RowSources {
  /** Opens a path through the bridge. */
  open: OpenPath
  /** Takes the stored entry out of the list. */
  forget(entry: unknown): Promise<void>
  /** When each entry was opened last, by the entry itself. */
  openedAt: ReadonlyMap<unknown, number>
  /** The entries that are older than the list of recent folders. */
  older?: ReadonlySet<unknown>
}

/** The row for a folder that a path names. The server tells whether the path leads to a folder, and whether it may be read. */
function pathRow(entry: unknown, path: string, { open, forget, openedAt, older }: RowSources): RecentFolder {
  const opened = openedAt.get(entry)
  /** One question to the server, for the two things that the list asks about the folder. */
  let asked: ReturnType<OpenPath> | undefined
  const check = () => (asked ??= open(path))
  return {
    key: `path:${path}`,
    name: folderName(path),
    path,
    ...(opened === undefined ? {} : { openedAt: opened }),
    ...(older?.has(entry) ? { older: true } : {}),
    async gone() {
      const found = await check()
      return typeof found === 'string' && found !== 'stopped' && found !== 'denied'
    },
    async unreadable() {
      return (await check()) === 'denied'
    },
    // Asked anew: the server keeps a few folders open, and a long list has pushed the one of the check out by now.
    async folder() {
      const found = await open(path)
      return typeof found === 'string' ? undefined : found
    },
    async open() {
      const found = await open(path)
      if (typeof found !== 'string') return { folder: found }
      return found === 'stopped' ? 'stopped' : found === 'denied' ? 'unreadable' : 'gone'
    },
    forget: () => forget(entry),
  }
}

/** The rows of the stored list, in its order. What is no path has no row, such as a folder that an earlier version picked. */
export function recentRows(entries: readonly unknown[], sources: RowSources): RecentFolder[] {
  return entries.flatMap((entry) => {
    const path = bridgePath(entry)
    return path === undefined ? [] : [pathRow(entry, path, sources)]
  })
}
