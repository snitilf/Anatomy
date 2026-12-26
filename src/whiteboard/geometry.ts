import type { Point, Rect } from '../layout/geometry'
import { headOf } from '../layer/arrow'
import type { Mark } from '../layer/model'
import { lineWithin } from './nearLine'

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
  if (mark.kind === 'arrow') return { ...mark, from: { ...mark.from, ...shift(mark.from) }, to: { ...mark.to, ...shift(mark.to) } }
  return mark.kind === 'stroke' ? { ...mark, points: mark.points.map(shift) } : { ...mark, ...shift(mark) }
}

/** The box around a mark as drawn. */
export function markBounds(mark: Mark): Rect {
  if (mark.kind === 'ellipse') return { x: mark.x, y: mark.y, width: mark.width, height: mark.height }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of mark.kind === 'arrow' ? [mark.from, mark.to, ...headOf(mark.from, mark.to)] : mark.points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** A stroke that is no wider and no taller than this, in board pixels, shows as a dot and no more. */
const DOT = 8
/** Ink this near a dot makes it part of what was written, as the dot on an "i". */
export const DOT_NEAR = 24

/** The points that the ink of a mark runs through, a circle as a line of its own. */
function inkOf(mark: Mark): readonly Point[] {
  if (mark.kind !== 'ellipse') return mark.kind === 'arrow' ? [mark.from, mark.to] : mark.points
  const { x, y, width, height } = mark
  return Array.from({ length: 33 }, (_, i) => ({
    x: x + (width * (1 + Math.cos((i * Math.PI) / 16))) / 2,
    y: y + (height * (1 + Math.sin((i * Math.PI) / 16))) / 2,
  }))
}

/** Whether a mark is a dot with no note and no other ink near it, which nobody notices. `size` and `near` are in board pixels. */
export function isLoneDot(mark: Mark, marks: readonly Mark[], size = DOT, near = DOT_NEAR): boolean {
  if (mark.kind !== 'stroke' || mark.note) return false
  const { x, y, width, height } = markBounds(mark)
  if (width > size || height > size) return false
  const middle = { x: x + width / 2, y: y + height / 2 }
  return !marks.some((other) => other.id !== mark.id && lineWithin(inkOf(other), middle, near))
}
