import { center, contains as inside, inflate, type Point, type Rect } from '../layout/geometry'
import { groupBand, groupTitle } from './bands'
import { must } from '../util/must.ts'

export type { Rect }
export type Side = 'left' | 'right' | 'top' | 'bottom'

/** A drawn connection: the SVG path, and points along it for placing the label. */
export interface Route {
  d: string
  points: Point[]
  /** The straight runs of a routed path. Later connections keep off them. */
  runs?: [Point, Point][]
  /** No path keeps the wanted spacing to the other lines. The line is drawn anyway, and runs closer than `TRACK` to another. */
  crowded?: true
}

/** Counts of the work the router does, for tests to assert on. Each is one integer increment, and nothing reads them in the app. */
export const routeStats = { searches: 0, expansions: 0, laneSorts: 0 }
export function resetRouteStats(): void {
  routeStats.searches = 0
  routeStats.expansions = 0
  routeStats.laneSorts = 0
}

export interface Plan {
  out: Side
  in: Side
  a: Point
  b: Point
  /** The side of a card is too full for a track between each anchor: the line is drawn, and marked crowded. */
  crowded?: true
}

export const NORMAL: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
}

export type Sides = { out: Side; in: Side }

/**
 * Which sides of the two cards a connection leaves from and arrives at. With the `obstacles` of the map, a connection
 * to a card behind and on another row takes one bend when one is free (`bendChoices`). `held` is the choice it had in
 * the build before: it stays, so a card that moves elsewhere on the map does not turn the line.
 */
export function pickSides(from: Rect, to: Rect, obstacles?: Obstacles, held?: Sides): Sides {
  if (to.x >= from.x + from.width) return { out: 'right', in: 'left' }
  if (to.x + to.width <= from.x) {
    const across: Sides = { out: 'left', in: 'right' }
    if (!obstacles) return across
    const bends = bendChoices(from, to)
    const same = (s: Sides) => s.out === held?.out && s.in === held.in
    if (held && [across, ...bends].some(same)) return held
    return bends.find((sides) => bendFree(from, to, sides, obstacles)) ?? across
  }
  return to.y >= from.y ? { out: 'bottom', in: 'top' } : { out: 'top', in: 'bottom' }
}

/**
 * The sides for a line with one bend to a card that lies behind `from` and wholly below or above it, such as the first
 * card of the next row. Side to side, such a line takes two bends and runs back through its own row. The line leaves
 * from the bottom or the top when that bend is free, else it arrives at the top or the bottom.
 */
function bendChoices(from: Rect, to: Rect): Sides[] {
  if (to.y >= from.y + from.height)
    return [
      { out: 'bottom', in: 'right' },
      { out: 'left', in: 'top' },
    ]
  if (to.y + to.height <= from.y)
    return [
      { out: 'top', in: 'right' },
      { out: 'left', in: 'bottom' },
    ]
  return []
}

/** A bend is free when it is clear of every card and group name, outside every group area that holds neither card, and not alongside the border of a group. */
function bendFree(from: Rect, to: Rect, sides: Sides, obstacles: Obstacles): boolean {
  const holds = (g: Rect, r: Rect) => r.x >= g.x && r.y >= g.y && r.x + r.width <= g.x + g.width && r.y + r.height <= g.y + g.height
  const own = obstacles.groups.filter((g) => holds(g, from) || holds(g, to))
  const plan = { ...sides, a: sideMiddle(from, sides.out), b: sideMiddle(to, sides.in) }
  const points = elbow(plan)
  return (
    points.length === 3 &&
    elbowClear(points, plan, obstacles) &&
    runsOf(points).every(([p, q]) => obstacles.groupCost(p, q, own) === 0 && !obstacles.alongBorder(p, q))
  )
}

/** How far apart connections that share a side of a card meet it, when the side has room. */
const SPREAD = 24
/** Connections that share a side of a card never meet it closer than this. */
const MIN_SPREAD = 16
/** Anchors keep this far from the corners of a card. */
const EDGE_MARGIN = 8

function sideMiddle(r: Rect, side: Side): Point {
  if (side === 'left') return { x: r.x, y: r.y + r.height / 2 }
  if (side === 'right') return { x: r.x + r.width, y: r.y + r.height / 2 }
  if (side === 'top') return { x: r.x + r.width / 2, y: r.y }
  return { x: r.x + r.width / 2, y: r.y + r.height }
}

/** The plan for a connection between two cards that leaves and arrives at the given sides, each at the middle of its side. */
export function planThrough(from: Rect, to: Rect, out: Side, into: Side): Plan {
  return { out, in: into, a: sideMiddle(from, out), b: sideMiddle(to, into) }
}

export interface EdgeEnds {
  id: string
  from: string
  to: string
}

/**
 * Chooses the sides and the exact meeting points for every connection.
 * Connections that share a side of a card spread out along it, ordered by where
 * the other end is, so two connections between the same pair run side by side.
 * Pass the `obstacles` of the map to let a connection to a card behind and on another row take one bend, and the sides
 * that connections `held` in the build before, by ID, to keep them (`pickSides`).
 */
export function planEdges(
  rects: Readonly<Record<string, Rect>>,
  edges: readonly EdgeEnds[],
  obstacles?: Obstacles,
  held?: ReadonlyMap<string, Sides>,
): Map<string, Plan> {
  /** `turn` is -1 for an end that takes its place among ends with the same `across` in the reverse order. */
  type Use = { edge: string; end: 'a' | 'b'; card: string; side: Side; across: number; other: Rect; turn: 1 | -1 }
  // The order of the ends along a side: by where the other end is, then by name, so the picture is the same each time.
  const inOrder = (p: Use, q: Use) => p.across - q.across || p.turn - q.turn || (p.edge < q.edge ? -1 : 1) * p.turn
  const plans = new Map<string, Plan>()
  const vertical = (s: Side) => s === 'left' || s === 'right'
  const all: Use[] = []
  for (const e of edges) {
    const from = rects[e.from]
    const to = rects[e.to]
    if (!from || !to) continue
    const sides = pickSides(from, to, obstacles, held?.get(e.id))
    plans.set(e.id, { out: sides.out, in: sides.in, a: sideMiddle(from, sides.out), b: sideMiddle(to, sides.in) })
    const fromC = center(from)
    const toC = center(to)
    // Two lines between the same pair that bend once toward a card above nest when their two ends are in opposite orders.
    const nests = (sides.out === 'top' && sides.in === 'right') || (sides.out === 'left' && sides.in === 'bottom')
    all.push({ edge: e.id, end: 'a', card: e.from, side: sides.out, across: vertical(sides.out) ? toC.y : toC.x, other: to, turn: 1 })
    all.push({ edge: e.id, end: 'b', card: e.to, side: sides.in, across: vertical(sides.in) ? fromC.y : fromC.x, other: from, turn: nests ? -1 : 1 })
  }

  const uses = new Map<string, Use[]>()
  const file = (u: Use) => {
    const key = `${u.card}|${u.side}`
    const list = uses.get(key)
    if (list) list.push(u)
    else uses.set(key, [u])
  }
  all.forEach(file)

  // How many anchors a side holds, a track apart and clear of the corners.
  const capacity = (card: Rect, side: Side) => Math.floor(((vertical(side) ? card.height : card.width) - 2 * EDGE_MARGIN) / MIN_SPREAD) + 1
  // A side with more connections than room sends the surplus, the ones furthest out, to the side that faces their other end.
  for (const [key, list] of [...uses]) {
    const card = rects[key.slice(0, key.lastIndexOf('|'))]
    if (!card) continue
    const side = must(list[0]).side
    const cap = capacity(card, side)
    if (list.length <= cap) continue
    const mid = center(card)
    list.sort(inOrder)
    const middle = vertical(side) ? mid.y : mid.x
    const move = [...list].sort((p, q) => Math.abs(q.across - middle) - Math.abs(p.across - middle) || (p.edge < q.edge ? -1 : 1)).slice(0, list.length - cap)
    for (const u of move) {
      const o = center(u.other)
      const alt: Side = vertical(side) ? (o.y >= mid.y ? 'bottom' : 'top') : o.x >= mid.x ? 'right' : 'left'
      const target = uses.get(`${u.card}|${alt}`)?.length ?? 0
      if (target >= capacity(card, alt)) continue
      list.splice(list.indexOf(u), 1)
      u.side = alt
      u.across = vertical(alt) ? o.y : o.x
      file(u)
      const plan = must(plans.get(u.edge))
      if (u.end === 'a') {
        plan.out = alt
        plan.a = sideMiddle(card, alt)
      } else {
        plan.in = alt
        plan.b = sideMiddle(card, alt)
      }
    }
  }

  for (const [key, list] of uses) {
    const card = rects[key.slice(0, key.lastIndexOf('|'))]
    if (!card) continue
    const side = list[0]?.side
    if (!side) continue
    const along = vertical(side) ? 'y' : 'x'
    const room = (vertical(side) ? card.height : card.width) - 2 * EDGE_MARGIN
    const n = list.length
    // The anchors stay on the card. A side too full for a track between each is squeezed, and its lines are marked.
    const gap = n > 1 ? Math.min(SPREAD, room / (n - 1)) : 0
    list.sort(inOrder)
    list.forEach((use, i) => {
      const plan = plans.get(use.edge)
      if (!plan) return
      if (n > 1 && gap < MIN_SPREAD) plan.crowded = true
      const point = use.end === 'a' ? plan.a : plan.b
      point[along] = Math.round(point[along] + (i - (n - 1) / 2) * gap)
    })
  }
  straighten(rects, plans, uses)
  return plans
}

