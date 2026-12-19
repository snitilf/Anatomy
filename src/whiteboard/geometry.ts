import type { Point, Rect } from '../layout/geometry'
import type { Mark } from '../layer/model'

/**
 * Where drawings sit on the map. Pure functions over board coordinates.
 */

/** What a drawing can touch: the rectangle of every part, and the drawn line of every connection. */
export interface Scene {
  rects: Readonly<Record<string, Rect>>
  /** The points of each connection's drawn line, by connection ID. */
  lines: ReadonlyMap<string, readonly Point[]>
}

const round = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places

/** A mark moved by `dx` and `dy`. */
export function translateMark(mark: Mark, dx: number, dy: number): Mark {
  if (dx === 0 && dy === 0) return mark
  const shift = (p: Point) => ({ x: round(p.x + dx, 1), y: round(p.y + dy, 1) })
  return mark.kind === 'stroke' ? { ...mark, points: mark.points.map(shift) } : { ...mark, ...shift(mark) }
}

/** The box around a mark as drawn. */
export function markBounds(mark: Mark): Rect {
  if (mark.kind === 'ellipse') return { x: mark.x, y: mark.y, width: mark.width, height: mark.height }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of mark.points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/**
 * The box the circle tool draws from `start` to `end`. With `square`, the shorter side grows to match the longer, toward
 * the pointer.
 */
export function dragBox(start: Point, end: Point, square: boolean): Rect {
  let dx = end.x - start.x
  let dy = end.y - start.y
  if (square) {
    const side = Math.max(Math.abs(dx), Math.abs(dy))
    dx = Math.sign(dx || 1) * side
    dy = Math.sign(dy || 1) * side
  }
  return {
    x: round(Math.min(start.x, start.x + dx), 1),
    y: round(Math.min(start.y, start.y + dy), 1),
    width: round(Math.abs(dx), 1),
    height: round(Math.abs(dy), 1),
  }
}
