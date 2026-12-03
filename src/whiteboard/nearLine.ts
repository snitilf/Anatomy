import type { Point } from '../layout/geometry'

/**
 * Where a point is on a drawn line. The feedback says what an arrow points at with it, so it is apart from `geometry.ts`, which
 * loads with the map. Pure functions over board coordinates.
 */

export interface OnLine {
  /** How far the point is from the line. */
  distance: number
  /** Where along the line it is, from 0 at its start to 1 at its end. */
  t: number
  point: Point
}

function lengthOf(points: readonly Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point
    const b = points[i] as Point
    total += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return total
}

/** The point of a line nearest to `p`, with its distance and its place along the line. */
export function nearestOnLine(points: readonly Point[], p: Point): OnLine | undefined {
  if (points.length === 0) return undefined
  if (points.length === 1) {
    const only = points[0] as Point
    return { distance: Math.hypot(p.x - only.x, p.y - only.y), t: 0, point: only }
  }
  const total = lengthOf(points)
  let best: OnLine | undefined
  let walked = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point
    const b = points[i] as Point
    const dx = b.x - a.x
    const dy = b.y - a.y
    const span = Math.hypot(dx, dy)
    const s = span === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (span * span)))
    const point = { x: a.x + dx * s, y: a.y + dy * s }
    const distance = Math.hypot(p.x - point.x, p.y - point.y)
    if (!best || distance < best.distance) best = { distance, t: total === 0 ? 0 : (walked + span * s) / total, point }
    walked += span
  }
  return best
}

/**
 * Whether any part of a line lies within `reach` of `p`. The same answer as `nearestOnLine(...).distance <= reach`, without measuring the whole line or building a result.
 * A segment far from `p` is skipped by its box. The rest are measured with the same arithmetic as `nearestOnLine`, so a point exactly at the reach gets the same answer.
 */
export function lineWithin(points: readonly Point[], p: Point, reach: number): boolean {
  const first = points[0]
  if (!first) return false
  if (points.length === 1) return Math.hypot(p.x - first.x, p.y - first.y) <= reach
  // The box is grown a little past the reach, so a rounding error can never skip a segment that `nearestOnLine` would accept.
  const slack = reach + 1e-6
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point
    const b = points[i] as Point
    if (p.x < Math.min(a.x, b.x) - slack || p.x > Math.max(a.x, b.x) + slack || p.y < Math.min(a.y, b.y) - slack || p.y > Math.max(a.y, b.y) + slack) continue
    const dx = b.x - a.x
    const dy = b.y - a.y
    const span = Math.hypot(dx, dy)
    const s = span === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (span * span)))
    if (Math.hypot(p.x - (a.x + dx * s), p.y - (a.y + dy * s)) <= reach) return true
  }
  return false
}

/** The point at `t` along a line, by length. */
export function pointAlong(points: readonly Point[], t: number): Point | undefined {
  if (points.length === 0) return undefined
  const total = lengthOf(points)
  let left = Math.max(0, Math.min(1, t)) * total
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point
    const b = points[i] as Point
    const span = Math.hypot(b.x - a.x, b.y - a.y)
    if (left <= span) {
      const s = span === 0 ? 0 : left / span
      return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s }
    }
    left -= span
  }
  return points[points.length - 1]
}