/** Where one end of a connection meets a card. */
interface Anchor {
  edge: string
  end: 'a' | 'b'
  card: string
  side: Side
  /** The card at the other end. */
  other: Rect
}

/** Two ends that face each other this close to level are lined up, since so short a jog reads as a wobble, not a bend. */
const MAX_JOG = 48

/**
 * Lines up the two ends of a connection between cards that face each other, when they are off by a short jog and one end
 * can move there: inside its side, clear of the corners, a track from the other anchors on that side, and in the same
 * order among them, so the lines leaving that side still do not cross. The line is then one straight run, which reads
 * better and leaves its label a whole run to sit on.
 */
function straighten(rects: Readonly<Record<string, Rect>>, plans: ReadonlyMap<string, Plan>, uses: ReadonlyMap<string, readonly Anchor[]>): void {
  const pointOf = (u: Anchor) => {
    const plan = plans.get(u.edge) as Plan
    return u.end === 'a' ? plan.a : plan.b
  }
  // Moves one end to `value` along its side when that keeps it on the side, apart from and in order with the others.
  const moveTo = (u: Anchor, value: number): boolean => {
    const card = rects[u.card]
    if (!card) return false
    const across = u.side === 'left' || u.side === 'right'
    const along = across ? 'y' : 'x'
    const lo = (across ? card.y : card.x) + EDGE_MARGIN
    const hi = (across ? card.y + card.height : card.x + card.width) - EDGE_MARGIN
    if (value < lo || value > hi) return false
    const point = pointOf(u)
    const now = point[along]
    for (const other of uses.get(`${u.card}|${u.side}`) ?? []) {
      if (other.edge === u.edge && other.end === u.end) continue
      const at = pointOf(other)[along]
      if (Math.abs(at - value) < MIN_SPREAD) return false
      if (Math.sign(at - now) !== Math.sign(at - value)) return false
    }
    point[along] = value
    return true
  }
  const ends = new Map<string, { a?: Anchor; b?: Anchor }>()
  for (const list of uses.values()) {
    for (const u of list) {
      const entry = ends.get(u.edge) ?? {}
      entry[u.end] = u
      ends.set(u.edge, entry)
    }
  }
  for (const [edge, plan] of plans) {
    const facing =
      (plan.out === 'right' && plan.in === 'left') ||
      (plan.out === 'left' && plan.in === 'right') ||
      (plan.out === 'bottom' && plan.in === 'top') ||
      (plan.out === 'top' && plan.in === 'bottom')
    if (!facing) continue
    const along = plan.out === 'left' || plan.out === 'right' ? 'y' : 'x'
    const jog = Math.abs(plan.a[along] - plan.b[along])
    if (jog === 0 || jog > MAX_JOG) continue
    const { a, b } = ends.get(edge) ?? {}
    if (!a || !b) continue
    // The end on the side with fewer lines moves first: it has more room.
    const sideCount = (u: Anchor) => uses.get(`${u.card}|${u.side}`)?.length ?? 0
    const [first, second] = sideCount(b) <= sideCount(a) ? [b, a] : [a, b]
    if (!moveTo(first, pointOf(second)[along])) moveTo(second, pointOf(first)[along])
  }
}

const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

/** True when the straight run from p to q crosses the inside of the rectangle. */
function crosses(p: Point, q: Point, r: Rect): boolean {
  const minX = Math.min(p.x, q.x)
  const maxX = Math.max(p.x, q.x)
  const minY = Math.min(p.y, q.y)
  const maxY = Math.max(p.y, q.y)
  return maxX > r.x && minX < r.x + r.width && maxY > r.y && minY < r.y + r.height
}

/** How long a straight run is inside a rectangle. */
function lengthInside(p: Point, q: Point, r: Rect): number {
  if (p.y === q.y) {
    if (p.y <= r.y || p.y >= r.y + r.height) return 0
    return Math.max(0, Math.min(Math.max(p.x, q.x), r.x + r.width) - Math.max(Math.min(p.x, q.x), r.x))
  }
  if (p.x <= r.x || p.x >= r.x + r.width) return 0
  return Math.max(0, Math.min(Math.max(p.y, q.y), r.y + r.height) - Math.max(Math.min(p.y, q.y), r.y))
}

/**
 * True when a line comes within the keep-out margin of any of these cards.
 * It is the check for a line drawn earlier: it stays valid while no card has moved into its way.
 */
export function lineHitsCards(points: readonly Point[], cards: readonly Rect[]): boolean {
  const zones = cards.map((c) => inflate(c, MARGIN - 2))
  for (let i = 0; i < points.length; i++) {
    const p = points[i] as Point
    const q = points[i + 1] ?? p
    for (const zone of zones) if (crosses(p, q, zone)) return true
  }
  return false
}

export function hitsAnyCard(route: Route, cards: readonly Rect[]): boolean {
  const boxes = cards.map((c) => inflate(c, 4))
  return route.points.some((p) => boxes.some((b) => inside(b, p)))
}

/** How many times lines that found no room are routed again first. */
export const RIP_UP_PASSES = 2
/** Lines keep this far from every card they pass. */
const MARGIN = 16
/** A line leaves a card straight out for at least this long, so its arrowhead never sits on a bend. */
export const STUB = 20
const TURN_COST = 36
/** Rounded corners. */
export const RADIUS = 8
/** Extra cost per unit of a run that lies along a path already drawn, so connections spread over the tracks of a gap. */
const SHARE_COST = 2.5
/** Extra cost for crossing a line already drawn. */
const CROSS_COST = 30
/** Extra cost per unit of a run inside a group area that neither end belongs to. */
const GROUP_COST = 0.6
/**
 * Extra cost per unit of such a run when it lies in the first lane inside a border of that area, alongside the border.
 * A line there reads as a second outline of the group, so it costs as much as lying along another line. The path
 * search leans toward the goal (`GREED`), so the plain `GROUP_COST` alone does not keep a long line out of that lane.
 */
