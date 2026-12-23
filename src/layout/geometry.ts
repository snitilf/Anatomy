export interface Point {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

export interface Rect extends Point, Size {}

export function center(r: Rect): Point {
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}

export function inflate(r: Rect, by: number): Rect {
  return { x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 }
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

/** The box around some rectangles. */
export function union(rects: readonly Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const r of rects) {
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.width)
    maxY = Math.max(maxY, r.y + r.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** Strictly inside: a point on the edge does not count. */
export function contains(r: Rect, p: Point): boolean {
  return p.x > r.x && p.x < r.x + r.width && p.y > r.y && p.y < r.y + r.height
}

export function lengthOf(points: readonly Point[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point
    const b = points[i] as Point
    total += Math.hypot(b.x - a.x, b.y - a.y)
  }
  return total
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
