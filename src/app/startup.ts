import type { LastOpened } from '../workspace/db'
import type { Folder, FolderAccess } from '../workspace/folder'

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

interface StartDeps {
  lastOpened(): Promise<LastOpened | undefined>
  access: FolderAccess | undefined
}

/** The board or the folder that was open last. */
async function lastSource(deps: StartDeps): Promise<Exclude<StartSource, { kind: 'gone' }>> {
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

/**
 * Finds what to open at start: the folder of a launch ticket, else the folder of this tab, else the board or the folder that
 * was open last. Opens nothing and never asks the user.
 */
export async function startSource(deps: StartDeps): Promise<StartSource> {
  const launched = async () => deps.access?.launched?.().catch(() => undefined)
  let found = await launched()
  let said: { notice?: string } = {}
  if (found && 'notice' in found) {
    said = { notice: found.notice }
    // The ticket is spent. The tab may have a folder of its own.
    found = await launched()
  }
  const source = found && 'folder' in found ? ({ kind: 'folder', folder: found.folder } as const) : await lastSource(deps)
  return { ...source, ...said }
}
