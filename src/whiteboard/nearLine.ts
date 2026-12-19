import type { Point } from '../layout/geometry'

/** Whether a drawing is near a drawn line. The feedback uses it, so it is apart from `geometry.ts`, which loads with the map. */

/** Whether any part of a line lies within `reach` of `p`. A segment far from `p` is skipped by its box, so a long line is cheap to ask about. */
export function lineWithin(points: readonly Point[], p: Point, reach: number): boolean {
  const first = points[0]
  if (!first) return false
  if (points.length === 1) return Math.hypot(p.x - first.x, p.y - first.y) <= reach
  // The box is grown a little past the reach, so a rounding error can never skip a segment that holds a point at the reach.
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
