import type { Board } from '../board/schema'
import { emptyLayer, hasUserWork, LAYER_LIMITS, type Layer, type StoredLayer } from '../layer/model'
import { storedLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import type { BoardStore } from '../workspace/db'
import { folderKey } from '../workspace/saveLog'
import type { Folder } from '../workspace/folder'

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
  /** What went missing, and the user has not decided on yet. No save takes anything from it unless the save holds it again. */
  lost: Layer
  /** The items that the user deleted or gave up. A file that brings one back is not taken for new work. */
  gone: readonly string[]
}

const ids = (layer: Layer): string[] => [...layer.notes, ...layer.marks, ...layer.archive.map((e) => e.item)].map((item) => item.id)

/** What `from` holds that `has` does not: items by ID, and the places and sizes of cards that have none there. */
function without(from: Layer, has: Layer): Layer {
  const there = new Set(ids(has))
  const rest = <T>(record: Record<string, T>, held: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => !Object.hasOwn(held, id)))
  return {
    ...emptyLayer(from.boardId),
    notes: from.notes.filter((x) => !there.has(x.id)),
    marks: from.marks.filter((x) => !there.has(x.id)),
    archive: from.archive.filter((e) => !there.has(e.item.id)),
    positions: rest(from.positions, has.positions),
    sizes: rest(from.sizes, has.sizes),
  }
}

/** `layer` with what only `more` holds. Nothing of `layer` changes. */
export function withLost(layer: Layer, more: Layer): Layer {
  const added = without(more, layer)
  return {
    ...layer,
    notes: [...layer.notes, ...added.notes],
    marks: [...layer.marks, ...added.marks],
    archive: [...layer.archive, ...added.archive],
    positions: { ...layer.positions, ...added.positions },
    sizes: { ...layer.sizes, ...added.sizes },
  }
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
  const left = lost ? without(lost, now) : emptyLayer(now.boardId)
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

/** The user said no to what was offered, so it is not offered again. */
export function forget(store: BoardStore, folder: Folder, board: Board, offered: Layer): Promise<void> {
  return change(
    store,
    folder,
    board,
    (before) => before && { ...before, lost: storedLayer(without(before.lost, offered)), gone: given([...before.gone, ...ids(offered)]) },
  )
}

/**
 * What is missing from the layer that a board opens with, or undefined when nothing is. `version` is the file that was read.
 * What another Anatomy wrote lacks only what a user deleted there: a file with work that this browser never saw, or one that
 * is the last save that the server of this computer kept.
 */
export async function findLost(store: BoardStore, folder: Folder, board: Board, file: Layer, version: string | null): Promise<Layer | undefined> {
  const missingFrom = (before: Seen | undefined) => {
    const held = before && readLayer(before.held, board)
    return held?.ok ? without(held.layer, file) : undefined
  }
  const before = read(await store.getSeen(seenKey(folder, board)), board)
  const missing = missingFrom(before)
  let elsewhere = false
  if (before && missing && hasUserWork(missing)) {
    const known = new Set([...before.ids, ...ids(before.lost), ...before.gone])
    elsewhere = ids(file).some((id) => !known.has(id)) || (version !== null && version === (await folder.copies?.last?.(board.id).catch(() => undefined)))
  }
  const cards = new Set(board.components.map((c) => c.id))
  const onBoard = <T>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => cards.has(id)))
  let found: Layer | undefined
  await change(store, folder, board, (now) => {
    const added = elsewhere ? undefined : missingFrom(now)
    const all = withLost(now?.lost ?? emptyLayer(board.id), added ?? emptyLayer(board.id))
    // The place of a card that left the board has nowhere to go back to.
    const lost = without({ ...all, positions: onBoard(all.positions), sizes: onBoard(all.sizes) }, file)
    found = hasUserWork(lost) ? lost : undefined
    return saw(now, file, lost)
  })
  return found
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
