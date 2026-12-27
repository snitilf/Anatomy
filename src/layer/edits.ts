import type { Board } from '../board/schema'
import type { Point, Size } from '../layout/geometry'
import { currentTargetOf } from './steps'
import { fingerprintBoard, fingerprintTarget } from './fingerprint'
import { archiveEntry, mark as markSchema } from './schema'
import { wasSent } from './status'
import {
  LAYER_LIMITS,
  type ArchiveEntry,
  type IdPrefix,
  type UserItem,
  type UserItemType,
  type Layer,
  type Mark,
  type Note,
  type Response,
  type Sent,
  type Target,
} from './model'

/**
 * Every change the user makes to a layer. Each function is pure: it returns a new layer, or the same layer object when
 * the change is not allowed or changes nothing, so callers can tell a no-op by identity.
 */

/** A random lowercase base-36 ID: the prefix, a hyphen, and 12 characters. */
export function newId(prefix: IdPrefix): string {
  const bytes = new Uint8Array(12)
  crypto.getRandomValues(bytes)
  let suffix = ''
  for (const b of bytes) suffix += (b % 36).toString(36)
  return `${prefix}-${suffix}`
}

const COLLECTION = { note: 'notes', mark: 'marks' } as const

type Collection<K extends UserItemType> = Extract<UserItem, { type: K }>['item'][]
type Entry = { id: string }

function list<K extends UserItemType>(layer: Layer, type: K): Collection<K> {
  return layer[COLLECTION[type]] as Collection<K>
}

function withList(layer: Layer, type: UserItemType, items: readonly Entry[]): Layer {
  return { ...layer, [COLLECTION[type]]: items }
}

/** Replaces one item by ID. The same layer when there is no such item or the change returns it unchanged. */
function mapItem<K extends UserItemType>(layer: Layer, type: K, id: string, change: (item: Collection<K>[number]) => Collection<K>[number]): Layer {
  const items: readonly Entry[] = list(layer, type)
  const at = items.findIndex((x) => x.id === id)
  if (at < 0) return layer
  const before = items[at] as Collection<K>[number]
  const after = change(before)
  if (after === before) return layer
  return withList(
    layer,
    type,
    items.map((x, i) => (i === at ? after : x)),
  )
}

/** Removes one item, and the agent's answer to it, and the mark that the answer was kept. */
function removeItem(layer: Layer, type: UserItemType, id: string): Layer {
  const items: readonly Entry[] = list(layer, type)
  if (!items.some((x) => x.id === id)) return layer
  const removed = withList(
    layer,
    type,
    items.filter((x) => x.id !== id),
  )
  if (!layer.answers.some((a) => a.id === id) && !layer.kept.includes(id)) return removed
  return { ...removed, answers: layer.answers.filter((a) => a.id !== id), kept: layer.kept.filter((k) => k !== id) }
}

/** Finds any of the user's items by ID. */
export function findItem(layer: Layer, id: string): UserItem | undefined {
  for (const type of Object.keys(COLLECTION) as UserItemType[]) {
    const item = (list(layer, type) as readonly Entry[]).find((x) => x.id === id)
    if (item) return { type, item } as UserItem
  }
  return undefined
}

// Notes

/**
 * Adds a note. Returns the same layer when the text is empty or too long,
 * the target is not in the board, or the note limit is reached.
 */
export function addNote(layer: Layer, board: Board, input: { kind: Note['kind']; text: string; target: Target }, now: Date, id: string): Layer {
  const text = input.text.trim()
  const fingerprint = fingerprintTarget(board, input.target)
  if (text.length === 0 || text.length > LAYER_LIMITS.noteText) return layer
  if (fingerprint === undefined || layer.notes.length >= LAYER_LIMITS.notes) return layer
  const iso = now.toISOString()
  const note: Note = { id, kind: input.kind, text, target: asNow(board, input.target), targetFingerprint: fingerprint, createdAt: iso, updatedAt: iso }
  return { ...layer, notes: [...layer.notes, note] }
}

