import { union, type Point, type Rect } from '../layout/geometry'

/**
 * Says whether a line of the pen is clearly an arrow, a box or a circle, and where the clean one goes. It measures, and knows no
 * letters: what is small, what is one side short, and what is between two shapes stays as it was drawn.
 * Every length is in screen pixels, because a hand is as steady on a map that is far away.
 */
export type Clean =
  /** `joined` when the line before was the shaft, and this one the head. */
  { kind: 'arrow'; from: Point; to: Point; joined: boolean } | { kind: 'box' | 'circle'; rect: Rect }

/** Handwriting is smaller than this: a closed line has a longer side of at least `long`, and a shorter one of at least `short`. */
const CLOSED = { long: 72, short: 36 } as const
/** The shortest shaft, and the shortest side of a head. */
const SHAFT = 48
const BARB = 5
/** The space between two points of a line that is measured. */
const STEP = 2
/** Sides that differ by less than this share were meant to be equal. */
const EQUAL = 0.1

const far = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)
const clamp = (n: number) => Math.min(1, Math.max(0, n))

/** How far `p` is from the piece of line from `a` to `b`. */
function fromPiece(p: Point, a: Point, b: Point): number {
  const [dx, dy] = [b.x - a.x, b.y - a.y]
  const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t)
}

/** The line at even steps, with the shake of the hand taken off, so a slow hand and a fast one measure the same. */
function evened(points: readonly Point[]): Point[] {
  const out: Point[] = points.slice(0, 1)
  let last = points[0] as Point
  for (const p of points) {
    for (let left = far(last, p); left >= STEP; left = far(last, p)) {
      last = { x: last.x + ((p.x - last.x) * STEP) / left, y: last.y + ((p.y - last.y) * STEP) / left }
      out.push(last)
    }
  }
  return out.map((p, i) => {
    const around = i === 0 || i === out.length - 1 ? [p] : out.slice(i - 1, i + 2)
    return { x: around.reduce((sum, q) => sum + q.x, 0) / around.length, y: around.reduce((sum, q) => sum + q.y, 0) / around.length }
  })
}

/** Whether a line runs straight from its first point to its last, without going back. */
function straight(line: readonly Point[]): boolean {
  const [a, b] = [line[0] as Point, line.at(-1) as Point]
  const length = far(a, b)
  const off = line.map((p) => fromPiece(p, a, b))
  return line.length * STEP <= length * 1.2 + STEP * 3 && Math.max(...off) <= Math.max(4, length * 0.07)
}

/** A point as the head of an arrow sees it: how far back from the tip, and how far to the side. */
const seenFrom = (tip: Point, tail: Point) => {
  const length = far(tail, tip) || 1
  const [ux, uy] = [(tail.x - tip.x) / length, (tail.y - tip.y) / length]
  return (p: Point) => ({ back: (p.x - tip.x) * ux + (p.y - tip.y) * uy, side: (p.x - tip.x) * uy - (p.y - tip.y) * ux })
}

/** Whether the ends of two sides make a head at the tip: one on each side of the shaft, both swept back, and about as long. */
function isHead(tip: Point, tail: Point, left: Point, right: Point): boolean {
  const see = seenFrom(tip, tail)
  const length = far(tail, tip)
  const [a, b] = [far(tip, left), far(tip, right)]
  const swept = (p: Point) => {
    const { back, side } = see(p)
    const angle = (Math.atan2(Math.abs(side), back) * 180) / Math.PI
    return angle >= 14 && angle <= 76
  }
  return (
    see(left).side * see(right).side < 0 &&
    swept(left) &&
    swept(right) &&
    Math.min(a, b) >= BARB &&
    Math.max(a, b) <= length * 0.62 &&
    Math.max(a, b) <= Math.min(a, b) * 2.4
  )
}

