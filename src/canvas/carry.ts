import type { Point, Rect } from '../layout/geometry'
import type { Bundle } from './bundleRoutes'
import { arrowOf, roundedPath } from './bundleRoutes'
import type { EdgeShape } from './mapGeometry'
import { rounded, STUB, type Side } from './routing'

/**
 * The lines of cards in hand, drawn cheaply while the cards move. The full solve takes a few hundred milliseconds on a big
 * board, so each frame draws these instead, and the full solve runs once, after the drop:
 *
 * - a line with both ends on cards that moved by the same amount is the old line, shifted;
 * - a line with one end on a card that moved keeps its route up to the last corner before that card, and meets the
 *   card's side squarely with a short elbow. It may cross a card on the way: it lasts until the drop.
 */

const DIRECTION: Record<Side, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 } }

/** How far a detour leaves its first corner when no shorter elbow fits, in board pixels. */
const DETOUR = 40

const same = (p: Point, q: Point) => p.x === q.x && p.y === q.y
const moved = (a: Rect, b: Rect) => a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height
const shifted = (a: Rect, b: Rect) => a.width === b.width && a.height === b.height

/** The numbers of a path alternate x and y, whatever its commands are. */
export function shiftPath(d: string, dx: number, dy: number): string {
  let n = 0
  return d.replace(/-?\d*\.?\d+(?:e[-+]?\d+)?/gi, (m) => String(Number(m) + (n++ % 2 === 0 ? dx : dy)))
}

/** The side of a box that a point lies nearest to. */
function sideNear(r: Rect, p: Point): Side {
  const near: [Side, number][] = [
    ['left', Math.abs(p.x - r.x)],
    ['right', Math.abs(p.x - (r.x + r.width))],
    ['top', Math.abs(p.y - r.y)],
    ['bottom', Math.abs(p.y - (r.y + r.height))],
  ]
  return near.reduce((a, b) => (b[1] < a[1] ? b : a))[0]
}

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v))

/** Where a line that met `was` at `at` meets `now`, on the same side and at the same place along it. */
function meetingOn(side: Side, was: Rect, now: Rect, at: Point): Point {
  const along = { x: clamp(at.x + now.x - was.x, now.x, now.x + now.width), y: clamp(at.y + now.y - was.y, now.y, now.y + now.height) }
  if (side === 'left') return { x: now.x, y: along.y }
  if (side === 'right') return { x: now.x + now.width, y: along.y }
  if (side === 'top') return { x: along.x, y: now.y }
  return { x: along.x, y: now.y + now.height }
}

const direction = (p: Point, q: Point): Point => ({ x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) })
const lengthOf = (list: readonly Point[]) =>
  list.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - (list[i] as Point).x) + Math.abs(p.y - (list[i] as Point).y), 0)

/** Every run is level or upright, no run turns back on the one before it, and the last one comes in along `arrive`. */
function squareBends(list: readonly Point[], arrive: Point, lead: Point | undefined): boolean {
  const runs: Point[] = []
  const all = lead ? [lead, ...list] : [...list]
  for (let i = 1; i < all.length; i++) {
    const p = all[i - 1] as Point
    const q = all[i] as Point
    if (same(p, q)) continue
    if (p.x !== q.x && p.y !== q.y) return false
    runs.push(direction(p, q))
  }
  for (let i = 1; i < runs.length; i++) {
    const p = runs[i - 1] as Point
    const q = runs[i] as Point
    if (p.x * q.x + p.y * q.y < 0) return false
  }
  const last = runs[runs.length - 1]
  return last !== undefined && last.x === arrive.x && last.y === arrive.y
}

/**
 * The corners of a line whose last end moved to `end`, where it meets a card on `side`. `list` runs from the end that
 * stays to the old end. The line keeps its corners as far as it can: the last two are slid along, when the move allows it,
 * and else the corner before the card is joined to a point `stub` out from the card with the shortest elbow that never
 * doubles back.
 */
function joinTo(list: readonly Point[], side: Side, end: Point, stub: number): Point[] {
  const out = DIRECTION[side]
  const arrive = { x: -out.x, y: -out.y }
  const n = list.length
  const horizontal = arrive.x !== 0
  // The last run slides: its corner goes to the new level of the end, and the run before it grows or shrinks.
  if (n >= 3) {
    const q = list[n - 2] as Point
    const r = list[n - 3] as Point
    if (horizontal ? q.x === r.x : q.y === r.y) {
      const slid = horizontal ? { x: q.x, y: end.y } : { x: end.x, y: q.y }
      const room = horizontal ? (end.x - slid.x) * arrive.x : (end.y - slid.y) * arrive.y
      const whole = [...list.slice(0, n - 2), slid, end]
      if (room >= stub && squareBends(whole, arrive, undefined)) return whole
    }
  }
  const kept = list.slice(0, n - 1)
  const p = kept[kept.length - 1] as Point
  const lead = kept.length >= 2 ? undefined : direction(list[0] as Point, list[n - 1] as Point)
  const before = lead && (lead.x !== 0 || lead.y !== 0) ? { x: p.x - lead.x, y: p.y - lead.y } : undefined
  const t = { x: end.x + out.x * stub, y: end.y + out.y * stub }
  const mid = { x: (p.x + t.x) / 2, y: (p.y + t.y) / 2 }
  const tries: Point[][] = [
    [],
    [{ x: t.x, y: p.y }],
    [{ x: p.x, y: t.y }],
    [
      { x: mid.x, y: p.y },
      { x: mid.x, y: t.y },
    ],
    [
      { x: p.x, y: mid.y },
      { x: t.x, y: mid.y },
    ],
  ]
  for (const x of [p.x - DETOUR, p.x + DETOUR, t.x - DETOUR, t.x + DETOUR])
    tries.push([
      { x, y: p.y },
      { x, y: t.y },
    ])
  for (const y of [p.y - DETOUR, p.y + DETOUR, t.y - DETOUR, t.y + DETOUR])
    tries.push([
      { x: p.x, y },
      { x: t.x, y },
    ])
  let best: Point[] | undefined
  for (const between of tries) {
    const whole = [...kept, ...between, t, end]
    if (!squareBends(whole, arrive, before)) continue
    if (!best || lengthOf(whole) < lengthOf(best)) best = whole
  }
  return best ?? [...kept, t, end]
}

