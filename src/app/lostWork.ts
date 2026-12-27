import type { Board } from '../board/schema'
import { emptyLayer, hasUserWork, LAYER_LIMITS, type Layer, type StoredLayer } from '../layer/model'
import { follow } from '../layer/places'
import { storedLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import type { BoardStore } from '../workspace/db'
import { folderKey } from '../workspace/saveLog'
import type { Folder } from '../workspace/folder'
import { placeCards } from '../layout/cards'
import type { TabStore } from './safetyCopies'

/*
 * The work of the user that `layer.json` lost while no page looked, such as a drawing that another program deleted. This browser
 * keeps what it saved or saw last for each folder and board. A board that opens with less says so, and offers to add it again.
 */

/** The record of one folder and board. */
interface Seen {
  /** What `layer.json` held when this browser saved or read it last. */
  held: StoredLayer
  /** The items of `held`, so that a save need not read it. */
  ids: readonly string[]
  /**
   * What went missing and has not come back. No save takes anything from it unless the save holds it again. Its `placed` is
   * where the cards stood when its drawings were last seen.
   */
  lost: Layer
  /** The items that the user deleted or gave up. A file that brings one back is not taken for new work. */
  gone: readonly string[]
}

const ids = (layer: Layer): string[] => [...layer.notes, ...layer.marks, ...layer.archive.map((e) => e.item)].map((item) => item.id)

/** The name of each piece of work in a layer: its items, and the place and the size of each card. */
const keys = (layer: Layer): ReadonlySet<string> =>
  new Set([...ids(layer), ...Object.keys(layer.positions).map((id) => `at ${id}`), ...Object.keys(layer.sizes).map((id) => `size ${id}`)])

/** What `from` holds that is not among `there`. The places its drawings were made on stay while it has a drawing. */
function without(from: Layer, there: ReadonlySet<string>): Layer {
  const rest = <T>(record: Record<string, T>, name: string) => Object.fromEntries(Object.entries(record).filter(([id]) => !there.has(`${name} ${id}`)))
  const marks = from.marks.filter((x) => !there.has(x.id))
  const archive = from.archive.filter((e) => !there.has(e.item.id))
  return {
    ...emptyLayer(from.boardId),
    notes: from.notes.filter((x) => !there.has(x.id)),
    marks,
    archive,
    positions: rest(from.positions, 'at'),
    sizes: rest(from.sizes, 'size'),
    ...(from.placed && (marks.length > 0 || archive.some((e) => e.type === 'mark')) ? { placed: from.placed } : {}),
  }
}

/** `layer` with what only `more` holds. Nothing of `layer` changes, and a card that it places stays. */
function withLost(layer: Layer, more: Layer): Layer {
  const added = without(more, keys(layer))
  return {
    ...layer,
    notes: [...layer.notes, ...added.notes],
    marks: [...layer.marks, ...added.marks],
    archive: [...layer.archive, ...added.archive],
    positions: { ...layer.positions, ...added.positions },
    sizes: { ...layer.sizes, ...added.sizes },
    ...(added.placed || layer.placed ? { placed: { ...added.placed, ...layer.placed } } : {}),
  }
}

/**
 * The layer of the page with the lost work. A card that nothing places now goes back to where the lost drawings were made,
 * and a lost drawing goes with its card when that card stands somewhere else.
 */
export function restore(board: Board, current: Layer, lost: Layer): Layer {
  const layer = withLost(current, lost)
  const was = lost.placed
  if (!was) return layer
  const now = placeCards(board, layer)
  const back = new Set(lost.marks.map((m) => m.id))
  return { ...layer, marks: layer.marks.map((m) => (back.has(m.id) ? follow(m, was, now) : m)) }
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : [])

/** The stored record is data: its layers are checked like any layer file, and a record that does not read counts as none. */
function read(raw: unknown, board: Board): Seen | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const record = raw as Partial<Record<keyof Seen, unknown>>
  const lost = readLayer(record.lost, board)
  return lost.ok ? { held: record.held as StoredLayer, ids: strings(record.ids), lost: lost.layer, gone: strings(record.gone) } : undefined
}

/** A list of items given up, with the newest ones when it is long. */
const given = (gone: readonly string[]) => gone.slice(-LAYER_LIMITS.sentItems)

/** The record once this browser saved or saw `now`, as it is stored. `lost` is what is still missing. */
function saw(before: Seen | undefined, now: Layer, lost: Layer | undefined = before?.lost) {
  const left = lost ? without(lost, keys(now)) : emptyLayer(now.boardId)
  const here = new Set([...ids(now), ...ids(left)])
  const gone = before ? given([...before.gone, ...before.ids.filter((id) => !here.has(id))]) : []
  return { held: storedLayer(now), ids: ids(now), lost: storedLayer(left), gone }
}

/** One change of the record, in one turn, so the tabs of this browser do not overwrite one another. */
const change = (store: BoardStore, folder: Folder, board: Board, next: (before: Seen | undefined) => object | undefined) =>
  store.updateSeen(seenKey(folder, board), (raw) => next(read(raw, board)))

