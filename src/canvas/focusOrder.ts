import type { Board } from '../board/schema'
import { groupAreas } from '../layout/groupArea'
import type { Rect } from '../layout/geometry'

/** Parts whose tops are this close, in board pixels, are one row. */
export const ROW = 24
/** How much a part to the side counts against one straight ahead, when the arrow keys look for the nearest part. */
const SIDEWAYS = 2

export type Direction = 'left' | 'right' | 'up' | 'down'

export const DIRECTIONS: Readonly<Record<string, Direction>> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }

interface Place {
  id: string
  x: number
  y: number
}

/** The ids in reading order: rows from the top, each row from the left. A row holds the things whose tops are within `ROW` of its first. */
export function readingOrder(items: readonly Place[]): string[] {
  const byTop = [...items].sort((a, b) => a.y - b.y || a.x - b.x)
  const out: string[] = []
  let row: Place[] = []
  const flush = () => {
    out.push(...row.sort((a, b) => a.x - b.x || a.y - b.y).map((item) => item.id))
    row = []
  }
  for (const item of byTop) {
    if (row.length > 0 && item.y - (row[0] as Place).y > ROW) flush()
    row.push(item)
  }
  flush()
  return out
}

/**
 * Where Tab goes on the map: the parts, then the lines. A group's parts are together, in rows, and the groups come in the
 * reading order of their areas, with a part that has no group taking its own place among them. A line comes after the parts,
 * in the order of the first of its two ends.
 */
export function tabOrder(board: Board, rects: Readonly<Record<string, Rect>>): { parts: string[]; lines: string[] } {
  const areas = groupAreas(board, rects)
  const parts = board.components.filter((c) => rects[c.id])
  const units = [
    ...Object.entries(areas).map(([id, area]) => ({ id: `group:${id}`, x: area.x, y: area.y })),
    ...parts.filter((c) => c.group === undefined || !areas[c.group]).map((c) => ({ id: c.id, x: (rects[c.id] as Rect).x, y: (rects[c.id] as Rect).y })),
  ]
  const ordered = readingOrder(units).flatMap((id) => {
    if (!id.startsWith('group:')) return [id]
    const group = id.slice('group:'.length)
    return readingOrder(parts.filter((c) => c.group === group).map((c) => ({ id: c.id, ...(rects[c.id] as Rect) })))
  })
  const place = new Map(ordered.map((id, i) => [id, i] as const))
  const at = (id: string) => place.get(id) ?? Number.POSITIVE_INFINITY
  const lines = board.relationships
    .map((r, i) => ({ id: r.id, first: Math.min(at(r.from), at(r.to)), last: Math.max(at(r.from), at(r.to)), i }))
    .sort((a, b) => a.first - b.first || a.last - b.last || a.i - b.i)
    .map((r) => r.id)
  return { parts: ordered, lines }
}

/** The part nearest to `from` in a direction: in that half plane, near by the straight distance with a sideways offset counting double. */
export function nearestInDirection(rects: Readonly<Record<string, Rect>>, from: string, direction: Direction): string | undefined {
  const here = rects[from]
  if (!here) return undefined
  const middle = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
  const origin = middle(here)
  let best: { id: string; score: number } | undefined
  for (const [id, rect] of Object.entries(rects)) {
    if (id === from) continue
    const at = middle(rect)
    const dx = at.x - origin.x
    const dy = at.y - origin.y
    const ahead = direction === 'right' ? dx : direction === 'left' ? -dx : direction === 'down' ? dy : -dy
    if (ahead <= 0) continue
    const aside = direction === 'left' || direction === 'right' ? dy : dx
    const score = Math.hypot(ahead, SIDEWAYS * aside)
    if (!best || score < best.score) best = { id, score }
  }
  return best?.id
}
