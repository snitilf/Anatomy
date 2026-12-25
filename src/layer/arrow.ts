import type { Board } from '../board/schema'
import { groupAreas } from '../layout/cards'
import { inflate, type Point, type Rect } from '../layout/geometry'
import type { Arrow, ArrowEnd, Hold } from './model'

/**
 * An arrow of the user, in board coordinates. An end that sticks to a part or a group keeps the place in its box that the user
 * pointed at. The line runs between those two places and is cut at the borders, so it follows when a box moves or grows.
 */

/** The boxes that an arrow can stick to. */
export interface Boxes {
  component: Readonly<Record<string, Rect>>
  group: Readonly<Record<string, Rect>>
}

export const boxesOf = (board: Board, rects: Readonly<Record<string, Rect>>): Boxes => ({ component: rects, group: groupAreas(board, rects) })

/** How near a box an end must come to stick to it, in screen pixels. */
export const REACH = 12

/** The ring around what an end sticks to while the pointer holds the end. */
export function ringOf(boxes: Boxes, on: Hold | undefined): (Rect & { rx: number }) | undefined {
  const box = boxOf(boxes, on)
  return box && on && { ...inflate(box, 3), rx: on.type === 'component' ? 15 : 19 }
}

/** The room between the head and the border it points at, so the two never run into one shape. */
export const GAP = 4
/** A cut line shorter than this says no direction, so two boxes that close to each other give up the room at their borders. */
const SHORTEST = 12
/** Each side of the head, and how far it stands from the shaft. */
const HEAD = 16
const HEAD_ANGLE = Math.PI / 6

const tenth = (n: number) => Math.round(n * 10) / 10
export const roundPoint = (p: Point): Point => ({ x: tenth(p.x), y: tenth(p.y) })

const within = (r: Rect, p: Point) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

/** How far `p` is outside a box. 0 for a point in it. */
const outside = (r: Rect, p: Point) => Math.hypot(p.x - clamp(p.x, r.x, r.x + r.width), p.y - clamp(p.y, r.y, r.y + r.height))

const area = (r: Rect) => r.width * r.height

/** Where a pointer at `p` holds a box. */
export function holdAt(type: Hold['type'], id: string, box: Rect, p: Point): Hold {
  const share = (at: number, start: number, size: number) => (size === 0 ? 0.5 : Math.round(clamp((at - start) / size, 0, 1) * 1000) / 1000)
  return { type, id, at: { x: share(p.x, box.x, box.width), y: share(p.y, box.y, box.height) } }
}

export const boxOf = (boxes: Boxes, on: Hold | undefined): Rect | undefined => (on && Object.hasOwn(boxes[on.type], on.id) ? boxes[on.type][on.id] : undefined)

/** How much farther than `reach` a box keeps an end that it has. */
const HOLD = 1.5

interface Near {
  hold: Hold
  far: number
  size: number
}

/** The nearest box of one type within `reach`. The one that is held already is nearest until the pointer is `HOLD` times as far away. */
function nearestOf(type: Hold['type'], boxes: Boxes, p: Point, reach: number, now: Hold | undefined, skip: (box: Rect) => boolean): Near | undefined {
  let best: Near | undefined
  for (const [id, box] of Object.entries(boxes[type])) {
    if (skip(box)) continue
    const away = outside(box, p)
    const held = away > 0 && now?.type === type && now.id === id
    if (away > (held ? reach * HOLD : reach)) continue
    const far = held ? 0.001 : away
    if (!best || far < best.far || (far === best.far && area(box) < best.size)) best = { hold: holdAt(type, id, box, p), far, size: area(box) }
  }
  return best
}

/**
 * What an end at `p` sticks to: the part under it, else what is nearest within `reach`. In a group, a part must be twice as near,
 * so the name of the group and the room between its parts are the group. What it sticks to already stays until the pointer is in
 * another or well away, so the end does not jump about between two that are near. A group that holds the other end is only the
 * ground that the arrow is drawn on.
 */
export function pick(boxes: Boxes, p: Point, reach: number, other?: Point, now?: Hold): Hold | undefined {
  const group = nearestOf('group', boxes, p, reach, now, (box) => other !== undefined && within(inflate(box, GAP), other))
  const inside = group?.far === 0
  const part = nearestOf('component', boxes, p, inside ? reach / 2 : reach, now, () => false)
  if (!part || !group) return (part ?? group)?.hold
  return inside || part.far <= group.far ? part.hold : group.hold
}

/** The share of the way from `a`, which is in `box`, to `b`, at which the line leaves the box. 0 when both are in it. */
function exit(box: Rect, a: Point, b: Point): number {
  if (within(box, b)) return 0
  const along = (at: number, step: number, low: number, high: number) => (step === 0 ? Infinity : ((step > 0 ? high : low) - at) / step)
  return clamp(Math.min(along(a.x, b.x - a.x, box.x, box.x + box.width), along(a.y, b.y - a.y, box.y, box.y + box.height)), 0, 1)
}

/** The place that an end points at: in its box, or where it is drawn. */
export function aimOf(end: ArrowEnd, boxes: Boxes): Point {
  const box = boxOf(boxes, end.on)
  return box && end.on ? { x: box.x + box.width * end.on.at.x, y: box.y + box.height * end.on.at.y } : { x: end.x, y: end.y }
}