/** An arrow in one line: the shaft to the tip, then the two sides of the head, by way of the tip or straight across. */
function arrowInOne(line: readonly Point[]): { from: Point; to: Point } | undefined {
  const tail = line[0] as Point
  const reach = Math.max(...line.map((p) => far(tail, p)))
  if (reach < SHAFT) return undefined
  // The tip is where the line first turns back, which is the farthest it gets from the tail before it is well behind that place.
  let at = 0
  for (const [i, p] of line.entries()) {
    if (far(tail, p) > far(tail, line[at] as Point)) at = i
    else if (far(tail, line[at] as Point) >= reach * 0.9 && far(p, line[at] as Point) > BARB * 0.75) break
  }
  const tip = line[at] as Point
  const head = line.slice(at)
  if (head.length < 4 || !straight(line.slice(0, at + 1))) return undefined
  const see = seenFrom(tip, tail)
  // The ends of the two sides are what is farthest from the shaft.
  const left = head.reduce((best, p) => (see(p).side > see(best).side ? p : best))
  const right = head.reduce((best, p) => (see(p).side < see(best).side ? p : best))
  if (!isHead(tip, tail, left, right)) return undefined
  // Nothing but a head: every point is on one of its sides, and it is drawn once.
  const [a, b] = [far(tip, left), far(tip, right)]
  const loose = Math.max(6, Math.max(a, b) * 0.33)
  const onHead = head.every((p) => Math.min(fromPiece(p, tip, left), fromPiece(p, tip, right), fromPiece(p, left, right)) <= loose)
  return onHead && head.length * STEP <= (a + b) * 2.3 + 16 ? { from: tail, to: tip } : undefined
}

/** An arrow in two lines: `shaft`, then a head as one line with its corner at an end of the shaft. */
function arrowInTwo(shaft: readonly Point[], head: readonly Point[]): { from: Point; to: Point } | undefined {
  const [a, b] = [shaft[0] as Point, shaft.at(-1) as Point]
  if (far(a, b) < SHAFT || !straight(shaft)) return undefined
  const [left, right] = [head[0] as Point, head.at(-1) as Point]
  let at = 0
  for (const [i, p] of head.entries()) if (fromPiece(p, left, right) > fromPiece(head[at] as Point, left, right)) at = i
  const corner = head[at] as Point
  if (at < 2 || at > head.length - 3 || !straight(head.slice(0, at + 1)) || !straight(head.slice(at))) return undefined
  const [tip, tail] = far(corner, a) < far(corner, b) ? [a, b] : [b, a]
  const near = Math.max(10, Math.min(far(corner, left), far(corner, right)) * 0.6)
  return far(corner, tip) <= near && isHead(corner, tail, left, right) ? { from: tail, to: tip } : undefined
}

/** The part of a line that goes round once: without the start and the end that cross or run past each other. */
function loopOf(line: readonly Point[]): Point[] | undefined {
  // The start and the end that may be left out, each at most an eighth of the line.
  const spare = Math.floor(line.length / 8)
  let best = { gap: Infinity, from: 0, to: 0 }
  for (let from = 0; from < spare; from++)
    for (let to = line.length - spare; to < line.length; to++) {
      // Of two pairs as near, the one that keeps more of the line.
      const gap = far(line[from] as Point, line[to] as Point) + (from + line.length - to) * 0.12
      if (gap < best.gap) best = { gap, from, to }
    }
  const loop = line.slice(best.from, best.to + 1)
  const box = union(loop.map((p) => ({ ...p, width: 0, height: 0 })))
  if (!box || far(loop[0] as Point, loop.at(-1) as Point) > Math.max(10, Math.min(box.width, box.height) * 0.28)) return undefined
  // What was left out is a short run past the start, not a tail such as that of a 6 or a Q.
  const left = [...line.slice(0, best.from), ...line.slice(best.to + 1)]
  return left.every((p) => loop.some((q) => far(p, q) <= Math.max(8, Math.min(box.width, box.height) * 0.14))) ? loop : undefined
}

/** How far the line turns in all, in turns. 1 for a line that goes round once, and 0 for an 8. */
function turnsOf(loop: readonly Point[]): number {
  const middle = { x: loop.reduce((sum, p) => sum + p.x, 0) / loop.length, y: loop.reduce((sum, p) => sum + p.y, 0) / loop.length }
  let turned = 0
  let most = 0
  for (const [i, q] of loop.entries()) {
    const p = loop[(i + loop.length - 1) % loop.length] as Point
    const by = Math.atan2(q.y - middle.y, q.x - middle.x) - Math.atan2(p.y - middle.y, p.x - middle.x)
    turned += Math.atan2(Math.sin(by), Math.cos(by))
    most = Math.max(most, Math.abs(turned))
  }
  // A line that goes back on itself turns farther on its way than in all.
  return most / (2 * Math.PI) > 1.12 ? 0 : Math.abs(turned) / (2 * Math.PI)
}