const GROUP_EDGE_COST = SHARE_COST
/** Parallel runs of different lines that lie alongside each other are at least this far apart. */
export const TRACK = 16
/** A run alongside the border of a group for longer than this reads as part of its outline. A shorter one is a turn. */
const BESIDE_RUN = 24
/** A run moved off a border may move the runs in its way first, this many deep. */
const SPREAD_DEPTH = 3
/** A search gives the way back to its caller after this many expansions, so a caller that works in slices of a frame can stop between them. */
export const SEARCH_SLICE = 1024
/** The search stops after this many steps. A grid of lanes seldom needs a fiftieth of it. */
const SEARCH_LIMIT = 30000
/** A search that must keep every track free gives up sooner: when the room is not there it never finds it. */
const STRICT_LIMIT = 12000
/** The search leans toward the goal by this much. Above 1 it finds a path far sooner, at most this factor longer than the best. */
const GREED = 1.5
const BUCKET = 128
const bucketKey = (bx: number, by: number) => (bx + 4096) * 8192 + (by + 4096)

/** Sorted, with values within 3 of an earlier one dropped. */
function uniqueSorted(values: number[]): number[] {
  routeStats.laneSorts++
  const sorted = [...values].sort((a, b) => a - b)
  const out: number[] = []
  for (const v of sorted) {
    const last = out[out.length - 1]
    if (last === undefined || v - last > 3) out.push(v)
  }
  return out
}

/** The tracks on each side of the middle of a gap that the search considers. */
const MID_TRACKS = 4
/** Tracks laid just outside every group area, and outside the whole drawing. */
const GROUP_TRACKS = 3
/** Tracks along each side of a card, for the lines that leave it and must turn at once. */
const SIDE_TRACKS = 4
const EDGE_TRACKS = 8

/**
 * Where the runs of a line may lie. Every run alongside others sits on a multiple of `TRACK`, so two runs that are not
 * on the same track are always a whole track apart: a gap holds as many lines as it has tracks, and none can sit
 * between two.
 */
const onTrack = (v: number): number => Math.round(v / TRACK) * TRACK

/** Lines worth running along: a track just off every card, and the tracks down the middle of each gap between cards. */
function laneValues(edges: { lo: number; hi: number }[]): number[] {
  const values: number[] = []
  for (const e of edges) {
    for (let k = 0; k < SIDE_TRACKS; k++)
      values.push(Math.floor((e.lo - MARGIN) / TRACK) * TRACK - k * TRACK, Math.ceil((e.hi + MARGIN) / TRACK) * TRACK + k * TRACK)
  }
  for (const p of edges) {
    for (const q of edges) {
      const gap = q.lo - p.hi
      if (gap <= 2 * MARGIN || gap >= 320) continue
      const first = Math.ceil((p.hi + MARGIN - 2) / TRACK)
      const last = Math.floor((q.lo - MARGIN + 2) / TRACK)
      const mid = Math.round((p.hi + q.lo) / 2 / TRACK)
      for (let k = first; k <= last; k++) if (Math.abs(k - mid) <= MID_TRACKS) values.push(k * TRACK)
    }
  }
  return values
}

/**
 * The lanes of the grid. `sorted` is the lanes of the cards, sorted and thinned once (see `uniqueSorted`). The exact values
 * asked for are kept, and the lanes near them give way, so a run can start and end where it must.
 */
function mergeLanes(exact: readonly number[], sorted: readonly number[]): number[] {
  const own = [...new Set(exact)].sort((a, b) => a - b)
  const out: number[] = []
  let next = 0
  for (const v of sorted) {
    while (next < own.length && (own[next] as number) < v) out.push(own[next++] as number)
    let near = false
    for (const e of own) if (Math.abs(e - v) <= 3) near = true
    if (!near) out.push(v)
  }
  while (next < own.length) out.push(own[next++] as number)
  return out
}

/** A run already drawn, kept by direction so the cost of a new run reads only the runs that matter. */
type Run = readonly [Point, Point]

const LINE_BUCKET = 8
const SPAN_BUCKET = 64
/** The buckets on each side of a line that hold every run closer than `TRACK` to it. */
const NEAR_BUCKETS = Math.ceil(TRACK / LINE_BUCKET) + 1

/** Runs that lie the same way, three numbers for each: the line it lies on, where it starts and where it ends. */
type Runs = readonly number[]
const NO_RUNS: Runs = []

function file(map: Map<number, number[]>, key: number, at: number, lo: number, hi: number): void {
  const list = map.get(key)
  if (list) list.push(at, lo, hi)
  else map.set(key, [at, lo, hi])
}

/** `total`, and how much of the stretch from `lo` to `hi` of the line `at` lies along these runs, within a few pixels. */
function addShared(total: number, runs: Runs, at: number, lo: number, hi: number): number {
  for (let n = 0; n < runs.length; n += 3) {
    if (Math.abs((runs[n] as number) - at) > 4) continue
    total += Math.max(0, Math.min(hi, runs[n + 2] as number) - Math.max(lo, runs[n + 1] as number))
  }
  return total
}

/** True when a line and a run lie closer than `TRACK` to each other. */
const isNear = (run: number, at: number): boolean => Math.abs(run - at) <= TRACK - 0.5
/** True when the stretch from `lo` to `hi` of the line `at` lies alongside one of these runs, closer than `TRACK`, for any length. */
function anyTight(runs: Runs, at: number, lo: number, hi: number): boolean {
  for (let n = 0; n < runs.length; n += 3) {
    if (isNear(runs[n] as number, at) && Math.min(hi, runs[n + 2] as number) - Math.max(lo, runs[n + 1] as number) > 0) return true
  }
  return false
}

/** How many of these runs, which lie the other way, the stretch from `lo` to `hi` of the line `at` crosses, inside both. */
function countCrossings(runs: Runs, at: number, lo: number, hi: number): number {
  let count = 0
  for (let n = 0; n < runs.length; n += 3) {
    const across = runs[n] as number
    if (across > lo && across < hi && at > (runs[n + 1] as number) && at < (runs[n + 2] as number)) count++
  }
  return count
}

/**
 * The runs of the lines drawn so far, indexed two ways: by the line they lie on, to find runs alongside, and by the
 * stretch they cover, to find runs across. A query reads only the buckets it touches.
 */
export class Drawn {
  private readonly rows = new Map<number, number[]>()
  private readonly columns = new Map<number, number[]>()
  /** Vertical runs by the rows of buckets they span, and horizontal runs by the columns. */
  private readonly verticalSpan = new Map<number, number[]>()
  private readonly horizontalSpan = new Map<number, number[]>()

  add(runs: readonly Run[]): void {
    for (const [u, v] of runs) {
      const flat = u.y === v.y
      if (flat === (u.x === v.x)) continue
      const at = flat ? u.y : u.x
      const lo = flat ? Math.min(u.x, v.x) : Math.min(u.y, v.y)
      const hi = flat ? Math.max(u.x, v.x) : Math.max(u.y, v.y)
      file(flat ? this.rows : this.columns, Math.floor(at / LINE_BUCKET), at, lo, hi)
      const span = flat ? this.horizontalSpan : this.verticalSpan
      for (let k = Math.floor(lo / SPAN_BUCKET); k <= Math.floor(hi / SPAN_BUCKET); k++) file(span, k, at, lo, hi)
    }
  }

  /** How much of the run lies along a run already drawn, within a few pixels. */
  shared(p: Point, q: Point): number {
    let total = 0
    const flat = p.y === q.y
    const at = flat ? p.y : p.x
    const lo = flat ? Math.min(p.x, q.x) : Math.min(p.y, q.y)
    const hi = flat ? Math.max(p.x, q.x) : Math.max(p.y, q.y)
    const index = flat ? this.rows : this.columns
    const key = Math.floor(at / LINE_BUCKET)
    for (let k = key - 1; k <= key + 1; k++) total = addShared(total, index.get(k) ?? NO_RUNS, at, lo, hi)
    return total
  }

