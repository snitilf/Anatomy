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
 * The corners of a line from the point `k`, its first corner on the end that stays, to a card that moved. `lead` is the
 * way the line runs into `k`. The line leaves the card from `side` at `end`, runs `stub` straight out, and joins `k` with an
 * L or a Z of at most two corners that never doubles back. Where none fits, a detour of more corners does.
 */
function joinTo(kept: readonly Point[], lead: Point | undefined, side: Side, end: Point, stub: number): Point[] {
  const out = DIRECTION[side]
  const arrive = { x: -out.x, y: -out.y }
  const k = kept[kept.length - 1] as Point
  const s = { x: end.x + out.x * stub, y: end.y + out.y * stub }
  const before = kept.length === 1 && lead && (lead.x !== 0 || lead.y !== 0) ? { x: k.x - lead.x, y: k.y - lead.y } : undefined
  const mid = { x: (k.x + s.x) / 2, y: (k.y + s.y) / 2 }
  const tries: Point[][] = [
    [],
    [{ x: s.x, y: k.y }],
    [{ x: k.x, y: s.y }],
    [
      { x: mid.x, y: k.y },
      { x: mid.x, y: s.y },
    ],
    [
      { x: k.x, y: mid.y },
      { x: s.x, y: mid.y },
    ],
  ]
  const detours: Point[][] = []
  for (const x of [k.x - DETOUR, k.x + DETOUR, s.x - DETOUR, s.x + DETOUR])
    detours.push([
      { x, y: k.y },
      { x, y: s.y },
    ])
  for (const y of [k.y - DETOUR, k.y + DETOUR, s.y - DETOUR, s.y + DETOUR])
    detours.push([
      { x: k.x, y },
      { x: s.x, y },
    ])
  for (const group of [tries, detours]) {
    let best: Point[] | undefined
    for (const between of group) {
      const whole = [...kept, ...between, s, end]
      if (!squareBends(whole, arrive, before)) continue
      if (!best || lengthOf(whole) < lengthOf(best)) best = whole
    }
    if (best) return best
  }
  return [...kept, s, end]
}

/** The side of the box that faces a point: left or right when the point lies more to the side, else top or bottom. */
function facing(r: Rect, p: Point): Side {
  const dx = (p.x - (r.x + r.width / 2)) / Math.max(1, r.width)
  const dy = (p.y - (r.y + r.height / 2)) / Math.max(1, r.height)
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'left' : 'right'
  return dy < 0 ? 'top' : 'bottom'
}

/** A point on a side of a box, as near `at` as the corners allow. */
function onSide(r: Rect, side: Side, at: Point): Point {
  const inset = Math.min(16, r.width / 2, r.height / 2)
  const x = clamp(at.x, r.x + inset, r.x + r.width - inset)
  const y = clamp(at.y, r.y + inset, r.y + r.height - inset)
  if (side === 'left') return { x: r.x, y }
  if (side === 'right') return { x: r.x + r.width, y }
  if (side === 'top') return { x, y: r.y }
  return { x, y: r.y + r.height }
}

/**
 * The corners of a line, from `a` to `b`, with the end `which` moved from the box `was` to the box `now`. The line keeps its
 * route only from the end that stays to its first corner. It leaves the moved box from the side that faces that corner,
 * at the place it had when that is still the side it met, and else as near the corner as the side allows.
 */
export function bendCorners(corners: readonly Point[], which: 'a' | 'b', was: Rect, now: Rect, stub: number): Point[] {
  const list = which === 'b' ? [...corners] : [...corners].reverse()
  const old = list[list.length - 1] as Point
  const first = list[0] as Point
  const second = list[1] as Point
  // The first corner, or the end that stays when the line was one straight run.
  const kept = list.length >= 3 ? [first, second] : [first]
  const k = kept[kept.length - 1] as Point
  const lead = direction(first, second)
  const side = facing(now, k)
  const end = side === sideNear(was, old) ? meetingOn(side, was, now, old) : onSide(now, side, k)
  const joined = joinTo(kept, lead, side, end, stub)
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
