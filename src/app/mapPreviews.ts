import { LIMITS } from '../board/limits'
import { bundleSteps, type Bundle } from '../canvas/bundleRoutes'
import { bundleGroups } from '../canvas/bundles'
import { groupAreas, placeCards } from '../layout/cards'
import { roundLine } from '../layer/round'
import { MAX_WALL_FOLDERS, openStore, type BoardStore } from '../workspace/db'
import { FILES, type FileStamp, type Folder } from '../workspace/folder'
import { loadBoardCode } from './boardCode'
import { initialState, reducer } from './state'
import { buildOutline } from './mapOutline'
import type { PackedOutline } from './outline'

// The drawing comes with the pictures, so it is never in the first script.
export { MapDrawing } from './MapDrawing'

/**
 * What the home page draws for a map. `none`: the folder has no board.json. `broken`: the board does not pass `parseBoard`,
 * or its file cannot be read. This module is on its own script and never in the first one.
 */
export type MapPreview = { kind: 'map'; outline: PackedOutline; waiting?: string } | { kind: 'none' } | { kind: 'broken' }

/** How long the drawing may run before it gives the page a turn. */
const SLICE_MS = 8

const pause = () => new Promise<void>((resolve) => setTimeout(resolve))

interface PreviewOptions {
  /** Gives the page a turn. */
  pause?: () => Promise<void>
  /** Stops the drawing between two steps. */
  signal?: AbortSignal | undefined
  /** When the board is opened, for the answers of the agent that are archived then. */
  now?: Date
}

/** The lines between the groups, in steps: it runs for a slice of time and then gives the page a turn, so the home page stays quick. */
async function solve(board: Parameters<typeof bundleSteps>[0], rects: Parameters<typeof bundleSteps>[1], options: PreviewOptions): Promise<Bundle[]> {
  const steps = bundleSteps(board, rects, bundleGroups(board))
  let began = performance.now()
  for (;;) {
    const step = steps.next()
    if (step.done) return step.value
    if (performance.now() - began >= SLICE_MS) {
      await (options.pause ?? pause)()
      options.signal?.throwIfAborted()
      began = performance.now()
    }
  }
}

/**
 * The picture of a board as the map would show it from far away when it opens: the board is parsed, the layer is read with it (a layer that does not
 * read, or that belongs to another board, counts as none), and the real reducer opens the board, so places, answers and changes are
 * what the map shows. `waiting` is what the notes of the board hold for the user. Pure: it reads text and writes nothing.
 */
export async function previewOf(boardText: string, layerValue: unknown, options: PreviewOptions = {}): Promise<MapPreview> {
  // The rules of a board are part of the board code, which the home page does not carry.
  const { parseBoard, readLayer, roundCounts } = await loadBoardCode()
  const parsed = parseBoard(boardText)
  if (!parsed.ok) return { kind: 'broken' }
  const read = layerValue === undefined ? undefined : readLayer(layerValue, parsed.board)
  const layer = read?.ok && read.layer.boardId === parsed.board.id ? read.layer : undefined
  const state = reducer(initialState, { type: 'boardOpened', board: parsed.board, layer, warnings: [], now: options.now ?? new Date() })
  const { board } = state
  if (!board) return { kind: 'broken' }
  const rects = placeCards(board, state.layer ?? { positions: {}, sizes: {} })
  const bundles = await solve(board, rects, options)
  const waiting = roundLine(roundCounts(board, state.layer, state.changes))
  return { kind: 'map', outline: buildOutline(board, rects, groupAreas(board, rects), bundles), ...(waiting === undefined ? {} : { waiting }) }
}

// ---- The cache. One value in the browser database, which holds the pictures of the recent folders and when each was made. ----

/** The version of the picture and of its stamp. A new one drops every cached picture. */
const FORMAT = 2