  /** True when the run lies alongside a run already drawn, closer than `TRACK`, for any length. Runs that only touch end to end are not alongside. */
  tight(p: Point, q: Point): boolean {
    const flat = p.y === q.y
    if (!flat && p.x !== q.x) return false
    const at = flat ? p.y : p.x
    const lo = flat ? Math.min(p.x, q.x) : Math.min(p.y, q.y)
    const hi = flat ? Math.max(p.x, q.x) : Math.max(p.y, q.y)
    const index = flat ? this.rows : this.columns
    const key = Math.floor(at / LINE_BUCKET)
    for (let k = key - NEAR_BUCKETS; k <= key + NEAR_BUCKETS; k++) if (anyTight(index.get(k) ?? NO_RUNS, at, lo, hi)) return true
    return false
  }

  /** How many runs already drawn the run crosses at a right angle. */
  crossings(p: Point, q: Point): number {
    const flat = p.y === q.y
    const at = flat ? p.y : p.x
    const lo = flat ? Math.min(p.x, q.x) : Math.min(p.y, q.y)
    const hi = flat ? Math.max(p.x, q.x) : Math.max(p.y, q.y)
    return countCrossings(this.across(flat, at), at, lo, hi)
  }

  /** The runs across a line, and others of the same bucket. */
  across(flat: boolean, at: number): Runs {
    return (flat ? this.verticalSpan : this.horizontalSpan).get(Math.floor(at / SPAN_BUCKET)) ?? NO_RUNS
  }

  /** The runs alongside a line, closer than `TRACK` to it, in the order `shared` reads them. */
  near(flat: boolean, at: number): Runs {
    const index = flat ? this.rows : this.columns
    const key = Math.floor(at / LINE_BUCKET)
    const found: number[] = []
    for (let k = key - NEAR_BUCKETS; k <= key + NEAR_BUCKETS; k++) {
      const runs = index.get(k) ?? NO_RUNS
      for (let n = 0; n < runs.length; n += 3) if (isNear(runs[n] as number, at)) found.push(runs[n] as number, runs[n + 1] as number, runs[n + 2] as number)
    }
    return found
  }

  cost(p: Point, q: Point): number {
    return this.shared(p, q) * SHARE_COST + this.crossings(p, q) * CROSS_COST
  }
}

/**
 * The runs of a `Drawn` as one search sees them: every step lies on a lane of its grid, so the runs near a lane and the
 * runs across it are picked out the first time a step on it is looked at, and kept for the next ones. The answers are
 * the same as those of the `Drawn`. Nothing may be added to it during the search.
 */
export class LaneRuns {
  private readonly drawn: Drawn
  private readonly xs: readonly number[]
  private readonly ys: readonly number[]
  private readonly nearRows: (Runs | undefined)[] = []
  private readonly nearColumns: (Runs | undefined)[] = []
  private readonly acrossRows: (Runs | undefined)[] = []
  private readonly acrossColumns: (Runs | undefined)[] = []

  constructor(drawn: Drawn, xs: readonly number[], ys: readonly number[]) {
    this.drawn = drawn
    this.xs = xs
    this.ys = ys
  }

  private near(flat: boolean, lane: number, at: number): Runs {
    return ((flat ? this.nearRows : this.nearColumns)[lane] ??= this.drawn.near(flat, at))
  }

  private across(flat: boolean, lane: number, at: number): Runs {
    const known = flat ? this.acrossRows : this.acrossColumns
    let found = known[lane]
    if (found) return found
    const kept: number[] = []
    const runs = this.drawn.across(flat, at)
    for (let n = 0; n < runs.length; n += 3) {
      const lo = runs[n + 1] as number
      const hi = runs[n + 2] as number
      if (at > lo && at < hi) kept.push(runs[n] as number, lo, hi)
    }
    found = kept
    known[lane] = found
    return found
  }

  /** `Drawn.tight` of the stretch from `lo` to `hi` of a lane: of a row when `flat`, and of a column otherwise. */
  tight(flat: boolean, lane: number, lo: number, hi: number): boolean {
    const at = (flat ? this.ys : this.xs)[lane] as number
    return anyTight(this.near(flat, lane, at), at, lo, hi)
  }

  /** `Drawn.cost` of the same stretch. */
  cost(flat: boolean, lane: number, lo: number, hi: number): number {
    const at = (flat ? this.ys : this.xs)[lane] as number
    const shared = addShared(0, this.near(flat, lane, at), at, lo, hi)
    return shared * SHARE_COST + countCrossings(this.across(flat, lane, at), at, lo, hi) * CROSS_COST
  }
}

/**
 * What one search knows about each spot of its grid, in one set of arrays that the searches of a build take turns with.
 * A spot is cleared the first time a search looks at it, so a search pays for the spots it looks at and not for the
 * whole grid.
 */
class SearchRoom {
  private turn = 0
  private turns = new Int32Array(0)
  /** 0 means not looked at yet, 1 free and 2 blocked. */
  spots = new Uint8Array(0)
  /** The same for the step that leaves a spot in each direction, and what it costs. */
  steps = new Uint8Array(0)
  stepCost = new Float64Array(0)
  best = new Float64Array(0)
  from = new Int32Array(0)

  start(spots: number): void {
    this.turn++
    if (this.turns.length >= spots) return
    this.turns = new Int32Array(spots)
    this.spots = new Uint8Array(spots)
    this.steps = new Uint8Array(spots * 4)
    this.stepCost = new Float64Array(spots * 4)
    this.best = new Float64Array(spots * 4)
    this.from = new Int32Array(spots * 4)
  }

  /** Must come before a spot is read or written. */
  look(spot: number): void {
    if (this.turns[spot] === this.turn) return
    this.turns[spot] = this.turn
    this.spots[spot] = 0
    for (let k = spot * 4; k < spot * 4 + 4; k++) {
      this.steps[k] = 0
      this.best[k] = Infinity
      this.from[k] = -1
    }
  }
}

/** A small binary heap of states, the one with the lowest estimate first. */
class Heap {
  private readonly estimates: number[] = []
  private readonly states: number[] = []

  get size(): number {
    return this.states.length
  }

  get estimate(): number {
    return this.estimates[0] as number
  }

  push(estimate: number, state: number): void {
    const { estimates, states } = this
    let n = states.length
    estimates.push(estimate)
    states.push(state)
    while (n > 0) {
      const parent = (n - 1) >> 1
      if ((estimates[parent] as number) <= estimate) break
      estimates[n] = estimates[parent] as number
      states[n] = states[parent] as number
      n = parent
    }
    estimates[n] = estimate
    states[n] = state
  }

  /** Takes the first state off. The heap must not be empty. */
  pop(): number {
    const { estimates, states } = this
    const top = states[0] as number
    const estimate = estimates.pop() as number
    const state = states.pop() as number
    const size = states.length
    if (size === 0) return top
    let n = 0
    for (;;) {
      const l = n * 2 + 1
      const r = l + 1
      let m = n
      let least = estimate
      if (l < size && (estimates[l] as number) < least) {
        m = l
        least = estimates[l] as number
      }
      if (r < size && (estimates[r] as number) < least) {
        m = r
        least = estimates[r] as number
      }
      if (m === n) break
      estimates[n] = least
      states[n] = states[m] as number
      n = m
    }
    estimates[n] = estimate
    states[n] = state
    return top
  }
}

/**
 * Everything about the cards that routing needs, worked out once per build and shared by every connection:
 * the keep-out boxes in a bucket grid, the group areas, and the candidate lines for the path search.
 */