/** Changes the text only. The fingerprint stays, so an outdated note stays flagged. */
export function editNote(layer: Layer, id: string, text: string, now: Date): Layer {
  const trimmed = text.trim()
  if (trimmed.length === 0 || trimmed.length > LAYER_LIMITS.noteText) return layer
  return mapItem(layer, 'note', id, (n) => (n.text === trimmed ? n : { ...n, text: trimmed, updatedAt: now.toISOString() }))
}

/**
 * A target as it is kept at this moment: a step with its caption and place in this board, and a box with the fingerprint of
 * the board, which the file holds for an older Anatomy.
 */
function asNow(board: Board, target: Target): Target {
  if (target.type === 'step') return currentTargetOf(board, target) ?? target
  return target.type === 'group' ? { ...target, board: fingerprintBoard(board) } : target
}

/** Marks the note as still right: refreshes its fingerprint to the current target. */
export function confirmNote(layer: Layer, board: Board, id: string, now: Date): Layer {
  return mapItem(layer, 'note', id, (n) => {
    const fp = fingerprintTarget(board, n.target)
    return fp === undefined ? n : { ...n, target: asNow(board, n.target), targetFingerprint: fp, updatedAt: now.toISOString() }
  })
}

/** Points a note at another target. Unchanged when the new target is not in the board. */
export function relinkNote(layer: Layer, board: Board, id: string, target: Target, now: Date): Layer {
  const fp = fingerprintTarget(board, target)
  if (fp === undefined) return layer
  return mapItem(layer, 'note', id, (n) => ({ ...n, target: asNow(board, target), targetFingerprint: fp, updatedAt: now.toISOString() }))
}

export const deleteNote = (layer: Layer, id: string): Layer => removeItem(layer, 'note', id)

// Cards

const inRange = (n: number, limit: number, min = -limit) => Number.isFinite(n) && n >= min && n <= limit

/**
 * Stores the positions the user gave cards, as one change. Points out of range are ignored,
 * and a card already at its point is left alone.
 */
export function moveCards(layer: Layer, moves: Readonly<Record<string, Point>>): Layer {
  let positions: Layer['positions'] | undefined
  for (const [id, p] of Object.entries(moves)) {
    if (!inRange(p.x, LAYER_LIMITS.coordinate) || !inRange(p.y, LAYER_LIMITS.coordinate)) continue
    const current = positions ?? layer.positions
    const known = Object.hasOwn(current, id)
    if (known && current[id]?.x === p.x && current[id]?.y === p.y) continue
    if (!known && Object.keys(current).length >= LAYER_LIMITS.positions) continue
    positions = { ...current, [id]: { x: p.x, y: p.y } }
  }
  return positions ? { ...layer, positions } : layer
}

/** Stores the size the user gave a card. */
export function resizeCard(layer: Layer, id: string, size: Size): Layer {
  if (!inRange(size.width, LAYER_LIMITS.extent, 0) || !inRange(size.height, LAYER_LIMITS.extent, 0)) return layer
  const known = Object.hasOwn(layer.sizes, id)
  const current = known ? layer.sizes[id] : undefined
  if (current && current.width === size.width && current.height === size.height) return layer
  if (!known && Object.keys(layer.sizes).length >= LAYER_LIMITS.sizes) return layer
  return { ...layer, sizes: { ...layer.sizes, [id]: { width: size.width, height: size.height } } }
}

// Marks

/** Drops points that lie within `tolerance` of the line through their neighbors (Ramer-Douglas-Peucker), rounded to 0.1. */
export function simplifyStroke(points: readonly Point[], tolerance = 0.75): Point[] {
  const round = (p: Point): Point => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })
  if (points.length <= 2) return points.map(round)
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length > 0) {
    const [first, last] = stack.pop() as [number, number]
    const a = points[first] as Point
    const b = points[last] as Point
    const dx = b.x - a.x
    const dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    let far = -1
    let farthest = tolerance
    for (let i = first + 1; i < last; i++) {
      const p = points[i] as Point
      const d = length === 0 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / length
      if (d > farthest) {
        farthest = d
        far = i
      }
    }
    if (far >= 0) {
      keep[far] = 1
      stack.push([first, far], [far, last])
    }
  }
  return points.filter((_, i) => keep[i] === 1).map(round)
}