const median = (list: readonly number[]) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] as number
const mean = (list: readonly number[]) => list.reduce((sum, n) => sum + n, 0) / list.length

/** A box with sides that are nearly equal made equal, around the same middle. */
function evenSides({ x, y, width, height }: Rect): Rect {
  if (Math.abs(width - height) > Math.max(width, height) * EQUAL) return { x, y, width, height }
  const side = (width + height) / 2
  return { x: x + (width - side) / 2, y: y + (height - side) / 2, width: side, height: side }
}

function boxIn(loop: readonly Point[], round: Rect): Rect | undefined {
  const short = Math.min(round.width, round.height)
  const [right, bottom] = [round.x + round.width, round.y + round.height]
  const sides: Point[][] = [[], [], [], []]
  for (const p of loop) {
    const away = [p.x - round.x, right - p.x, p.y - round.y, bottom - p.y]
    sides[away.indexOf(Math.min(...away))]?.push(p)
  }
  // Each side is a run of the line along most of its length.
  const runs = sides.every((side, i) => {
    const along = side.map((p) => (i < 2 ? p.y : p.x))
    return side.length > 3 && Math.max(...along) - Math.min(...along) >= (i < 2 ? round.height : round.width) * 0.72
  })
  if (!runs) return undefined
  const [l, r, t, b] = sides.map((side, i) => median(side.map((p) => (i < 2 ? p.x : p.y)))) as [number, number, number, number]
  const rect = { x: l, y: t, width: r - l, height: b - t }
  const corners = [
    { x: l, y: t },
    { x: r, y: t },
    { x: r, y: b },
    { x: l, y: b },
  ]
  const off = loop.map((p) => Math.min(...corners.map((c, i) => fromPiece(p, c, corners[(i + 1) % 4] as Point))))
  const cut = corners.map((c) => Math.min(...loop.map((p) => far(p, c))))
  return mean(off) <= short * 0.045 && Math.max(...off) <= short * 0.13 && Math.max(...cut) <= short * 0.15 ? evenSides(rect) : undefined
}

function circleIn(loop: readonly Point[], round: Rect): Rect | undefined {
  const middle = { x: round.x + round.width / 2, y: round.y + round.height / 2 }
  const out = loop.map((p) => Math.hypot(((p.x - middle.x) * 2) / round.width, ((p.y - middle.y) * 2) / round.height))
  const usual = mean(out)
  const off = out.map((n) => Math.abs(n - usual))
  if (Math.sqrt(mean(off.map((n) => n * n))) > 0.078 || Math.max(...off) > 0.2) return undefined
  // The line goes in and out of the clean circle, so the clean one is as large as the drawn one is on the whole.
  const [width, height] = [round.width * usual, round.height * usual]
  return evenSides({ x: middle.x - width / 2, y: middle.y - height / 2, width, height })
}

/** The clean shape that a line was clearly meant to be, or nothing. `before` is the line drawn just before it. */
export function tidy(points: readonly Point[], before?: readonly Point[]): Clean | undefined {
  if (points.length < 3) return undefined
  const line = evened(points)
  if (line.length < 5) return undefined
  const two = before && before.length > 1 ? arrowInTwo(evened(before), line) : undefined
  if (two) return { kind: 'arrow', ...two, joined: true }
  const one = arrowInOne(line)
  if (one) return { kind: 'arrow', ...one, joined: false }
  const loop = loopOf(line)
  const round = loop && union(loop.map((p) => ({ ...p, width: 0, height: 0 })))
  if (!round || Math.max(round.width, round.height) < CLOSED.long || Math.min(round.width, round.height) < CLOSED.short) return undefined
  if (Math.abs(turnsOf(loop) - 1) > 0.05) return undefined
  const box = boxIn(loop, round)
  if (box) return { kind: 'box', rect: box }
  const circle = circleIn(loop, round)
  return circle && { kind: 'circle', rect: circle }
}