export class Obstacles {
  readonly cards: readonly Rect[]
  readonly groups: readonly Rect[]
  /** The name of each group, which no line may cross, and the band that holds it, which no line may run along. */
  private readonly titles: Rect[]
  private readonly bands: Rect[]
  private readonly boxes: Rect[]
  private readonly buckets = new Map<number, number[]>()
  private readonly rawX: number[]
  private readonly rawY: number[]
  /** The lanes of the cards, sorted and thinned the first time a search asks, and kept for every search after it. */
  private sortedX: number[] | undefined
  private sortedY: number[] | undefined
  /** The arrays of a search that has ended, for the next one. */
  private room: SearchRoom | undefined

  constructor(cards: readonly Rect[], groups: readonly (Rect & { label?: string })[] = []) {
    this.cards = cards
    this.groups = groups
    this.titles = groups.map((g) => inflate(groupTitle({ ...g, label: g.label ?? '' }), 3))
    this.bands = groups.map(groupBand)
    this.boxes = cards.map((c) => inflate(c, MARGIN - 2))
    this.boxes.forEach((box, i) => {
      for (let bx = Math.floor(box.x / BUCKET); bx <= Math.floor((box.x + box.width) / BUCKET); bx++) {
        for (let by = Math.floor(box.y / BUCKET); by <= Math.floor((box.y + box.height) / BUCKET); by++) {
          const key = bucketKey(bx, by)
          const list = this.buckets.get(key)
          if (list) list.push(i)
          else this.buckets.set(key, [i])
        }
      }
    })
    // Lanes just outside every group area too, so a line can go round a group name rather than through it.
    // Lanes in a row outside the whole drawing as well, where lines that go the long way round have all the room they need.
    const outer = (lo: number[], hi: number[]): number[] => {
      const values: number[] = []
      if (lo.length === 0) return values
      const first = Math.min(...lo)
      const last = Math.max(...hi)
      for (let k = 0; k < EDGE_TRACKS; k++)
        values.push(Math.floor((first - MARGIN) / TRACK) * TRACK - k * TRACK, Math.ceil((last + MARGIN) / TRACK) * TRACK + k * TRACK)
      return values
    }
    const around = (lo: number, hi: number): number[] => {
      const values: number[] = []
      for (let k = 0; k < GROUP_TRACKS; k++)
        values.push(Math.floor((lo - MARGIN) / TRACK) * TRACK - k * TRACK, Math.ceil((hi + MARGIN) / TRACK) * TRACK + k * TRACK)
      return values
    }
    this.rawX = [
      ...laneValues(cards.map((c) => ({ lo: c.x, hi: c.x + c.width }))),
      ...groups.flatMap((g) => around(g.x, g.x + g.width)),
      ...outer(
        cards.map((c) => c.x),
        cards.map((c) => c.x + c.width),
      ),
    ]
    this.rawY = [
      ...laneValues(cards.map((c) => ({ lo: c.y, hi: c.y + c.height }))),
      ...groups.flatMap((g) => around(g.y, g.y + g.height)),
      ...outer(
        cards.map((c) => c.y),
        cards.map((c) => c.y + c.height),
      ),
    ]
  }

  /** True when a point lies inside the keep-out zone of any card. */
  blocksPoint(p: Point): boolean {
    const list = this.buckets.get(bucketKey(Math.floor(p.x / BUCKET), Math.floor(p.y / BUCKET)))
    if (list) for (const i of list) if (inside(this.boxes[i] as Rect, p)) return true
    return false
  }

  /** True when a straight run crosses the name of a group, or a level run lies in the band that holds it. */
  blocksBand(p: Point, q: Point): boolean {
    for (let i = 0; i < this.titles.length; i++) {
      if (crosses(p, q, this.titles[i] as Rect)) return true
      const band = this.bands[i] as Rect
      if (p.y === q.y && p.y > band.y && p.y < band.y + band.height && Math.max(p.x, q.x) > band.x && Math.min(p.x, q.x) < band.x + band.width) return true
    }
    return false
  }

  /** True when a straight run crosses the keep-out zone of any card, or the name of a group. */
  blocksRun(p: Point, q: Point): boolean {
    if (this.blocksBand(p, q)) return true
    const x0 = Math.floor(Math.min(p.x, q.x) / BUCKET)
    const x1 = Math.floor(Math.max(p.x, q.x) / BUCKET)
    const y0 = Math.floor(Math.min(p.y, q.y) / BUCKET)
    const y1 = Math.floor(Math.max(p.y, q.y) / BUCKET)
    for (let bx = x0; bx <= x1; bx++) {
      for (let by = y0; by <= y1; by++) {
        const list = this.buckets.get(bucketKey(bx, by))
        if (list) for (const i of list) if (crosses(p, q, this.boxes[i] as Rect)) return true
      }
    }
    return false
  }

  /** True when the run lies alongside a border of a group area, closer than half a lane to it. A run there reads as part of the outline of the group. */
  alongBorder(p: Point, q: Point): boolean {
    const flat = p.y === q.y
    const at = flat ? p.y : p.x
    const lo = flat ? Math.min(p.x, q.x) : Math.min(p.y, q.y)
    const hi = flat ? Math.max(p.x, q.x) : Math.max(p.y, q.y)
    return this.groups.some((g) => {
      const first = flat ? g.y : g.x
      const last = first + (flat ? g.height : g.width)
      const from = flat ? g.x : g.y
      const to = from + (flat ? g.width : g.height)
      return (Math.abs(at - first) < TRACK / 2 || Math.abs(at - last) < TRACK / 2) && Math.min(hi, to) > Math.max(lo, from)
    })
  }

  /**
   * Which way is out, when the run lies in the first lane outside a border of a group area the connection does not belong
   * to, alongside it for more than `BESIDE_RUN`: 1 toward larger x or y, -1 toward smaller, and 0 when it does not.
   */
  besideGroup(p: Point, q: Point, own: readonly Rect[]): -1 | 0 | 1 {
    const flat = p.y === q.y
    if (!flat && p.x !== q.x) return 0
    const at = flat ? p.y : p.x
    const lo = flat ? Math.min(p.x, q.x) : Math.min(p.y, q.y)
    const hi = flat ? Math.max(p.x, q.x) : Math.max(p.y, q.y)
    for (const g of this.groups) {
      if (own.includes(g)) continue
      const first = flat ? g.y : g.x
      const last = first + (flat ? g.height : g.width)
      const from = flat ? g.x : g.y
      const to = from + (flat ? g.width : g.height)
      if (Math.min(hi, to) - Math.max(lo, from) <= BESIDE_RUN) continue
      if (at < first && first - at < TRACK) return -1
      if (at > last && at - last < TRACK) return 1
    }
    return 0
  }

  /** The cost of the part of a run inside group areas other than the ones the connection belongs to. The lane along a border of such an area costs more. */
  groupCost(p: Point, q: Point, own: readonly Rect[]): number {
    let total = 0
    const flat = p.y === q.y
    const at = flat ? p.y : p.x
    for (const g of this.groups) {
      if (own.includes(g)) continue
      const inside = lengthInside(p, q, g)
      if (inside === 0) continue
      const lo = flat ? g.y : g.x
      const hi = lo + (flat ? g.height : g.width)
      total += inside * (at - lo < TRACK || hi - at < TRACK ? GROUP_COST + GROUP_EDGE_COST : GROUP_COST)
    }
    return total
  }

  /** The arrays for one search. A search that starts before another has ended gets its own. */
  takeRoom(spots: number): SearchRoom {
    const room = this.room ?? new SearchRoom()
    this.room = undefined
    room.start(spots)
    return room
  }

  giveRoom(room: SearchRoom): void {
    this.room = room
  }

  lanes(extraX: number[], extraY: number[]): [number[], number[]] {
    this.sortedX ??= uniqueSorted(this.rawX)
    this.sortedY ??= uniqueSorted(this.rawY)
    return [mergeLanes(extraX, this.sortedX), mergeLanes(extraY, this.sortedY)]
  }
}

