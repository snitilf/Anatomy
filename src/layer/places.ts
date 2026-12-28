import type { Board } from '../board/schema'
import { groupAreas, laidRects, placeCards, placeKept } from '../layout/cards'
import { overlaps, type Point, type Rect } from '../layout/geometry'
import { pushApart } from '../layout/push'
import { boxesOf, roundPoint, settled } from './arrow'
import { fingerprintItem } from './fingerprint'
import type { Layer, Mark } from './model'
import { wasSent } from './status'

/**
 * The layer with its drawings where the app moved them, in the same order. That changes what a mark holds and not what it says,
 * so one that was sent as it was is still sent as it is.
 */
function withMoved(layer: Layer, marks: Mark[]): Layer {
  const next = { ...layer, marks }
  if (!layer.sent) return next
  const moved = new Map<string, string>()
  layer.marks.forEach((was, i) => {
    const mark = marks[i]
    if (mark && mark !== was && wasSent(layer, was)) moved.set(was.id, fingerprintItem(mark))
  })
  if (moved.size === 0) return next
  const items = layer.sent.items.map((s) => ({ id: s.id, fingerprint: moved.get(s.id) ?? s.fingerprint }))
  return { ...next, sent: { ...layer.sent, items } }
}

/**
 * The layer with every card held where it is drawn now. The first mark calls it, since marks are stored in
 * board coordinates: from then on a change to the layout never slides a card out from under them. A layer that already
 * holds its cards is returned as it is.
 */
export function holdPlaces(layer: Layer, board: Board): Layer {
  return layer.placed ? layer : { ...layer, placed: placeCards(board, layer) }
}

/** A revision placed over a layer, and, when the layout had to be tidied to make room, the layer as it was before the tidy. */
export interface PlacedRevision {
  layer: Layer
  untidied?: Layer
}

/**
 * A new revision of the board opens over this layer, which belongs to `previous`. Every card keeps the place it had, the
 * cards the revision added go beside a neighbor, and the parts
 * it removed keep their places for their ghosts until the revision is marked seen. A part the revision moved to
 * another group leaves its place, and the user's move of it, and is placed like a new part, beside its new group; its marks
 * go with it. When a new or regrouped part finds no free spot in or beside its group, its group's area would reach over
 * another group, so the board is laid out again as Tidy layout does, and `untidied` is the still layout, one undo away.
 */
export function placeRevision(layer: Layer, previous: Board, board: Board): PlacedRevision {
  const was = placeCards(previous, layer)
  const groupWas = new Map(previous.components.map((c) => [c.id, c.group]))
  const regrouped = new Set(board.components.filter((c) => groupWas.has(c.id) && groupWas.get(c.id) !== c.group).map((c) => c.id))
  const held = Object.fromEntries(Object.entries(was).filter(([id]) => !regrouped.has(id)))
  const positions = Object.fromEntries(Object.entries(layer.positions).filter(([id]) => !regrouped.has(id)))
  const now = placeKept(board, { positions, sizes: layer.sizes, placed: held })
  const kept = new Set(board.components.map((c) => c.id))
  const removed = Object.fromEntries(Object.entries(was).filter(([id]) => !kept.has(id)))
  const marks = layer.marks.map((m) => follow(m, was, now.rects))
  const still = withMoved({ ...layer, positions: regrouped.size > 0 ? positions : layer.positions, placed: { ...now.rects, ...removed } }, marks)
  if (now.crowded.length === 0) return { layer: still }
  const tidied = tidyLayout(still, board)
  return tidied === still ? { layer: still } : { layer: tidied, untidied: still }
}

/** Whether a card sits somewhere else in one layer than in the other: a step of undo across Tidy layout, for one. */
export function laidOutApart(board: Board, a: Layer, b: Layer): boolean {
  if (a.placed === b.placed) return false
  const one = placeCards(board, a)
  const two = placeCards(board, b)
  return board.components.some((c) => one[c.id]?.x !== two[c.id]?.x || one[c.id]?.y !== two[c.id]?.y)
}

/** The layer without the places of parts that are no longer on the board, which only a ghost needed. Itself when there are none. */
export function dropRemovedPlaces(layer: Layer, board: Board): Layer {
  const placed = layer.placed
  if (!placed) return layer
  const ids = new Set(board.components.map((c) => c.id))
  if (Object.keys(placed).every((id) => ids.has(id))) return layer
  return { ...layer, placed: Object.fromEntries(Object.entries(placed).filter(([id]) => ids.has(id))) }
}