/** Where the two ends of an arrow are drawn. An end whose part is gone stays where it was drawn last. */
export function endsOf(from: ArrowEnd, to: ArrowEnd, boxes: Boxes): [Point, Point] {
  const [tail, head] = [boxOf(boxes, from.on), boxOf(boxes, to.on)]
  const [a, b] = [aimOf(from, boxes), aimOf(to, boxes)]
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const on = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  for (const room of [GAP, 0]) {
    const start = tail ? exit(inflate(tail, room), a, b) : 0
    const end = 1 - (head ? exit(inflate(head, room), b, a) : 0)
    if ((end - start) * length >= SHORTEST) return [roundPoint(on(start)), roundPoint(on(end))]
  }
  return [roundPoint(a), roundPoint(b)]
}

export type Ends = Pick<Arrow, 'from' | 'to'>

const sameHold = (a: Hold | undefined, b: Hold | undefined) => a !== undefined && a.type === b?.type && a.id === b.id

/**
 * An arrow drawn from `a` to `b`, with what each end sticks to. `now` is what they stick to already. An end that is only near the
 * box of the other end is beside it, not on it.
 */
export function arrowAt(a: Point, b: Point, boxes: Boxes, reach: number, now: { from?: Hold | undefined; to?: Hold | undefined } = {}): Ends {
  let tail = pick(boxes, a, reach, b, now.from)
  let head = pick(boxes, b, reach, a, now.to)
  const box = boxOf(boxes, tail)
  if (box && sameHold(tail, head)) {
    if (!within(box, b)) head = undefined
    else if (!within(box, a)) tail = undefined
  }
  const end = (p: Point, on: Hold | undefined): ArrowEnd => ({ x: p.x, y: p.y, ...(on ? { on } : {}) })
  const [from, to] = endsOf(end(a, tail), end(b, head), boxes)
  return { from: end(from, tail), to: end(to, head) }
}

/** An arrow whose one end, `which`, is now at `p`. The other end stays as it is. */
export function reaimed(arrow: Ends, which: keyof Ends, p: Point, boxes: Boxes, reach: number, now: Hold | undefined): Ends {
  const other = arrow[which === 'from' ? 'to' : 'from']
  let on = pick(boxes, p, reach, aimOf(other, boxes), now)
  const box = boxOf(boxes, on)
  if (box && sameHold(on, other.on) && !within(box, p)) on = undefined
  const end: ArrowEnd = { x: p.x, y: p.y, ...(on ? { on } : {}) }
  const next: Ends = which === 'from' ? { from: end, to: other } : { from: other, to: end }
  const [from, to] = endsOf(next.from, next.to, boxes)
  return { from: { ...next.from, ...from }, to: { ...next.to, ...to } }
}

/** The arrow with its ends where the boxes put them. The same arrow when nothing moved. */
export function settled(arrow: Arrow, boxes: Boxes): Arrow {
  if (!arrow.from.on && !arrow.to.on) return arrow
  const [from, to] = endsOf(arrow.from, arrow.to, boxes)
  const same = from.x === arrow.from.x && from.y === arrow.from.y && to.x === arrow.to.x && to.y === arrow.to.y
  return same ? arrow : { ...arrow, from: { ...arrow.from, ...from }, to: { ...arrow.to, ...to } }
}

/** The two sides of the head. They are shorter on a short arrow, and `scale` makes them larger on a map that is far away. */
export function headOf(from: Point, to: Point, scale = 1): [Point, Point] {
  const length = Math.hypot(to.x - from.x, to.y - from.y)
  const side = Math.min(HEAD * scale, length * 0.4)
  const back = Math.atan2(from.y - to.y, from.x - to.x)
  const at = (turn: number): Point => ({ x: to.x + Math.cos(back + turn) * side, y: to.y + Math.sin(back + turn) * side })
  return [at(HEAD_ANGLE), at(-HEAD_ANGLE)]
}

/** How often a corner is written, and how many steps a side has. The pen smooths a line, and draws it even and sharp only so. */
const CORNER = 8
const STEPS = 24

/** Straight sides between corners, as the points of a line of the pen. */
export function sharpLine([first, ...corners]: readonly [Point, ...Point[]]): Point[] {
  let from = first
  return [
    first,
    ...corners.flatMap((to) => {
      const a = from
      from = to
      const side = Array.from({ length: STEPS - 1 }, (_, i) => ({ x: a.x + ((to.x - a.x) * (i + 1)) / STEPS, y: a.y + ((to.y - a.y) * (i + 1)) / STEPS }))
      return [...side, ...Array.from({ length: CORNER }, () => to)].map(roundPoint)
    }),
  ]
}

/** The points of a line with four sides: the shaft of an arrow, one side of its head, back to the tip, and the other side. */
const ARROW_POINTS = 1 + 4 * (STEPS - 1 + CORNER)

/**
 * The arrow as one line of the pen: the shaft, then both sides of the head. An older Anatomy draws the file with it. No hand draws
 * steps and corners like these, so the line also says that it is an arrow.
 */
export function strokeOf(from: Point, to: Point): Point[] {
  const [left, right] = headOf(from, to)
  return sharpLine([from, to, left, to, right])
}

/** The two ends that a line of the pen was made from with `strokeOf`, or nothing for a line that was drawn. */
export function arrowIn(points: readonly Point[]): [Point, Point] | undefined {
  const [from, to] = [points[0], points[STEPS]]
  if (!from || !to || points.length !== ARROW_POINTS) return undefined
  const near = (p: Point, q: Point | undefined) => q !== undefined && Math.abs(p.x - q.x) < 0.11 && Math.abs(p.y - q.y) < 0.11
  return strokeOf(from, to).every((p, i) => near(p, points[i])) ? [from, to] : undefined
}
