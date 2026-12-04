/**
 * The limit of the kept copies of one folder. Past it, the oldest copies go first, but never the newest copy of a part of the user's
 * work: what a copy that goes holds is in a newer copy. A copy that cannot be read may hold anything, so it stays. When too few
 * copies can go, none goes, and the write of one more is refused. The bridge keeps the same rule in `scripts/release/bridge.mjs`.
 * This module loads only when a folder is full.
 */

import { MAX_COPIES } from './folder'

export { MAX_COPIES }
/** The most bytes of a copy whose work is read. A larger one stays, because it may hold anything. */
export const MAX_READ_BYTES = 8_000_000

const LISTS = ['notes', 'links', 'marks', 'proposals', 'reconnects'] as const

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

/**
 * The parts of the user's work in the text of a layer: each item by its ID, also in the archive, each card that the user moved or
 * resized, and each kept answer. Undefined when the text is not a layer of that form. A copy is data from the disk, and only these
 * fields are read.
 */
export function workIn(text: string): Set<string> | undefined {
  let layer: unknown
  try {
    layer = JSON.parse(text)
  } catch {
    return undefined
  }
  if (!isRecord(layer)) return undefined
  const work = new Set<string>()
  const add = (part: string, id: unknown) => {
    if (typeof id !== 'string') return false
    work.add(`${part} ${id}`)
    return true
  }
  for (const name of [...LISTS, 'archive'] as const) {
    const list = own(layer, name) ?? []
    if (!Array.isArray(list)) return undefined
    if (!list.every((entry) => add('item', own(name === 'archive' ? own(entry, 'item') : entry, 'id')))) return undefined
  }
  for (const [name, part] of [
    ['positions', 'card at'],
    ['sizes', 'card size'],
  ] as const) {
    const cards = own(layer, name) ?? {}
    if (!isRecord(cards)) return undefined
    for (const id of Object.keys(cards)) add(part, id)
  }
  const kept = own(layer, 'kept') ?? []
  if (!Array.isArray(kept) || !kept.every((id) => add('kept', id))) return undefined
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