const seenKey = (folder: Folder, board: Board) => `${board.id} ${folderKey(folder)}`

/** A page of this browser saved `layer` to the folder, or took in what another window saved there. */
export function remember(store: BoardStore, folder: Folder, board: Board, layer: Layer): Promise<void> {
  return change(store, folder, board, (before) => saw(before, layer))
}

/** The record as it is now. Taken before the file is read, so a save of another tab meanwhile is not taken for a loss. */
export function snapshot(store: BoardStore, folder: Folder, board: Board): Promise<unknown> {
  return store.getSeen(seenKey(folder, board))
}

/**
 * Notes what is missing from the layer that a board opens with, before the board is on the page. `version` is the file that was
 * read, and `past` the record from before that read. `lost` comes later, since it asks the server, which the open does not
 * wait for: what another Anatomy wrote lacks only what a user deleted there. That is a file with work that this browser never
 * saw, or one that is the last save that the server of this computer kept.
 */
export async function findLost(
  store: BoardStore,
  folder: Folder,
  board: Board,
  file: Layer,
  version: string | null,
  past: unknown,
): Promise<{ lost: Promise<Layer | undefined> }> {
  const before = read(past, board)
  const held = before && readLayer(before.held, board)
  const cards = new Set(board.components.map((c) => c.id))
  const onBoard = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => cards.has(id)))
  let added = emptyLayer(board.id)
  let pending = emptyLayer(board.id)
  await change(store, folder, board, (now) => {
    const known = new Set([...(now?.ids ?? []), ...(now ? ids(now.lost) : []), ...(now?.gone ?? [])])
    if (held?.ok && !ids(file).some((id) => !known.has(id))) {
      added = without(held.layer, keys(file))
      // Where the cards stood under a drawing that went.
      if (added.marks.length > 0) added.placed = placeCards(board, held.layer)
    }
    const all = withLost(now?.lost ?? emptyLayer(board.id), added)
    // What belongs to a card that left the board has nowhere to go back to.
    const kept = { ...all, positions: onBoard(all.positions), sizes: onBoard(all.sizes), ...(all.placed ? { placed: onBoard(all.placed) } : {}) }
    pending = without(kept, keys(file))
    return saw(now, file, pending)
  })
  // Asked now, so the server answers about the file as it was opened, before any save of this page.
  const last = hasUserWork(added) ? folder.copies?.last?.(board.id).catch(() => undefined) : undefined
  const told = async () => {
    if (version !== null && (await last) === version) {
      const theirs = keys(added)
      pending = without(pending, theirs)
      await change(store, folder, board, (now) => now && { ...now, lost: storedLayer(without(now.lost, theirs)), gone: given([...now.gone, ...ids(added)]) })
    }
    return hasUserWork(pending) ? pending : undefined
  }
  return { lost: told() }
}

/** Where the tab keeps the work whose offer the user dismissed. The record of this browser keeps that work all the same. */
const quiet = (folder: Folder, board: Board) => `anatomy:lost-quiet ${seenKey(folder, board)}`

function hushed(tab: TabStore, folder: Folder, board: Board): string[] {
  try {
    return strings(JSON.parse(tab.getItem(quiet(folder, board)) ?? '[]'))
  } catch {
    return []
  }
}

/** Keeps the work of a dismissed offer quiet for the rest of the life of the tab. */
export function hush(tab: TabStore, folder: Folder, board: Board, offered: Layer): void {
  try {
    tab.setItem(quiet(folder, board), JSON.stringify([...new Set([...hushed(tab, folder, board), ...keys(offered)])]))
  } catch {
    // A tab that cannot store it offers again after a reload, which loses nothing.
  }
}

/** What of the lost work is still to be said: not on the page, not held by another offer (`held`), and not dismissed here. */
export function unsaid(tab: TabStore, folder: Folder, board: Board, lost: Layer, page: Layer, held?: Layer): Layer {
  return without(lost, new Set([...hushed(tab, folder, board), ...keys(page), ...(held ? keys(held) : [])]))
}

/** The words of the notice and of its action. */
export function lostNotice(lost: Layer): { message: string; label: string } {
  const archived = (type: 'note' | 'mark') => lost.archive.filter((e) => e.type === type).length
  const counts = [
    [lost.marks.length + archived('mark'), 'drawing'],
    [lost.notes.length + archived('note'), 'note'],
    [new Set([...Object.keys(lost.positions), ...Object.keys(lost.sizes)]).size, 'card place'],
  ] as const
  const total = counts.reduce((sum, [n]) => sum + n, 0)
  const said = new Intl.ListFormat('en').format(counts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`))
  return {
    message: `${said} ${total === 1 ? 'is' : 'are'} missing since you last had this board open.`,
    label: total === 1 ? 'Bring it back' : 'Bring them back',
  }
}
