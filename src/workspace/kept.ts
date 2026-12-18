/**
 * The limit of the kept copies of one folder. Past it, the oldest copies go first, but a copy goes only when newer copies of its
 * board hold the same value of everything it holds: the user's work in it is in a newer copy. A copy that cannot be read, or that
 * is not a layer this version knows in full, may hold anything, so it stays. When too few copies can go, none goes, and the write
 * of one more is refused. The bridge keeps the same rule in `scripts/release/bridge.mjs`. This module loads only when a folder is full.
 */

import { LAYER_FORMAT, LAYER_VERSION } from '../layer/model'
import { MAX_COPIES } from './folder'

export { MAX_COPIES }
/** The most bytes of a copy whose work is read. A larger one stays, because it may hold anything. */
export const MAX_READ_BYTES = 8_000_000

/** Every field of a layer of this format and of version 2. A copy with any other field stays, since its value is not read. */
export const LAYER_KEYS = [
  'format',
  'schemaVersion',
  'boardId',
  'positions',
  'sizes',
  'placed',
  'notes',
  'links',
  'marks',
  'proposals',
  'reconnects',
  'archive',
  'answers',
  'kept',
  'sent',
  'reviewed',
  'laidOut',
] as const
/** A copy of version 2 is read too, or the copies an earlier version of Anatomy made would fill the folder for good. */
const READ_VERSIONS: readonly unknown[] = [2, LAYER_VERSION]
/** The fields that are lists: each entry is one value. */
const LISTS = ['notes', 'links', 'marks', 'proposals', 'reconnects', 'archive', 'answers', 'kept'] as const
/** The fields that hold a value for each card: each card is one value. */
const MAPS = ['positions', 'sizes', 'placed'] as const
/** The fields that are one value. */
const SINGLE = ['sent', 'reviewed', 'laidOut'] as const

/** One copy in the kept folder. `time` is when it was written, and `work` is undefined when it cannot be read. */
export interface KeptCopy {
  readonly file: string
  readonly time: number
  readonly work: ReadonlySet<string> | undefined
}

/** One field of a value from a file. Never an inherited one. */
const own = (value: unknown, field: string): unknown =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, field) ? (value as Record<string, unknown>)[field] : undefined

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A value as text, with the keys of each object in order, so the same value is the same text in any order or spacing. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_, v: unknown) => (isRecord(v) ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : 1))) : v))

/**
 * Each value of the user's work in the text of a layer, with its board and its field: each entry of a list, each card of a field of
 * cards, and each field of one value. Undefined when the text is not a layer of this format, of one board, with only the fields
 * that this version knows. A copy is data from the disk: its values are compared as text, and nothing in it is run.
 */
export function workIn(text: string): Set<string> | undefined {
  let layer: unknown
  try {
    layer = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isRecord(layer) || own(layer, 'format') !== LAYER_FORMAT || !READ_VERSIONS.includes(own(layer, 'schemaVersion'))) return undefined
  const boardId = own(layer, 'boardId')
  if (typeof boardId !== 'string' || !Object.keys(layer).every((key) => (LAYER_KEYS as readonly string[]).includes(key))) return undefined
  const board = JSON.stringify(boardId)
  const work = new Set<string>()
  for (const name of LISTS) {
    const list = Object.hasOwn(layer, name) ? layer[name] : []
    if (!Array.isArray(list)) return undefined
    for (const entry of list) work.add(`${board} ${name} ${canonical(entry)}`)
  }
  for (const name of MAPS) {
    const cards = Object.hasOwn(layer, name) ? layer[name] : {}
    if (!isRecord(cards)) return undefined
    for (const [id, value] of Object.entries(cards)) work.add(`${board} ${name} ${JSON.stringify(id)} ${canonical(value)}`)
  }
  for (const name of SINGLE) if (Object.hasOwn(layer, name)) work.add(`${board} ${name} ${canonical(layer[name])}`)
  return work
}

/**
 * The copies that go so that one more fits under the limit, newest first in the list. The oldest copies that can go are the ones
 * that go. Undefined when too few can go: then none goes. The newest copy stays, and so does every copy that is the newest to hold
 * some part of the work, and every copy that cannot be read.
 */
export function copiesToRemove(copies: readonly KeptCopy[], max = MAX_COPIES): string[] | undefined {
  const over = copies.length - (max - 1)
  if (over <= 0) return []
  const newestFirst = copies.toSorted((a, b) => b.time - a.time || (a.file < b.file ? 1 : a.file > b.file ? -1 : 0))
  const held = new Set<string>()
  const free: string[] = []
  for (const [at, { file, work }] of newestFirst.entries()) {
    if (!work) continue
    const newest = [...work].some((part) => !held.has(part))
    for (const part of work) held.add(part)
    if (at > 0 && !newest) free.push(file)
  }
  return free.length < over ? undefined : free.slice(-over)
}
