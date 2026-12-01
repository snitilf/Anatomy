import { must } from '../util/must.ts'
export interface OutlineRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** A group area of the outline: its box, and the hue it takes on the map, 1 to 4. */
export interface OutlineGroup extends OutlineRect {
  readonly hue: number
}

/**
 * A small precomputed geometry snapshot of an example board, so the start screen
 * can draw a real miniature map without bundling the example board JSON files.
 */
export interface BoardOutline {
  readonly width: number
  readonly height: number
  readonly groups: readonly OutlineGroup[]
  readonly cards: readonly OutlineRect[]
  readonly lines: readonly string[]
  readonly parts: number
  readonly connections: number
  readonly walkthroughs: number
}

/**
 * Compact tuple emitted by `npm run outlines`:
 * [width, height, parts, connections, walkthroughs, groupsFlat, cardW, cardH, cardXYFlat, linesJoined].
 * `groupsFlat` holds 5-tuples [x, y, w, h, hue].
 * If cardW === 0, cardXYFlat holds 4-tuples [x, y, w, h] instead of 2-tuples [x, y].
 */
export type PackedOutline = readonly [
  width: number,
  height: number,
  parts: number,
  connections: number,
  walkthroughs: number,
  groups: readonly number[],
  cardW: number,
  cardH: number,
  cards: readonly number[],
  lines: string,
]

function groupsOf(flat: readonly number[]): OutlineGroup[] {
  const out: OutlineGroup[] = []
  for (let i = 0; i < flat.length; i += 5)
    out.push({ x: must(flat[i]), y: must(flat[i + 1]), w: must(flat[i + 2]), h: must(flat[i + 3]), hue: must(flat[i + 4]) })
  return out
}

export function unpackOutline(p: PackedOutline | undefined): BoardOutline | undefined {
  if (!p) return undefined
  const rects = (flat: readonly number[], cw = 0, ch = 0) => {
    const out: OutlineRect[] = []
    for (let i = 0, s = cw > 0 ? 2 : 4; i < flat.length; i += s) {
      out.push({ x: must(flat[i]), y: must(flat[i + 1]), w: cw || must(flat[i + 2]), h: ch || must(flat[i + 3]) })
    }
    return out
  }
  return {
    width: p[0],
    height: p[1],
    parts: p[2],
    connections: p[3],
    walkthroughs: p[4],
    groups: groupsOf(p[5]),
    cards: rects(p[8], p[6], p[7]),
    lines: p[9] ? p[9].split(';') : [],
  }
}
