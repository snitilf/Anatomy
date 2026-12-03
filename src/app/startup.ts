import type { LastOpened } from '../workspace/db'
import type { Folder, FolderAccess } from '../workspace/folder'

declare module '../workspace/folder' {
  interface FolderAccess {
    /** The folder a launch ticket or this tab names. Undefined when there is none. */
    launched?(): Promise<{ folder: Folder } | { notice: string } | undefined>
  }
}

/** What a page opens when it starts. */
export type StartSource =
  | { kind: 'none'; notice?: string }
  /** A board saved in this browser. */
  | { kind: 'file'; id: string; notice?: string }
  | { kind: 'folder'; folder: Folder; notice?: string }
  /** The browser must ask for permission again, in a click. */
  | { kind: 'reopen'; folder: Folder; notice?: string }
  /** The folder does not exist anymore. */
  | { kind: 'gone'; name: string; path?: string }

/** Finds what to open at start: the board or the folder that was open last. Opens nothing and never asks the user. */
export async function startSource(deps: { lastOpened(): Promise<LastOpened | undefined>; access: FolderAccess | undefined }): Promise<StartSource> {
  let last
  try {
    last = await deps.lastOpened()
  } catch {
    return { kind: 'none' }
  }
  if (last === undefined) return { kind: 'none' }
  if (last.mode === 'file') return { kind: 'file', id: last.boardId }
  const remembered = await deps.access?.recall().catch(() => undefined)
  if (!remembered) return { kind: 'none' }
  const permission = await remembered.permission(false).catch(() => 'denied' as const)
  return permission === 'granted' ? { kind: 'folder', folder: remembered } : { kind: 'reopen', folder: remembered }
}
