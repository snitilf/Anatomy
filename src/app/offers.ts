import type { Board } from '../board/schema'
import { hasUserWork, type Layer } from '../layer/model'
import type { Folder } from '../workspace/folder'
import { mergeLayers } from '../workspace/layerFile'
import { hush, lostNotice, restore, unsaid } from './lostWork'
import { findOffer, keptRestore, offerNotice, rememberDismissed, wasDismissed, type TabStore } from './safetyCopies'
import type { AppStore, Dispatch } from './store'

export { keptRestore }

/** The page that an offer is made on. */
interface Page {
  store: AppStore
  dispatch: Dispatch
  /** Whether the board of the offer is open, in the place where it was offered. */
  here: () => boolean
  /** Whether nothing else has opened since the offer began. */
  current: () => boolean
  /** Saves `layer` although nothing of it may have changed, with the copies that could not be merged into it. */
  keep: (copies: readonly Layer[], board: Board, layer: Layer) => void
}

interface Offer {
  message: string
  label: string
  /**
   * Asked at the click: `copy` is the layer the work comes from, and `base` a layer that both started from, so what the user
   * did not change since comes from the copy, places included. Undefined when there is nothing to bring.
   */
  work: () => { base: Layer; copy: Layer } | undefined
  dismissed: () => void
}

/** The store of this tab, or one that keeps nothing where the browser blocks it. */
function tabStore(): TabStore {
  try {
    return window.sessionStorage
  } catch {
    return { getItem: () => null, setItem: () => {} }
  }
}

/** A notice whose action merges work into the open layer, which the next save writes, so nothing that is there is replaced. */
function offerMerge({ store, dispatch, here, keep }: Page, { message, label, work, dismissed }: Offer) {
  const run = () => {
    dispatch({ type: 'dismissWarnings', message })
    const waiting = store.getState().toKeep ?? []
    const found = here() ? work() : undefined
    if (!found) return
    dispatch({ type: 'copyRestored', ...found, merge: mergeLayers, now: new Date() })
    // A copy that could not be merged is kept as a file by the next save, which a layer with no change would not start.
    const { board, layer, toKeep = [] } = store.getState()
    const kept = toKeep.filter((copy) => !waiting.includes(copy))
    if (board && layer && toKeep.length > 0) keep(kept, board, layer)
  }
  dispatch({ type: 'noticeShown', message, also: true, action: { label, run, dismissed } })
}

/**
 * Offers the notes of a safety copy once, for a board that opened in a folder of the bridge with no work of the user (ADR 0013).
 * The offer goes when anything else opens, and when the user starts work first: a board with notes never shows one. Gives the
 * layer that the offer holds when one is shown.
 */
async function offerCopies(folder: Folder, board: Board, page: Page): Promise<Layer | undefined> {
  const { copies } = folder
  const base = page.store.getState().layer
  const empty = () => {
    const { layer } = page.store.getState()
    return page.current() && layer !== undefined && !hasUserWork(layer)
  }
  const where = folder.key ?? folder.path
  const tab = tabStore()
  if (!copies || !base || !empty() || wasDismissed(tab, board.id, where)) return
  const found = await findOffer(copies, board)
  if (!found || !empty()) return
  const dismissed = () => {
    rememberDismissed(tab, board.id, where)
    hush(tab, folder, board, found.layer)
  }
  offerMerge(page, {
    ...offerNotice(found.copy),
    work: () => ({ base, copy: found.layer }),
    dismissed,
  })
  return found.layer
}

/** Offers what `layer.json` lost since this browser last had the board, less what a safety copy offers (`held`). It is never added unasked. */
function offerLost(folder: Folder, board: Board, lost: Layer, held: Layer | undefined, page: Page) {
  const tab = tabStore()
  const { layer } = page.store.getState()
  if (!layer) return
  const offered = unsaid(tab, folder, board, lost, layer, held)
  if (!hasUserWork(offered)) return
  const work = () => {
    const now = page.store.getState().layer
    // Another tab may have brought it back meanwhile.
    const still = now && unsaid(tab, folder, board, offered, now)
    // A base of its own, so the merge runs and keeps the limits of a layer.
    return still && hasUserWork(still) ? { base: { ...now }, copy: restore(board, now, still) } : undefined
  }
  offerMerge(page, {
    ...lostNotice(offered),
    work,
    dismissed: () => hush(tab, folder, board, offered),
  })
}

/** Offers the work of the user that a board opened without: first a safety copy, then what else its layer file lost (`lost`). */
export async function offerWork(folder: Folder, board: Board, lost: Promise<Layer | undefined> | undefined, page: Page): Promise<void> {
  const held = await offerCopies(folder, board, page)
  const missing = await lost?.catch(() => undefined)
  if (missing && page.current()) offerLost(folder, board, missing, held, page)
}