/** Adds a mark. A stroke is simplified first. Unchanged when the mark is not valid or the limit is reached. */
export function addMark(layer: Layer, input: Mark): Layer {
  if (layer.marks.length >= LAYER_LIMITS.marks) return layer
  const candidate = input.kind === 'stroke' ? { ...input, points: simplifyStroke(input.points).slice(0, LAYER_LIMITS.strokePoints) } : input
  const parsed = markSchema.safeParse(candidate)
  return parsed.success ? { ...layer, marks: [...layer.marks, parsed.data] } : layer
}

/** Replaces a mark with a changed copy, such as one moved or given a note. The ID and kind stay. */
export function updateMark(layer: Layer, id: string, change: (mark: Mark) => Mark): Layer {
  return mapItem(layer, 'mark', id, (m) => {
    const next = change(m)
    if (next === m || next.id !== m.id || next.kind !== m.kind) return m
    const parsed = markSchema.safeParse(next)
    return parsed.success ? parsed.data : m
  })
}

/** Puts one mark in the place of the lines that drew it, under the ID of the first. Unchanged when it is not valid, or one of them is gone. */
export function tidyMarks(layer: Layer, lines: readonly string[], input: Mark): Layer {
  const parsed = markSchema.safeParse(input)
  if (!parsed.success || input.id !== lines[0] || !lines.every((id) => layer.marks.some((m) => m.id === id))) return layer
  return { ...layer, marks: layer.marks.flatMap((m) => (m.id === input.id ? [parsed.data] : lines.includes(m.id) ? [] : [m])) }
}

export const deleteMark = (layer: Layer, id: string): Layer => removeItem(layer, 'mark', id)

// The agent's answers

const sameResponse = (a: Response, b: Response) => JSON.stringify(a) === JSON.stringify(b)

/**
 * True when the agent adopted an item and the board shows it: the answer names what changed, and every ID it names is
 * on this revision. An adopted answer that names nothing, or names something missing, stays next to the item instead.
 */
export function adoptionLanded(board: Board, response: Response): boolean {
  if (response.status !== 'adopted' || response.changed.length === 0) return false
  const ids = new Set([...board.components.map((c) => c.id), ...board.relationships.map((r) => r.id)])
  return response.changed.every((id) => ids.has(id))
}

/** The user keeps their item with its answer: both stay on the map, and the answer stops waiting for a decision. */
export function keepAnswer(layer: Layer, id: string): Layer {
  if (!layer.answers.some((a) => a.id === id) || layer.kept.includes(id)) return layer
  return { ...layer, kept: [...layer.kept, id] }
}

/**
 * Takes in the answers of a revision. An item leaves for the archive when the answers are to the last send and it has not
 * changed since: a drawing with any answer, and a note once it is adopted and the board shows it. Every other answer is kept next to
 * its item, which includes a full archive. An answer already taken in is skipped, so an item the user restored stays restored
 * when the same revision opens again. Answers to items the user no longer has are dropped, and so is the mark of a kept answer
 * whose item or answer is gone. A new answer to a kept item waits again. Nothing is ever deleted.
 *
 * A drawing that left this way keeps its answer in `answers` while the board answers the same send: that is how it is told from
 * one the user dismissed, and newer words to it replace those in the archive.
 */