/** The box a mark covers. */
function boxOf(mark: Mark): Rect {
  if (mark.kind === 'ellipse') return { x: mark.x, y: mark.y, width: mark.width, height: mark.height }
  const points = mark.kind === 'arrow' ? [mark.from, mark.to] : mark.points
  const xs = points.map((p) => p.x)
  const ys = points.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y }
}

const area = (a: Rect, b: Rect) => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return w > 0 && h > 0 ? w * h : 0
}

/** How far the card that a box covers most moved, or nothing when it covers no card. A line with no height still counts. */
function shiftUnder(box: Rect, before: Readonly<Record<string, Rect>>, after: Readonly<Record<string, Rect>>): Point | undefined {
  const probe = { ...box, width: Math.max(box.width, 1), height: Math.max(box.height, 1) }
  let best: { id: string; share: number } | undefined
  for (const [id, r] of Object.entries(before)) {
    if (!after[id] || !overlaps(probe, r)) continue
    const share = area(probe, r)
    if (!best || share > best.share) best = { id, share }
  }
  if (!best) return undefined
  const a = before[best.id] as Rect
  const b = after[best.id] as Rect
  return { x: b.x - a.x, y: b.y - a.y }
}

/** Every arrow that sticks to something, with its ends where the cards of the layer put them. The layer itself when none moved. */
export function settleArrows(layer: Layer, board: Board): Layer {
  if (!layer.marks.some((m) => m.kind === 'arrow' && (m.from.on ?? m.to.on))) return layer
  const boxes = boxesOf(board, placeCards(board, layer))
  const marks = layer.marks.map((m) => (m.kind === 'arrow' ? settled(m, boxes) : m))
  return marks.every((m, i) => m === layer.marks[i]) ? layer : withMoved(layer, marks)
}

/** A mark over a card goes with that card. A mark that covers no card stays where it is, and an arrow that sticks to something is settled after it. */
export function follow(mark: Mark, before: Readonly<Record<string, Rect>>, after: Readonly<Record<string, Rect>>): Mark {
  if (mark.kind === 'arrow' && (mark.from.on ?? mark.to.on)) return mark
  const shift = shiftUnder(boxOf(mark), before, after)
  if (!shift || (shift.x === 0 && shift.y === 0)) return mark
  if (mark.kind === 'stroke') return { ...mark, points: mark.points.map((p) => ({ x: p.x + shift.x, y: p.y + shift.y })) }
  const moved = (p: Point): Point => ({ x: p.x + shift.x, y: p.y + shift.y })
  // To a tenth, as the file holds an arrow, so a reload does not change one that was sent.
  return mark.kind === 'arrow' ? { ...mark, from: roundPoint(moved(mark.from)), to: roundPoint(moved(mark.to)) } : { ...mark, ...moved(mark) }
}

/**
 * Lays the board out again, as if it opened for the first time: the cards the user moved go back into the layout, and a
 * card the user resized keeps its size while the cards it covers step aside. A mark over a card goes with
 * that card. The new places are held, and the places of removed parts go with them, so their ghosts leave the map.
 * Returns the layer itself when the board is laid out that way already.
 */
export function tidyLayout(layer: Layer, board: Board): Layer {
  const before = placeCards(board, layer)
  const after = placeCards(board, { positions: {}, sizes: layer.sizes })
  const resized = new Set(Object.keys(layer.sizes).filter((id) => after[id]))
  if (resized.size > 0) {
    const groupOf = new Map(board.components.map((c) => [c.id, c.group]))
    const pinned = new Set([...resized, ...board.components.filter((c) => c.position).map((c) => c.id)])
    const ruled = laidRects(board, after, layer.sizes, (id) => !pinned.has(id))
    for (const [id, p] of Object.entries(pushApart(ruled, pinned, { groupOf: (id) => groupOf.get(id), areas: groupAreas(board, ruled) }))) {
      const r = after[id]
      const was = ruled[id]
      if (r && was) after[id] = { ...r, x: r.x + (p.x - was.x), y: r.y + (p.y - was.y) }
    }
  }
  const ids = new Set(board.components.map((c) => c.id))
  const ghosts = Object.keys(layer.placed ?? {}).some((id) => !ids.has(id))
  const same = board.components.every((c) => {
    const a = before[c.id]
    const b = after[c.id]
    return a && b && a.x === b.x && a.y === b.y
  })
  if (same && !ghosts && Object.keys(layer.positions).length === 0) return layer
  const marks = layer.marks.map((m) => follow(m, before, after))
  return withMoved({ ...layer, positions: {}, placed: after }, marks)
}