/**
 * Finds a path of straight runs that stays out of every card, with A* over the lanes just off the cards and down the
 * gaps. It charges for each turn, for running along or across a line already drawn, and for passing through a group
 * area the connection does not belong to.
 */
function* findPathSteps(
  start: Point,
  end: Point,
  startDir: number,
  endDir: number,
  obstacles: Obstacles,
  drawn: Drawn,
  ownGroups: readonly Rect[],
  /** Refuse every step that would lie closer than `TRACK` to a line already drawn. */
  strict: boolean,
): Generator<void, { points: Point[]; cost: number } | undefined, void> {
  const [xs, ys] = obstacles.lanes([start.x, end.x], [start.y, end.y])
  const width = xs.length
  const height = ys.length
  const DIRS = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ] as const

  const si = xs.indexOf(start.x)
  const sj = ys.indexOf(start.y)
  const ei = xs.indexOf(end.x)
  const ej = ys.indexOf(end.y)
  if (si < 0 || sj < 0 || ei < 0 || ej < 0) return undefined
  const ex = xs[ei] as number
  const ey = ys[ej] as number
  const guess = (i: number, j: number) => GREED * (Math.abs((xs[i] as number) - ex) + Math.abs((ys[j] as number) - ey))

  const room = obstacles.takeRoom(width * height)
  const { spots, steps, stepCost, best, from } = room
  const runs = new LaneRuns(drawn, xs, ys)
  // The one point and the one step that are looked at, so a look makes no objects.
  const spot = { x: 0, y: 0 }
  const here = { x: 0, y: 0 }
  const there = { x: 0, y: 0 }
  const spotFree = (i: number, j: number): boolean => {
    const at = j * width + i
    room.look(at)
    let state = spots[at] as number
    if (state === 0) {
      spot.x = xs[i] as number
      spot.y = ys[j] as number
      state = obstacles.blocksPoint(spot) ? 2 : 1
      spots[at] = state
    }
    return state === 1
  }
  /** What the step from one spot to the next costs, or -1 when it is shut. */
  const lookAtStep = (i: number, j: number, ni: number, nj: number): number => {
    if (!spotFree(ni, nj)) return -1
    const hx = xs[i] as number
    const hy = ys[j] as number
    const nx = xs[ni] as number
    const ny = ys[nj] as number
    const flat = j === nj
    const lane = flat ? j : i
    const lo = flat ? Math.min(hx, nx) : Math.min(hy, ny)
    const hi = flat ? Math.max(hx, nx) : Math.max(hy, ny)
    if (strict && runs.tight(flat, lane, lo, hi)) return -1
    here.x = hx
    here.y = hy
    there.x = nx
    there.y = ny
    if (obstacles.blocksRun(here, there)) return -1
    return hi - lo + runs.cost(flat, lane, lo, hi) + obstacles.groupCost(here, there, ownGroups)
  }

  const heap = new Heap()
  // Leaving in any direction but straight out of the card is a turn, and so is arriving any way but straight in.
  for (let d = 0; d < 4; d++) {
    const state = (sj * width + si) * 4 + d
    const cost = d === startDir ? 0 : TURN_COST
    room.look(sj * width + si)
    best[state] = cost
    heap.push(cost + guess(si, sj), state)
  }
  // A search whose first or last step is shut on every side finds nothing, and would look at every spot before it gave up.
  const stepOpen = (i: number, j: number, ni: number, nj: number): boolean => ni >= 0 && nj >= 0 && ni < width && nj < height && !(lookAtStep(i, j, ni, nj) < 0)
  if (strict && (si !== ei || sj !== ej)) {
    const out = DIRS.some(([dx, dy]) => stepOpen(si, sj, si + dx, sj + dy))
    if (!out || !DIRS.some(([dx, dy]) => stepOpen(ei - dx, ej - dy, ei, ej))) {
      obstacles.giveRoom(room)
      return undefined
    }
  }
  let goal = -1
  let goalCost = Infinity
  let guard = 0
  routeStats.searches++
  const limit = strict ? STRICT_LIMIT : SEARCH_LIMIT
  for (; heap.size > 0 && guard < limit; guard++) {
    if (guard > 0 && guard % SEARCH_SLICE === 0) yield
    routeStats.expansions++
    const estimate = heap.estimate
    const state = heap.pop()
    if (estimate >= goalCost) break
    const d = state % 4
    const cell = (state - d) / 4
    const i = cell % width
    const j = (cell - i) / width
    const cost = best[state] as number
    if (estimate > cost + guess(i, j) + 1e-6) continue
    if (i === ei && j === ej) {
      const total = cost + (d === endDir ? 0 : TURN_COST)
      if (total < goalCost) {
        goalCost = total
        goal = state
      }
      continue
    }
    for (let nd = 0; nd < 4; nd++) {
      const dir = DIRS[nd] as readonly [number, number]
      const ni = i + dir[0]
      const nj = j + dir[1]
      if (ni < 0 || nj < 0 || ni >= width || nj >= height) continue
      if (nd !== d && nd === (d + 2) % 4) continue
      const move = cell * 4 + nd
      if (steps[move] === 0) {
        const price = lookAtStep(i, j, ni, nj)
        steps[move] = price < 0 ? 2 : 1
        stepCost[move] = price
      }
      if (steps[move] === 2) continue
      const next = cost + (stepCost[move] as number) + (nd === d ? 0 : TURN_COST)
      const key = (nj * width + ni) * 4 + nd
      if (next < (best[key] as number)) {
        best[key] = next
        from[key] = state
        heap.push(next + guess(ni, nj), key)
      }
    }
  }
  const cells: Point[] = []
  for (let s = goal; s >= 0; s = from[s] as number) {
    const cell = (s - (s % 4)) / 4
    const i = cell % width
    cells.push({ x: xs[i] as number, y: ys[(cell - i) / width] as number })
  }
  obstacles.giveRoom(room)
  if (goal < 0) return undefined
  cells.reverse()
  return { points: corners(cells), cost: goalCost }
}

/** Drops repeated points and points in the middle of a straight run, so only the ends and the corners are left. */
function corners(points: readonly Point[]): Point[] {
  const out: Point[] = []
  for (const p of points) {
    const a = out[out.length - 2]
    const b = out[out.length - 1]
    if (b && b.x === p.x && b.y === p.y) continue
    if (a && b && ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))) out[out.length - 1] = p
    else out.push(p)
  }
  return out
}

/**
 * Makes every run horizontal or vertical. A run that slopes, where two points that should line up miss by a pixel or
 * two, gets a short jog instead. The two ends of the line never move.
 */
function squareUp(points: readonly Point[]): Point[] {
  const out: Point[] = []
  for (const q of points) {
    const p = out[out.length - 1]
    if (p && p.x !== q.x && p.y !== q.y) {
      const before = out[out.length - 2]
      // After a level run, go across next; after an upright one, go along.
      const level = before ? before.y === p.y : true
      out.push(level ? { x: p.x, y: q.y } : { x: q.x, y: p.y })
    }
    out.push(q)
  }
  return out
}

