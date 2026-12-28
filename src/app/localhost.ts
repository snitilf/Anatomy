import { bridgeToken } from '../workspace/bridge'
import { openStore, StorageError, type BoardStore, type BoardSummary } from '../workspace/db'
import { draftScope, hasDrafts } from '../workspace/draftKeys'
import { isExampleBoard, isPastExample } from './examples'

/*
 * `localhost` and `127.0.0.1` lead to one server, and a browser keeps the work of each address apart. The command opens
 * projects at 127.0.0.1, so a page at `localhost` moves there. A browser that keeps work at `localhost` stays, since that
 * work can be reached from this address only.
 */

/** What the user makes in a saved layer, of any version. */
const MADE = ['notes', 'marks', 'positions', 'sizes', 'archive', 'links', 'manualLinks', 'proposals', 'reconnects']

/** Stored data is untrusted, so anything that is not a plain layer counts as work. */
function holdsWork(layer: unknown): boolean {
  if (layer === undefined) return false
  if (typeof layer !== 'object' || layer === null) return true
  return MADE.some((field) => Object.keys((layer as Record<string, unknown>)[field] ?? {}).length > 0)
}

/** Whether this browser holds work of the user on a board it keeps: in its layer, or words that were typed and not added. */
const worked = async (store: BoardStore, id: string): Promise<boolean> => hasDrafts(draftScope(undefined, id)) || holdsWork((await store.loadBoard(id))?.layer)

/** The boards to list. One that was an example before is listed only while it holds work of the user: there is no card that opens it. */
export async function listBoards(store: BoardStore): Promise<BoardSummary[]> {
  const boards = await store.listBoards()
  const keep = await Promise.all(boards.map(async ({ id }) => !isPastExample(id) || worked(store, id)))
  return boards.filter((_, i) => keep[i])
}

/** Whether this address keeps a board of the user's own, or work on an example. An example that was only looked at is neither. */
export async function keepsWork(open: typeof openStore = openStore): Promise<boolean> {
  try {
    const store = await open()
    try {
      const boards = await store.listBoards()
      if (boards.some(({ id }) => !isExampleBoard(id) && !isPastExample(id))) return true
      return (await Promise.all(boards.map(({ id }) => worked(store, id)))).some(Boolean)
    } finally {
      store.close()
    }
  } catch (error) {
    // A browser with no storage keeps nothing. Any other failure leaves open what it keeps, so the page stays.
    return !(error instanceof StorageError && error.kind === 'unavailable')
  }
}

let onward: string | undefined

/** This page at 127.0.0.1, when it stays at `localhost`. The ticket in its address is still unspent there. */
export const wayFromLocalhost = (): string | undefined => onward

/**
 * Moves a page at `localhost` to 127.0.0.1 with all that its address holds, and resolves `true` when it leaves. It runs
 * before anything else reads the address. A page with no bridge was not served by the command, so it stays where it is.
 */
export async function leaveLocalhost(page: Pick<Location, 'href' | 'replace'> = window.location, keeps = keepsWork): Promise<boolean> {
  onward = undefined
  const url = new URL(page.href)
  if (url.hostname !== 'localhost' || bridgeToken() === undefined) return false
  url.hostname = '127.0.0.1'
  if (await keeps()) {
    onward = url.href
    return false
  }
  page.replace(url.href)
  return true
}
