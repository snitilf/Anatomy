import { must } from '../util/must.ts'
// Small helpers that turn a problem into a concrete fix: the nearest known name, a free ID, a valid ID.
// They only compare strings. Nothing from a board is ever run.

/** Counts of the work the comparison does, for tests to assert on. Each is one integer increment, and nothing reads them in the app. */
export const suggestStats = { nearestCalls: 0, editDistanceCalls: 0, rows: 0 }
export function resetSuggestStats(): void {
  suggestStats.nearestCalls = 0
  suggestStats.editDistanceCalls = 0
  suggestStats.rows = 0
}

/**
 * Edit distance between two strings: inserts, deletes, and replaces each count one.
 * With `limit`, it stops as soon as the distance must be over the limit and returns `limit + 1`.
 */
export function editDistance(a: string, b: string, limit = Infinity): number {
  suggestStats.editDistanceCalls++
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = new Int32Array(b.length + 1)
  let current = new Int32Array(b.length + 1)
  for (let j = 0; j <= b.length; j++) previous[j] = j
  for (let i = 1; i <= a.length; i++) {
    suggestStats.rows++
    current[0] = i
    let rowMin = i
    const code = a.charCodeAt(i - 1)
    for (let j = 1; j <= b.length; j++) {
      const replace = must(previous[j - 1]) + (code === b.charCodeAt(j - 1) ? 0 : 1)
      const cell = Math.min(must(previous[j]) + 1, must(current[j - 1]) + 1, replace)
      current[j] = cell
      if (cell < rowMin) rowMin = cell
    }
    // Every later row is at least this row's smallest value, so the limit is already passed.
    if (rowMin > limit) return limit + 1
    const done = previous
    previous = current
    current = done
  }
  return must(previous[b.length])
}

/** Shorter values get no suggestion: "api" and "app" are one edit apart, but that is rarely a typo. */
const MIN_LENGTH = 4
/** Longer values and candidates are skipped, so a huge ID cannot make the comparison slow. */
const MAX_LENGTH = 200
/** With more candidates than this, no suggestion is made, so the work stays small. A board has at most a few hundred IDs. */
const MAX_CANDIDATES = 500

/**
 * The candidate closest to `value`, when it is close enough to be a likely typo: at most a third of the longer string
 * differs, with a floor of one edit. A tie between two candidates gives no suggestion, because a guess could mislead.
 */
export function nearest(value: string, candidates: ReadonlySet<string> | readonly string[]): string | undefined {
  suggestStats.nearestCalls++
  if (value.length < MIN_LENGTH || value.length > MAX_LENGTH) return undefined
  if (('size' in candidates ? candidates.size : candidates.length) > MAX_CANDIDATES) return undefined
  const lower = value.toLowerCase()
  let best: string | undefined
  let bestDistance = Infinity
  let tie = false
  for (const candidate of candidates) {
    if (candidate === value || candidate.length > MAX_LENGTH) continue
    const allowed = Math.max(1, Math.floor(Math.max(value.length, candidate.length) / 3))
    const distance = editDistance(lower, candidate.toLowerCase(), allowed)
    if (distance > allowed) continue
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
      tie = false
    } else if (distance === bestDistance) {
      tie = true
    }
  }
  return tie ? undefined : best
}

/** `id-2`, `id-3`, and so on: the first one that is not taken and fits in `maxLength`. */
export function freeId(id: string, taken: ReadonlySet<string>, maxLength = Infinity): string {
  for (let n = 2; ; n++) {
    const candidate = numbered(id, n, maxLength)
    if (!taken.has(candidate)) return candidate
  }
}

/** `id-n`, cut to fit in `maxLength`. A number at the end of `id` is replaced: `payment-2` gives `payment-3`. */
export function numbered(id: string, n: number, maxLength = Infinity): string {
  const suffix = `-${n}`
  return `${id
    .replace(/-\d+$/, '')
    .slice(0, maxLength - suffix.length)
    .replace(/-+$/, '')}${suffix}`
}

/**
 * A valid ID made from any text: lowercase letters and digits joined by single hyphens, cut to `maxLength`. Empty when
 * nothing is left.
 */
export function slugify(text: string, maxLength = Infinity): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/, '')
}