/**
 * The corners of a line, from `a` to `b`, with the end `which` moved from the box `was` to the box `now`. The line meets
 * the same side of the box as before.
 */
export function bendCorners(corners: readonly Point[], which: 'a' | 'b', was: Rect, now: Rect, stub: number): Point[] {
  const list = which === 'b' ? [...corners] : [...corners].reverse()
  const old = list[list.length - 1] as Point
  const side = sideNear(was, old)
  const joined = joinTo(list, side, meetingOn(side, was, now, old), stub)
  return which === 'b' ? joined : joined.reverse()
}

/** The corners of a drawn line: its straight runs, or its two ends when it has none. */
function cornersOf(shape: Pick<EdgeShape, 'runs' | 'points'>): Point[] {
  const runs = shape.runs
  if (runs && runs.length > 0) return [(runs[0] as readonly [Point, Point])[0], ...runs.map((r) => r[1])]
  const first = shape.points[0] as Point
  return [first, shape.points[shape.points.length - 1] as Point]
}

const shiftPoint = (p: Point, dx: number, dy: number): Point => ({ x: p.x + dx, y: p.y + dy })

/**
 * The lines of the cards in `ids`, drawn from the map before they were picked up: `shapes` and `before` are the lines and
 * the cards as they were then, and `rects` is where the cards are now. A line with no end on a moved card is not in the
 * result, and neither is one that was not drawn when the cards were picked up.
 */
export function carryLines(
  lines: readonly { id: string; from: string; to: string }[],
  shapes: ReadonlyMap<string, EdgeShape>,
  before: Readonly<Record<string, Rect>>,
  rects: Readonly<Record<string, Rect>>,
  ids: ReadonlySet<string>,
): Map<string, EdgeShape> {
  const out = new Map<string, EdgeShape>()
  for (const line of lines) {
    const shape = shapes.get(line.id)
    if (!shape || shape.cheap || shape.from !== line.from || shape.to !== line.to) continue
    const [fromWas, fromNow, toWas, toNow] = [before[line.from], rects[line.from], before[line.to], rects[line.to]]
    if (!fromWas || !fromNow || !toWas || !toNow) continue
    const a = ids.has(line.from) && moved(fromWas, fromNow)
    const b = ids.has(line.to) && moved(toWas, toNow)
    if (!a && !b) continue
    if (a && b) {
      const dx = fromNow.x - fromWas.x
      const dy = fromNow.y - fromWas.y
      if (!shifted(fromWas, fromNow) || !shifted(toWas, toNow) || toNow.x - toWas.x !== dx || toNow.y - toWas.y !== dy) continue
      out.set(line.id, {
        ...shape,
        path: shiftPath(shape.path, dx, dy),
        points: shape.points.map((p) => shiftPoint(p, dx, dy)),
        ...(shape.runs ? { runs: shape.runs.map(([p, q]) => [shiftPoint(p, dx, dy), shiftPoint(q, dx, dy)] as const) } : {}),
        labelX: shape.labelX + dx,
        labelY: shape.labelY + dy,
        cheap: true,
        carried: 'whole',
      })
      continue
    }
    const route = rounded(a ? bendCorners(cornersOf(shape), 'a', fromWas, fromNow, STUB) : bendCorners(cornersOf(shape), 'b', toWas, toNow, STUB))
    const { crowded: _crowded, runs: _runs, ...rest } = shape
    out.set(line.id, {
      ...rest,
      path: route.d,
      points: route.points,
      ...(route.runs ? { runs: route.runs } : {}),
      cheap: true,
      carried: 'bent',
    })
  }
  return out
}

/**
 * The lines of the far view with the blocks they join moved: `base` is the set drawn for the blocks `was`, and `now` is
 * where the blocks are. A line that joins no block that moved is the same object. Lines are drawn in board pixels at a third
 * of the size the map solves them in, so a stub is `grow` times as long.
 */
export function carryBundles(base: readonly Bundle[], was: ReadonlyMap<string, Rect>, now: ReadonlyMap<string, Rect>, grow: number): Bundle[] {
  return base.map((bundle) => {
    const aWas = was.get(bundle.a)
    const aNow = now.get(bundle.a)
    const bWas = was.get(bundle.b)
    const bNow = now.get(bundle.b)
    if (!aWas || !aNow || !bWas || !bNow) return bundle
    const a = moved(aWas, aNow)
    const b = moved(bWas, bNow)
    if (!a && !b) return bundle
    let points: Point[]
    if (a && b && shifted(aWas, aNow) && shifted(bWas, bNow) && aNow.x - aWas.x === bNow.x - bWas.x && aNow.y - aWas.y === bNow.y - bWas.y) {
      const dx = aNow.x - aWas.x
      const dy = aNow.y - aWas.y
      points = bundle.points.map((p) => shiftPoint(p, dx, dy))
    } else {
      points = bundle.points
      if (b) points = bendCorners(points, 'b', bWas, bNow, STUB * grow)
      if (a) points = bendCorners(points, 'a', aWas, aNow, STUB * grow)
    }
    return { ...bundle, d: roundedPath(points), points, arrow: arrowOf(bundle, points) }
  })
}
