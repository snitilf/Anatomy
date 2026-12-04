import type { Board } from '../board/schema'
import { hasUserWork, type Layer } from '../layer/model'
import { readLayer } from '../layer/upgrade'
import type { SafetyCopies, SafetyCopy } from '../workspace/folder'
import { initialState, reducer } from './state'

/*
 * The offer of the notes in a safety copy, for a board that opens with no work of the user (ADR 0013). The server keeps the copies.
 * The page brings one in only by a merge into the open layer, so nothing that is there is replaced.
 */

/** The most copies read before the page gives up on an offer. Each read is a whole layer. */
const MAX_READS = 6

/** The copies in the order they are offered: this folder's first, newest first, then other folders, newest first. */
export function offerOrder(copies: readonly SafetyCopy[]): SafetyCopy[] {
  const newest = (a: SafetyCopy, b: SafetyCopy) => b.savedAt.getTime() - a.savedAt.getTime()
  const held = copies.filter((copy) => copy.items > 0)
  return [...held.filter((copy) => copy.here).sort(newest), ...held.filter((copy) => !copy.here).sort(newest)]
}

/** Control characters and the marks that turn the direction of text. */
const hidden = (code: number) =>
  code <= 0x1f ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0x061c ||
  code === 0x200e ||
  code === 0x200f ||
  (code >= 0x202a && code <= 0x202e) ||
  (code >= 0x2066 && code <= 0x2069)

/** A path as the notice shows it: control characters and direction marks of a name never reach the page. */
const shown = (path: string) => path.replace(/./gsu, (char) => (hidden(char.codePointAt(0) ?? 0) ? '' : char))

const day = (date: Date) => date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** The words of the offer and of its action. */
export function offerNotice(copy: SafetyCopy, format: (date: Date) => string = day): { message: string; label: string } {
  return copy.here
    ? { message: `Notes for this board were found in Anatomy's safety copies, from ${format(copy.savedAt)}.`, label: 'Bring them back' }
    : { message: `Notes for this board exist in another folder: ${shown(copy.folder)}.`, label: 'Copy them here' }
}

/**
 * The first copy in the order of the offer that is a valid layer of the board with work of the user in it, with that layer.
 * A copy is data: it is read as JSON and checked like any layer file. Undefined when there is none, or the server cannot tell.
 */
export async function findOffer(copies: SafetyCopies, board: Board): Promise<{ copy: SafetyCopy; layer: Layer } | undefined> {
  let listed: readonly SafetyCopy[]
  try {
    listed = await copies.list(board.id)
  } catch {
    return undefined
  }
  for (const copy of offerOrder(listed).slice(0, MAX_READS)) {
    let data: unknown
    try {
      const text = await copies.read(board.id, copy.id)
      if (text === undefined) continue
      data = JSON.parse(text)
    } catch {
      continue
    }
    const read = readLayer(data, board)
    if (read.ok && read.layer.boardId === board.id && hasUserWork(read.layer)) return { copy, layer: read.layer }
  }
  return undefined
}

/**
 * The layer of a copy as it would be if it had been the folder's layer.json when the board opened: the agent's answers in
 * this revision go next to the items, and the places and the revision the reader last reviewed are carried to this board.
 */
export function restoredLayer(copy: Layer, board: Board, now: Date): Layer {
  return reducer(initialState, { type: 'boardOpened', board, layer: copy, warnings: [], now }).layer ?? copy
}

/** The part of `sessionStorage` that this needs. */
export interface TabStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The offers the user dismissed in this tab, as `<board id> <folder>`. */
const DISMISSED_KEY = 'anatomy:copies-dismissed'

function dismissedOffers(tab: TabStore): string[] {
  try {
    const found: unknown = JSON.parse(tab.getItem(DISMISSED_KEY) ?? '[]')
    return Array.isArray(found) ? found.filter((entry): entry is string => typeof entry === 'string') : []
  } catch {
    return []
  }
}

const offerKey = (boardId: string, folder: string) => `${boardId} ${folder}`

/** Whether the user dismissed the offer for this board in this folder, in this tab. */
export function wasDismissed(tab: TabStore, boardId: string, folder: string): boolean {
  return dismissedOffers(tab).includes(offerKey(boardId, folder))
}

/** Keeps the offer for this board in this folder away for the rest of the life of the tab. */
export function rememberDismissed(tab: TabStore, boardId: string, folder: string): void {
  const key = offerKey(boardId, folder)
  const known = dismissedOffers(tab)
  if (known.includes(key)) return
  try {
    tab.setItem(DISMISSED_KEY, JSON.stringify([...known, key]))
  } catch {
    // A tab that cannot store it offers again after a reload, which loses nothing.
  }
}
