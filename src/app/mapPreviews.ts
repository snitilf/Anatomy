import { z } from 'zod'
import { LIMITS } from '../board/schema'
import { parseBoard } from '../board/validate'
import { geometrySteps, type Geometry } from '../canvas/mapGeometry'
import { placeCards } from '../layout/cards'
import { readLayer } from '../layer/upgrade'
import { roundCounts, roundLine } from '../layer/round'
import { MAX_RECENT_FOLDERS, type BoardStore } from '../workspace/db'
import { FILES, type FileStamp, type Folder } from '../workspace/folder'
import { initialState, reducer } from './state'
import { buildOutline } from './mapOutline'
import type { PackedOutline } from './outline'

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

/** The geometry, in steps: it runs for a slice of time and then gives the page a turn, so the home page stays quick. */
async function solve(board: Parameters<typeof geometrySteps>[0], rects: Parameters<typeof geometrySteps>[1], options: PreviewOptions): Promise<Geometry> {
  const steps = geometrySteps(board, rects)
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
 * The picture of a board as the map would show it when it opens: the board is parsed, the layer is read with it (a layer that does not
 * read, or that belongs to another board, counts as none), and the real reducer opens the board, so places, answers and changes are
 * what the map shows. `waiting` is the line of Review. Pure: it reads text and writes nothing.
 */
export async function previewOf(boardText: string, layerValue: unknown, options: PreviewOptions = {}): Promise<MapPreview> {
  const parsed = parseBoard(boardText)
  if (!parsed.ok) return { kind: 'broken' }
  const read = layerValue === undefined ? undefined : readLayer(layerValue, parsed.board)
  const layer = read?.ok && read.layer.boardId === parsed.board.id ? read.layer : undefined
  const state = reducer(initialState, { type: 'boardOpened', board: parsed.board, layer, warnings: [], now: options.now ?? new Date() })
  const { board } = state
  if (!board) return { kind: 'broken' }
  const rects = placeCards(board, state.layer ?? { positions: {}, sizes: {} })
  const geometry = await solve(board, rects, options)
  const waiting = roundLine(roundCounts(board, state.layer, state.changes))
  return { kind: 'map', outline: buildOutline(board, rects, geometry), ...(waiting === undefined ? {} : { waiting }) }
}

// ---- The cache. One value in the browser database, which holds the pictures of the recent folders and when each was made. ----

/** The version of the picture and of its stamp. A new one drops every cached picture. */
const FORMAT = 1

/** The stamp of a folder: the format, then `lastModified` and `size` of board.json, and the same of layer.json. A file that is missing is -1 and -1. */
const stampOf = (board: FileStamp | undefined, layer: FileStamp | undefined): number[] => [
  FORMAT,
  board?.lastModified ?? -1,
  board?.size ?? -1,
  layer?.lastModified ?? -1,
  layer?.size ?? -1,
]

const unit = z.number().min(0).max(LIMITS.coordinate)
const count = z.number().int().min(0).max(LIMITS.coordinate)

const outlineSchema = z
  .tuple([
    unit,
    unit,
    count,
    count,
    count,
    z.array(unit).max(5 * LIMITS.groups),
    unit,
    unit,
    z.array(unit).max(4 * LIMITS.components),
    // Text of lines is path data and nothing else: M H V L, digits, a point, a minus, a space, and the semicolon between lines.
    z
      .string()
      .max(LIMITS.fileBytes)
      .regex(/^[MHVL0-9.\- ;]*$/),
  ])
  .refine(
    ([, , , , , groups, cardW, cardH, cards]) =>
      groups.length % 5 === 0 &&
      groups.every((n, i) => i % 5 !== 4 || (Number.isInteger(n) && n >= 1 && n <= 4)) &&
      (cardW > 0 && cardH > 0 ? cards.length % 2 === 0 : cards.length % 4 === 0),
    { message: 'is not an outline' },
  )

const previewSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('map'), outline: outlineSchema, waiting: z.string().max(LIMITS.label).optional() }),
  z.strictObject({ kind: z.literal('none') }),
  z.strictObject({ kind: z.literal('broken') }),
])

const entrySchema = z.strictObject({ path: z.string().max(LIMITS.coordinate), stamp: z.array(z.number()).length(5), preview: previewSchema })
const cacheSchema = z.strictObject({ format: z.literal(FORMAT), entries: z.array(entrySchema).max(MAX_RECENT_FOLDERS) })

interface CacheEntry {
  path: string
  stamp: number[]
  preview: MapPreview
}

/** The entries of a stored cache. It is untrusted: a value that fails the schema is dropped whole, and losing the cache loses nothing. */
function readCache(value: unknown): Map<string, CacheEntry> {
  const parsed = cacheSchema.safeParse(value)
  return new Map(parsed.success ? parsed.data.entries.map((entry) => [entry.path, entry as CacheEntry]) : [])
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

/** The text of a file of a folder, or undefined when it is not there or cannot be read. */
async function textOf(folder: Folder, file: typeof FILES.board | typeof FILES.layer): Promise<string | undefined> {
  return (await folder.read(file))?.text
}

/** The picture of one folder, asking nothing that writes: two stamps, and the two files only when a stamp differs from the cached one. */
async function folderPreview(
  folder: Folder,
  cached: CacheEntry | undefined,
  options: PreviewOptions,
): Promise<{ entry: CacheEntry } | { unread: true } | 'same'> {
  const [board, layer] = await Promise.all([folder.stat(FILES.board), folder.stat(FILES.layer)])
  const stamp = stampOf(board, layer)
  if (cached && cached.stamp.every((n, i) => n === stamp[i])) return 'same'
  const path = folder.path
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
 */
export async function loadMapPreviews(
  { folders, saved, folderOf, store }: PreviewSources,
  show: (key: string, preview: MapPreview) => void,
  signal: AbortSignal,
  options: Pick<PreviewOptions, 'pause'> = {},
): Promise<void> {
  const work = { ...options, signal }
  const cache = readCache(await store.getPreviews().catch(() => undefined))
  signal.throwIfAborted()
  for (const { key, path } of folders) {
    const hit = cache.get(path)
    if (hit) show(key, hit.preview)
  }
  const kept = new Map(folders.flatMap(({ path }) => (cache.has(path) ? [[path, cache.get(path) as CacheEntry] as const] : [])))
  let changed = kept.size !== cache.size
  for (const { key, path } of folders) {
    signal.throwIfAborted()
    try {
      const folder = await folderOf(key)
      if (!folder) continue
      const made = await folderPreview(folder, kept.get(path), work)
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