/** The stamp of a folder: the format, then `lastModified` and `size` of board.json, and the same of layer.json. A file that is missing is -1 and -1. */
const stampOf = (board: FileStamp | undefined, layer: FileStamp | undefined): number[] => [
  FORMAT,
  board?.lastModified ?? -1,
  board?.size ?? -1,
  layer?.lastModified ?? -1,
  layer?.size ?? -1,
]

// The checks are by hand and not by a schema: a schema of zod would pull its classes into the first script, which shares them with this one.
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** The keys of an object are exactly these, so a field that is not known fails. */
const hasKeys = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every((key) => key in value)
/** A finite number from 0 to the limit of a coordinate, or an integer when asked. */
const isUnit = (value: unknown, whole = false): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= LIMITS.coordinate && (!whole || Number.isInteger(value))
const areUnits = (value: unknown, most: number): value is number[] => Array.isArray(value) && value.length <= most && value.every((n) => isUnit(n))

/** Path data and nothing else: M H V L, digits, a point, a minus, a space, and the semicolon between lines. */
const PATH_TEXT = /^[MHVL0-9.\- ;]*$/

function isOutline(value: unknown): value is PackedOutline {
  if (!Array.isArray(value) || value.length !== 10) return false
  const [width, height, parts, connections, walkthroughs, groups, cardW, cardH, cards, lines] = value as unknown[]
  if (![width, height, cardW, cardH].every((n) => isUnit(n)) || ![parts, connections, walkthroughs].every((n) => isUnit(n, true))) return false
  if (!areUnits(groups, 5 * LIMITS.groups) || groups.length % 5 !== 0 || !groups.every((n, i) => i % 5 !== 4 || (Number.isInteger(n) && n >= 1 && n <= 4)))
    return false
  if (!areUnits(cards, 4 * LIMITS.components) || cards.length % (Number(cardW) > 0 && Number(cardH) > 0 ? 2 : 4) !== 0) return false
  return typeof lines === 'string' && lines.length <= LIMITS.fileBytes && PATH_TEXT.test(lines)
}

function isPreview(value: unknown): value is MapPreview {
  if (!isObject(value)) return false
  if (value.kind === 'none' || value.kind === 'broken') return hasKeys(value, ['kind'])
  if (value.kind !== 'map' || !isOutline(value.outline)) return false
  const { waiting } = value
  return 'waiting' in value
    ? hasKeys(value, ['kind', 'outline', 'waiting']) && typeof waiting === 'string' && waiting.length <= LIMITS.shortText
    : hasKeys(value, ['kind', 'outline'])
}

function isEntry(value: unknown): value is CacheEntry {
  return (
    isObject(value) &&
    hasKeys(value, ['path', 'stamp', 'preview']) &&
    typeof value.path === 'string' &&
    Array.isArray(value.stamp) &&
    value.stamp.length === 5 &&
    value.stamp.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    isPreview(value.preview)
  )
}

interface CacheEntry {
  path: string
  stamp: number[]
  preview: MapPreview
}

/** The entries of a stored cache. It is untrusted: a value that fails the checks is dropped whole, and losing the cache loses nothing. */
function readCache(value: unknown): Map<string, CacheEntry> {
  if (!isObject(value) || !hasKeys(value, ['format', 'entries']) || value.format !== FORMAT) return new Map()
  const { entries } = value
  if (!Array.isArray(entries) || entries.length > MAX_WALL_FOLDERS || !entries.every(isEntry)) return new Map()
  return new Map(entries.map((entry: CacheEntry) => [entry.path, entry]))
}

// ---- The work. ----

/** What the work needs from the page. */
export interface PreviewSources {
  /** The recent folders, newest first. */
  folders: readonly { key: string; path: string }[]
  /** The ids of the boards that this browser keeps. */
  saved: readonly string[]
  /** The folder of a row, or undefined when it is gone or may not be read. */
  folderOf: (key: string) => Promise<Folder | undefined>
  store: Pick<BoardStore, 'getPreviews' | 'setPreviews' | 'loadBoard'>
}

type Show = (key: string, preview: MapPreview, cached?: true) => void