/** Turns corners into small curves and samples the result. */
export function rounded(points: readonly Point[]): Route {
  const list = corners(squareUp(points))
  const runs: [Point, Point][] = []
  for (let k = 1; k < list.length; k++) runs.push([list[k - 1] as Point, list[k] as Point])
  const first = list[0] as Point
  let d = `M ${first.x} ${first.y}`
  const sampled: Point[] = [first]
  const sample = (p: Point, q: Point) => {
    const length = Math.hypot(q.x - p.x, q.y - p.y)
    const n = Math.max(1, Math.round(length / 8))
    for (let i = 1; i <= n; i++) sampled.push(lerp(p, q, i / n))
  }
  let at = first
  for (let k = 1; k < list.length; k++) {
    const p = list[k] as Point
    const next = list[k + 1]
    if (!next) {
      d += ` L ${p.x} ${p.y}`
      sample(at, p)
      break
    }
    const inLen = Math.hypot(p.x - at.x, p.y - at.y)
    const outLen = Math.hypot(next.x - p.x, next.y - p.y)
    const r = Math.min(RADIUS, inLen / 2, outLen / 2)
    const before = lerp(p, at, r / inLen)
    const after = lerp(p, next, r / outLen)
    d += ` L ${before.x} ${before.y} Q ${p.x} ${p.y} ${after.x} ${after.y}`
    sample(at, before)
    sample(before, p)
    sample(p, after)
    at = after
  }
  return { d, points: sampled, runs }
}

const horizontal = (s: Side) => s === 'left' || s === 'right'

/** Where the straight run out of a card ends: at least `STUB` out, on a track, so the first turn lies on one. */
function stubEnd(at: Point, side: Side): Point {
  if (side === 'right') return { x: Math.ceil((at.x + STUB) / TRACK) * TRACK, y: at.y }
  if (side === 'left') return { x: Math.floor((at.x - STUB) / TRACK) * TRACK, y: at.y }
  if (side === 'bottom') return { x: at.x, y: Math.ceil((at.y + STUB) / TRACK) * TRACK }
  return { x: at.x, y: Math.floor((at.y - STUB) / TRACK) * TRACK }
}

/**
 * The corners of a line with at most two bends, worked out without a search. Facing sides get a run out, a run across
 * on a track of the gap between them, and a run in. `offset` moves that middle run to another track.
 */
function elbow(plan: Plan, offset = 0): Point[] {
  const { a, b } = plan
  const na = NORMAL[plan.out]
  const nb = NORMAL[plan.in]
  if (horizontal(plan.out) && horizontal(plan.in)) {
    if (plan.out !== plan.in && a.y === b.y) return [a, b]
    // Facing sides meet in the middle of the gap. Sides that face the same way go round past the further one.
    const x =
      plan.out !== plan.in
        ? onTrack((a.x + b.x) / 2) + offset
        : na.x > 0
          ? Math.ceil((Math.max(a.x, b.x) + STUB) / TRACK) * TRACK + offset
          : Math.floor((Math.min(a.x, b.x) - STUB) / TRACK) * TRACK + offset
    return [a, { x, y: a.y }, { x, y: b.y }, b]
  }
  if (!horizontal(plan.out) && !horizontal(plan.in)) {
    if (plan.out !== plan.in && a.x === b.x) return [a, b]
    const y =
      plan.out !== plan.in
        ? onTrack((a.y + b.y) / 2) + offset
        : na.y > 0
          ? Math.ceil((Math.max(a.y, b.y) + STUB) / TRACK) * TRACK + offset
          : Math.floor((Math.min(a.y, b.y) - STUB) / TRACK) * TRACK + offset
    return [a, { x: a.x, y }, { x: b.x, y }, b]
  }
  // One side across, one up or down: a single bend where the two runs meet, when it lies ahead of both sides.
  const corner = horizontal(plan.out) ? { x: b.x, y: a.y } : { x: a.x, y: b.y }
  const ahead = (from: Point, n: Point) => (corner.x - from.x) * n.x + (corner.y - from.y) * n.y > STUB
  if (ahead(a, na) && ahead(b, nb)) return [a, corner, b]
  const sa = stubEnd(a, plan.out)
  const sb = stubEnd(b, plan.in)
  return horizontal(plan.out) ? [a, sa, { x: sa.x, y: sb.y }, sb, b] : [a, sa, { x: sb.x, y: sa.y }, sb, b]
}

/** Track offsets tried for the middle run of an elbow, nearest the middle first. */
const OFFSETS = [0, ...Array.from({ length: 8 }, (_, k) => [-(k + 1) * TRACK, (k + 1) * TRACK]).flat()]

/** The runs of an elbow that must be clear of cards: everything but the stubs at the two cards. */
function elbowClear(points: readonly Point[], plan: Plan, obstacles: Obstacles): boolean {
  const na = NORMAL[plan.out]
  const nb = NORMAL[plan.in]
  const list = [...points]
  const first = list[0] as Point
  const last = list[list.length - 1] as Point
  list[0] = { x: first.x + na.x * STUB, y: first.y + na.y * STUB }
  list[list.length - 1] = { x: last.x + nb.x * STUB, y: last.y + nb.y * STUB }
  for (let k = 1; k < list.length; k++) if (obstacles.blocksRun(list[k - 1] as Point, list[k] as Point)) return false
  return true
}

function runsOf(points: readonly Point[]): Run[] {
  const out: Run[] = []
  for (let k = 1; k < points.length; k++) out.push([points[k - 1] as Point, points[k] as Point])
  return out
}

/** Direction index of a step, as the path search counts them: right, down, left, up. */
function direction(n: Point): number {
  if (n.x > 0) return 0
  if (n.y > 0) return 1
  if (n.x < 0) return 2
  return 3
}

/**
 * The line for one connection, always made of straight runs with rounded corners. A straight run when the two ends
 * line up, else an elbow on the free track of the gap with the lowest cost, else a path found around the cards.
 * An elbow that runs along other lines, across them, or through a group area of neither end is compared with the
 * path search, and the cheaper one wins; an elbow of one bend that only crosses other lines wins as it is, since a
 * way round them takes two bends more. A run never lies closer than `TRACK` to another line alongside it, and
 * never crosses the name of a group: when the gap is full the line goes another way. Only when no way exists the
 * line is drawn with the closest spacing it can have and marked `crowded`. Pass the `Obstacles` of the cards when
 * drawing many connections in one go, so the cards are indexed once, and the lines drawn so far in `drawn`.
 */
function* routeOneSteps(
  plan: Plan,
  cards: readonly Rect[],
  drawn: Drawn,
  obstacles: Obstacles | undefined,
  ownGroups: readonly Rect[],
): Generator<void, Route, void> {
  const grid = obstacles ?? new Obstacles(cards)
  const n1 = NORMAL[plan.out]
  const n2 = NORMAL[plan.in]
  const start = stubEnd(plan.a, plan.out)
  const end = stubEnd(plan.b, plan.in)

  const attempt = function* (strict: boolean): Generator<void, Point[] | undefined, void> {
    // `bend` marks an elbow of one bend whose only cost is the lines it crosses.
    let best: { points: Point[]; cost: number; extra: number; bend: boolean } | undefined
    for (const offset of OFFSETS) {
      const points = elbow(plan, offset)
      if (!elbowClear(points, plan, grid)) {
        // A straight line has no other track to try.
        if (points.length === 2) break
        continue
      }
      const runs = runsOf(points)
      if (strict && runs.some(([p, q]) => drawn.tight(p, q))) {
        if (points.length === 2) break
        continue
      }
      let extra = Math.abs(offset) * 0.5
      let length = 0
      let bend = points.length === 3
      for (const [p, q] of runs) {
        const group = grid.groupCost(p, q, ownGroups)
        extra += drawn.cost(p, q) + group
        length += Math.abs(q.x - p.x) + Math.abs(q.y - p.y)
        bend &&= group === 0 && drawn.shared(p, q) === 0
      }
      const cost = length + (points.length - 2) * TURN_COST + extra
      if (!best || cost < best.cost) best = { points, cost, extra, bend }
      if (extra === 0 || points.length === 2) break
    }
    // One bend that only crosses other lines is drawn as it is: a way round them would take two bends more.
    if (best && (best.extra < 1 || best.bend)) return best.points
    const found = yield* findPathSteps(start, end, direction(n1), direction({ x: -n2.x, y: -n2.y }), grid, drawn, ownGroups, strict)
    if (found && (!best || found.cost + STUB * 2 < best.cost)) {
      const path = [plan.a, start, ...found.points.slice(1, -1), end, plan.b]
      // The stubs at the two cards are part of the line, and must keep clear too.
      if (!strict || !(drawn.tight(plan.a, start) || drawn.tight(end, plan.b))) return path
    }
    return best?.points
  }

  const clean = yield* attempt(true)
  if (clean) return rounded(clean)
  // The gap is full and no way round it is free: keep the other lines' cost low, but never leave the cards.
  const crowded = yield* attempt(false)
  if (crowded) return { ...rounded(crowded), crowded: true }
  // Nothing gets through, such as between cards that touch. A plain elbow keeps the look of every other line.
  return { ...rounded(elbow(plan)), crowded: true }
}