export function receiveAnswers(layer: Layer, board: Board, now: Date): Layer {
  const respondsTo = board.responses?.respondsTo ?? ''
  const items = board.responses?.items ?? []
  const live = new Set(itemsOfLayer(layer).map((x) => x.id))
  const gone = new Set(layer.archive.flatMap((e) => (e.type === 'mark' ? [e.item.id] : [])))
  const named = new Set(items.map((r) => r.feedbackId))
  let answers = layer.answers.filter((a) => live.has(a.id) || (gone.has(a.id) && (a.response.respondsTo === respondsTo || named.has(a.id))))
  const left = new Set(answers.filter((a) => !live.has(a.id)).map((a) => a.id))
  let held = layer.kept.filter((id) => live.has(id))
  const toArchive: { id: string; response: Response }[] = []
  for (const r of items) {
    const found = findItem(layer, r.feedbackId)
    if (!found && !left.has(r.feedbackId)) continue
    const response: Response = { respondsTo, status: r.status, text: r.text, changed: r.changed }
    const known = answers.find((a) => a.id === r.feedbackId)
    if (known && sameResponse(known.response, response)) continue
    // The new answer asks for its own decision, so the old one's mark goes.
    held = held.filter((k) => k !== r.feedbackId)
    answers = [...answers.filter((a) => a.id !== r.feedbackId), { id: r.feedbackId, response }]
    // The layer knows what the last send held, so an answer to an older one cannot tell what the item said then.
    if (!found || layer.sent?.feedbackId !== respondsTo || !wasSent(layer, found.item)) continue
    // A drawing that the user put back does not leave again for other words to the same send.
    if (found.type === 'mark' ? known?.response.respondsTo !== respondsTo : adoptionLanded(board, response)) toArchive.push({ id: r.feedbackId, response })
  }
  // The oldest answers make room for new ones, and a kept mark goes with its answer, so the list stays inside its limit.
  answers = answers.slice(-LAYER_LIMITS.answers)
  held = held.filter((id) => answers.some((a) => a.id === id))
  const newer = new Map(answers.filter((a) => left.has(a.id)).map((a) => [a.id, a.response]))
  const archive = layer.archive.map((e) => {
    const response = newer.get(e.item.id)
    return response && !sameResponse(response, e.response) ? { ...e, response } : e
  })
  const sameArchive = archive.every((e, i) => e === layer.archive[i])
  const sameKept = held.length === layer.kept.length && held.every((k, i) => k === layer.kept[i])
  const heldLayer =
    answers.length === layer.answers.length && answers.every((a, i) => a === layer.answers[i]) && sameKept && sameArchive
      ? layer
      : { ...layer, answers, ...(sameKept ? {} : { kept: held }), ...(sameArchive ? {} : { archive }) }
  if (toArchive.length === 0) return heldLayer
  const next = archiveItems(heldLayer, toArchive, now)
  const drawings = next.archive.slice(heldLayer.archive.length).filter((e) => e.type === 'mark')
  return drawings.length === 0 ? next : { ...next, answers: [...next.answers, ...drawings.map((e) => ({ id: e.item.id, response: e.response }))] }
}

function itemsOfLayer(layer: Layer): Entry[] {
  return (Object.keys(COLLECTION) as UserItemType[]).flatMap((type) => list(layer, type) as readonly Entry[])
}

/** Moves the items the agent resolved, or the user dismissed, into the archive, each with its answer. Unknown IDs are skipped. */
export function archiveItems(layer: Layer, answers: readonly { id: string; response: Response }[], now: Date): Layer {
  let next = layer
  const added: ArchiveEntry[] = []
  for (const { id, response } of answers) {
    const found = findItem(next, id)
    if (!found || next.archive.length + added.length >= LAYER_LIMITS.archive) continue
    const entry = archiveEntry.safeParse({ ...found, response, archivedAt: now.toISOString() })
    if (!entry.success) continue
    added.push(entry.data)
    next = removeItem(next, found.type, id)
  }
  return added.length === 0 ? layer : { ...next, archive: [...next.archive, ...added] }
}

/** Puts an archived item back on the map, with the answer it had, so the same answer does not archive it again. It waits for a decision again. */
export function restoreArchived(layer: Layer, id: string): Layer {
  const entry = layer.archive.find((e) => e.item.id === id)
  if (!entry || findItem(layer, id)) return layer
  // A list that is full takes nothing back, since a layer past its limit could not be read again.
  if (list(layer, entry.type).length >= LAYER_LIMITS[COLLECTION[entry.type]]) return layer
  const back = withList(layer, entry.type, [...(list(layer, entry.type) as readonly Entry[]), entry.item])
  return {
    ...back,
    archive: layer.archive.filter((e) => e !== entry),
    answers: [...layer.answers.filter((a) => a.id !== id), { id, response: entry.response }].slice(-LAYER_LIMITS.answers),
    kept: layer.kept.filter((k) => k !== id),
  }
}

/** Forgets an archived item for good. */
export function dropArchived(layer: Layer, id: string): Layer {
  return layer.archive.some((e) => e.item.id === id) ? { ...layer, archive: layer.archive.filter((e) => e.item.id !== id) } : layer
}

export function recordSent(layer: Layer, sent: Sent): Layer {
  return { ...layer, sent }
}