/** The text of a file of a folder, or undefined when it is not there or cannot be read. */
async function textOf(folder: Folder, file: typeof FILES.board | typeof FILES.layer): Promise<string | undefined> {
  return (await folder.read(file))?.text
}

/**
 * The picture of one folder, asking nothing that writes: two stamps, and the two files only when a stamp differs from the cached one.
 * The entry goes under the path of the row, which is what the next visit looks it up by: the server can spell the same folder another way.
 */
async function folderPreview(
  folder: Folder,
  path: string,
  cached: CacheEntry | undefined,
  options: PreviewOptions,
): Promise<{ entry: CacheEntry } | { unread: true } | 'same'> {
  const [board, layer] = await Promise.all([folder.stat(FILES.board), folder.stat(FILES.layer)])
  const stamp = stampOf(board, layer)
  if (cached && cached.stamp.every((n, i) => n === stamp[i])) return 'same'
  const made = (preview: MapPreview) => ({ entry: { path, stamp, preview } })
  if (!board) return made({ kind: 'none' })
  let boardText: string | undefined
  try {
    boardText = await textOf(folder, FILES.board)
  } catch {
    // A file that cannot be read gives a picture that says so, and the cache keeps nothing of it.
    return { unread: true }
  }
  if (boardText === undefined) return made({ kind: 'none' })
  let layerValue: unknown
  try {
    const layerText = layer ? await textOf(folder, FILES.layer) : undefined
    layerValue = layerText === undefined ? undefined : JSON.parse(layerText)
  } catch {
    // A layer that does not read counts as none.
  }
  return made(await previewOf(boardText, layerValue, options))
}

/**
 * Hands out the picture of each map, one at a time and newest first: the cached ones at once, then each folder that is asked for its
 * two stamps and read only when they differ, then the boards of this browser, which have no stamp and are worked out each time.
 * A failure in one map leaves the others. It never writes into a folder. It stops when `signal` aborts.
 * `show` is told that a picture is `cached` when it is the one kept from before, which the page draws at once.
 */
export async function loadMapPreviews(
  { folders, saved, folderOf, store }: PreviewSources,
  show: Show,
  signal: AbortSignal,
  options: Pick<PreviewOptions, 'pause'> = {},
): Promise<void> {
  const work = { ...options, signal }
  const cache = readCache(await store.getPreviews().catch(() => undefined))
  signal.throwIfAborted()
  for (const { key, path } of folders) {
    const hit = cache.get(path)
    if (hit) show(key, hit.preview, true)
  }
  const kept = new Map(folders.flatMap(({ path }) => (cache.has(path) ? [[path, cache.get(path) as CacheEntry] as const] : [])))
  let changed = kept.size !== cache.size
  for (const { key, path } of folders) {
    signal.throwIfAborted()
    try {
      const folder = await folderOf(key)
      if (!folder) continue
      const made = await folderPreview(folder, path, kept.get(path), work)
      if (made === 'same') continue
      if ('unread' in made) {
        show(key, { kind: 'broken' })
        continue
      }
      show(key, made.entry.preview)
      kept.set(path, made.entry)
      changed = true
    } catch (error) {
      if (signal.aborted) throw error
    }
  }
  if (changed) await store.setPreviews({ format: FORMAT, entries: [...kept.values()] }).catch(() => undefined)
  for (const id of saved) {
    signal.throwIfAborted()
    try {
      const stored = await store.loadBoard(id)
      if (stored) show(`saved:${id}`, await previewOf(JSON.stringify(stored.board), stored.layer, work))
    } catch (error) {
      if (signal.aborted) throw error
    }
  }
}

/** `loadMapPreviews` with the store of this browser, which it opens and closes. */
export async function showMapPreviews(sources: Omit<PreviewSources, 'store'>, show: Show, signal: AbortSignal): Promise<void> {
  const store = await openStore()
  try {
    await loadMapPreviews({ ...sources, store }, show, signal)
  } finally {
    store.close()
  }
}