/**
 * `routeOne` in steps: it gives the way back to the caller every `SEARCH_SLICE` expansions of a path search, and returns the
 * line when it is done. One that works in slices of a frame stops between steps; `routeConnection` runs them all.
 */
export function* routeConnectionSteps(
  plan: Plan,
  cards: readonly Rect[],
  drawn: Drawn = new Drawn(),
  obstacles?: Obstacles,
  ownGroups: readonly Rect[] = [],
): Generator<void, Route, void> {
  const route = yield* routeOneSteps(plan, cards, drawn, obstacles, ownGroups)
  return plan.crowded && !route.crowded ? { ...route, crowded: true } : route
}

export function routeConnection(plan: Plan, cards: readonly Rect[], drawn: Drawn = new Drawn(), obstacles?: Obstacles, ownGroups: readonly Rect[] = []): Route {
  const steps = routeConnectionSteps(plan, cards, drawn, obstacles, ownGroups)
  for (let step = steps.next(); ; step = steps.next()) if (step.done) return step.value
}

/** A line as the pass that moves runs off group borders sees it: its corners, the group areas its ends belong to, and whether it must stay. */
export interface Spread {
  points: Point[]
  own: readonly Rect[]
  fixed: boolean
}

const flatRun = (p: Point, q: Point) => p.y === q.y
/** True when two runs lie alongside each other, closer than `TRACK`, for any length. */
function alongside(p: Point, q: Point, u: Point, v: Point): boolean {
  const flat = flatRun(p, q)
  if (flat !== flatRun(u, v) || (p.x === q.x && p.y === q.y) || (u.x === v.x && u.y === v.y)) return false
  if (Math.abs((flat ? p.y : p.x) - (flat ? u.y : u.x)) > TRACK - 0.5) return false
  const lo = Math.max(flat ? Math.min(p.x, q.x) : Math.min(p.y, q.y), flat ? Math.min(u.x, v.x) : Math.min(u.y, v.y))
  const hi = Math.min(flat ? Math.max(p.x, q.x) : Math.max(p.y, q.y), flat ? Math.max(u.x, v.x) : Math.max(u.y, v.y))
  return hi - lo > 0
}
/** True when two runs cross at a right angle, inside both. */
function crossing(p: Point, q: Point, u: Point, v: Point): boolean {
  if (flatRun(p, q) === flatRun(u, v)) return false
  const [a, b, c, d] = flatRun(p, q) ? [p, q, u, v] : [u, v, p, q]
  return c.x > Math.min(a.x, b.x) && c.x < Math.max(a.x, b.x) && a.y > Math.min(c.y, d.y) && a.y < Math.max(c.y, d.y)
}

/**
 * Moves each run that lies in the first lane outside a border of a group its line does not belong to one lane out, so
 * the line does not read as a second outline of the group. A run moves only when the lane it goes to is free, or the
 * runs in it can move out the same way; when nothing new is crossed; and when the runs it joins keep their direction.
 * It does no path search. Returns the indexes of the lines it changed.
 */
export function spreadOffBorders(lines: readonly Spread[], obstacles: Obstacles): Set<number> {
  const changed = new Set<number>()
  let undo: (() => void)[] = []
  const others = function* (i: number, k: number): Generator<[number, number, Point, Point]> {
    for (let j = 0; j < lines.length; j++) {
      const pts = (lines[j] as Spread).points
      for (let m = 0; m + 1 < pts.length; m++) {
        if (j === i && Math.abs(m - k) <= 1) continue
        yield [j, m, pts[m] as Point, pts[m + 1] as Point]
      }
    }
  }
  const shift = (i: number, k: number, dir: -1 | 1, depth: number): boolean => {
    const line = lines[i] as Spread
    const pts = line.points
    if (line.fixed || k < 1 || k > pts.length - 3) return false
    const a = pts[k] as Point
    const b = pts[k + 1] as Point
    const before = pts[k - 1] as Point
    const after = pts[k + 2] as Point
    const flat = flatRun(a, b)
    const move = (p: Point): Point => (flat ? { x: p.x, y: p.y + dir * TRACK } : { x: p.x + dir * TRACK, y: p.y })
    const a2 = move(a)
    const b2 = move(b)
    // The runs it joins keep their direction and a least length. `grows` is the piece a run gains, if it gets longer.
    const joins = (from: Point, was: Point, now: Point, end: boolean): { ok: boolean; grows: boolean } => {
      const old = flat ? was.y - from.y : was.x - from.x
      const next = flat ? now.y - from.y : now.x - from.x
      return { ok: Math.sign(old) === Math.sign(next) && Math.abs(next) >= (end ? STUB : TRACK), grows: Math.abs(next) > Math.abs(old) }
    }
    const ja = joins(before, a, a2, k - 1 === 0)
    const jb = joins(after, b, b2, k + 2 === pts.length - 1)
    if (!ja.ok || !jb.ok) return false
    const gained: [Point, Point][] = [[a2, b2]]
    const lost: [Point, Point][] = [[a, b]]
    ;(ja.grows ? gained : lost).push([a, a2])
    ;(jb.grows ? gained : lost).push([b, b2])
    if (gained.some(([p, q]) => obstacles.blocksRun(p, q))) return false
    if (obstacles.alongBorder(a2, b2) || obstacles.besideGroup(a2, b2, line.own) !== 0) return false
    const group = (runs: [Point, Point][]) => runs.reduce((sum, [p, q]) => sum + obstacles.groupCost(p, q, line.own), 0)
    if (group(gained) > group(lost)) return false
    // The runs in the lane it moves to move out first.
    for (const [j, m, u, v] of [...others(i, k)]) {
      const live = (lines[j] as Spread).points
      const [lu, lv] = [live[m] as Point, live[m + 1] as Point]
      if (lu !== u || lv !== v) continue
      if (!alongside(a2, b2, lu, lv)) continue
      if (depth >= SPREAD_DEPTH || !shift(j, m, dir, depth + 1)) return false
    }
    for (const [, , u, v] of others(i, k)) {
      if (gained.some(([p, q]) => alongside(p, q, u, v))) return false
    }
    let was = 0
    let now = 0
    for (const [, , u, v] of others(i, k)) {
      for (const [p, q] of lost) if (crossing(p, q, u, v)) was++
      for (const [p, q] of gained) if (crossing(p, q, u, v)) now++
    }
    if (now > was) return false
    pts[k] = a2
    pts[k + 1] = b2
    undo.push(() => {
      pts[k] = a
      pts[k + 1] = b
    })
    changed.add(i)
    return true
  }
  lines.forEach((line, i) => {
    if (line.fixed) return
    for (let k = 1; k <= line.points.length - 3; k++) {
      const dir = obstacles.besideGroup(line.points[k] as Point, line.points[k + 1] as Point, line.own)
      if (dir === 0) continue
      undo = []
      const before = new Set(changed)
      if (!shift(i, k, dir, 0)) {
        for (const back of undo.reverse()) back()
        changed.clear()
        for (const c of before) changed.add(c)
      }
    }
  })
  return changed
}
