import type { Rect } from './geometry'

/** A tiny card in a tile, in whole pixels, so it is sharp at 1x and at 2x. */
export interface TileRect {
  x: number
  y: number
  w: number
  h: number
}

export interface TileSize {
  w: number
  h: number
  /** The room between the edge of the tile and its cards, the line of the edge included. */
  pad: number
}

/** The two sizes of a marker: beside a name in a list, and at the head of a section. */
export const TILE_SIZES = {
  list: { w: 22, h: 16, pad: 3 },
  head: { w: 28, h: 20, pad: 4 },
} as const satisfies Record<string, TileSize>

export type TileName = keyof typeof TILE_SIZES

export interface Tile {
  rects: TileRect[]
  /** True when the tile shows where the parts are, in a few cells, and not each part. */
  simplified: boolean
}

interface Room {
  x: number
  y: number
  w: number
  h: number
}

/** Above this many parts, the tile shows where the parts are, not each part. */
const MOST = 8
/** A card under this many pixels is a speck. */
const LEAST = 2
/** How far the two directions may differ in scale, so a long row still has some height. */
const STRETCH = 1.9
/** The cells of a simplified tile: 4 by 3 in a wide room, and fewer in a small one. */
const cellsOf = (room: Room) => ({ cols: room.w >= 20 ? 4 : 3, rows: room.h >= 12 ? 3 : 2 })

/** Under this in width, and one less in height, the cards of a tile are specks, and a few specks are noise. */
const speck = (room: Room) => (room.w >= 20 ? 5 : 4)

/** The value, or one less, so that what is left of the room splits into two whole halves. */
const even = (value: number, room: number) => Math.max(0, (room - value) % 2 === 0 ? value : value - 1)
/** A card alone in its direction takes the size that centers it, or one more. */
const centered = (value: number, room: number, alone: boolean) => (alone ? Math.min(room, (room - value) % 2 === 0 ? value : value + 1) : value)

/** One pixel stands between two cards at the least. */
const touching = (a: TileRect, b: TileRect) => a.x < b.x + b.w + 1 && b.x < a.x + a.w + 1 && a.y < b.y + b.h + 1 && b.y < a.y + a.h + 1

/** Every part as its own card, at its place. Undefined when the cards would be specks or would not stand apart. */
function exact(parts: readonly Rect[], room: Room): TileRect[] | undefined {
  const left = Math.min(...parts.map((p) => p.x))
  const top = Math.min(...parts.map((p) => p.y))
  const width = Math.max(...parts.map((p) => p.x + p.width)) - left
  const height = Math.max(...parts.map((p) => p.y + p.height)) - top
  let sx = room.w / width
  let sy = room.h / height
  sx = Math.min(sx, sy * STRETCH)
  sy = Math.min(sy, sx * STRETCH)
  // One part alone would fill the tile and read as a plain block: it keeps the air that the map leaves around it.
  if (parts.length === 1) {
    const w = even(Math.min(Math.round(room.w * 0.75), room.w - 2), room.w)
    const h = even(Math.max(LEAST, Math.round(room.h * 0.5)), room.h)
    return [{ x: room.x + Math.round((room.w - w) / 2), y: room.y + Math.round((room.h - h) / 2), w, h }]
  }
  const oneColumn = parts.every((p) => Math.abs(p.x - left) < 1)
  const oneRow = parts.every((p) => Math.abs(p.y - top) < 1)
  const w0 = Math.max(LEAST, Math.round(Math.min(...parts.map((p) => p.width)) * sx))
  const h0 = Math.max(LEAST, Math.round(Math.min(...parts.map((p) => p.height)) * sy))
  // The cards of one tile have one size, as on the map. The size gives way until a whole pixel stands between any two.
  for (let shrink = 0; shrink < 8; shrink++) {
    // In one row or one column the card itself must center.
    const w = centered(Math.max(LEAST, w0 - Math.ceil(shrink / 2)), room.w, oneColumn)
    const h = centered(Math.max(LEAST, h0 - Math.floor(shrink / 2)), room.h, oneRow)
    // The same room left and right, above and below.
    const spanX = even(Math.min(room.w, Math.round(width * sx)) - w, room.w - w)
    const spanY = even(Math.min(room.h, Math.round(height * sy)) - h, room.h - h)
    const cards = parts.map((p) => {
      const cx = width > p.width ? (p.x - left) / (width - p.width) : 0.5
      const cy = height > p.height ? (p.y - top) / (height - p.height) : 0.5
      return {
        x: room.x + Math.floor((room.w - w - spanX) / 2) + Math.round(Math.max(0, Math.min(1, cx)) * spanX),
        y: room.y + Math.floor((room.h - h - spanY) / 2) + Math.round(Math.max(0, Math.min(1, cy)) * spanY),
        w,
        h,
      }
    })
    if (w < speck(room) && h < speck(room) - 1) return undefined
    if (!cards.some((a, i) => cards.some((b, j) => j > i && touching(a, b)))) return cards
  }
  return undefined
}

/** Where the parts are: the room in a few cells, and a cell is drawn when the center of a part stands in it. */
function rough(parts: readonly Rect[], room: Room): TileRect[] {
  const { cols, rows } = cellsOf(room)
  const gap = 2
  const gapY = rows === 3 ? 1 : 2
  const w = Math.floor((room.w - gap * (cols - 1)) / cols)
  const h = Math.floor((room.h - gapY * (rows - 1)) / rows)
  const xs = parts.map((p) => p.x + p.width / 2)
  const ys = parts.map((p) => p.y + p.height / 2)
  const low = { x: Math.min(...xs), y: Math.min(...ys) }
  const high = { x: Math.max(...xs), y: Math.max(...ys) }
  const cell = (v: number, lo: number, hi: number, n: number) => (hi === lo ? Math.floor((n - 1) / 2) : Math.min(n - 1, Math.floor(((v - lo) / (hi - lo)) * n)))
  const taken = new Set(parts.map((_, i) => cell(xs[i] ?? 0, low.x, high.x, cols) * rows + cell(ys[i] ?? 0, low.y, high.y, rows)))
  const x0 = room.x + Math.floor((room.w - (cols * w + (cols - 1) * gap)) / 2)
  const y0 = room.y + Math.floor((room.h - (rows * h + (rows - 1) * gapY)) / 2)
  return [...taken].sort((a, b) => a - b).map((id) => ({ x: x0 + Math.floor(id / rows) * (w + gap), y: y0 + (id % rows) * (h + gapY), w, h }))
}

/**
 * The cards of the tiny map of a group: each part at its true place relative to the others, in whole pixels.
 * A group of more than 8 parts, or of parts that would be under 2 px, is simplified to the cells that have a part in them.
 * The result does not depend on where the group stands on the map, on its scale, or on the order of the parts.
 */
export function tileRects(parts: readonly Rect[], size: TileSize): Tile {
  const real = parts
    .filter((p) => [p.x, p.y, p.width, p.height].every(Number.isFinite))
    .map((p) => ({ x: p.x, y: p.y, width: Math.max(1, p.width), height: Math.max(1, p.height) }))
  if (real.length === 0) return { rects: [], simplified: false }
  const room = { x: size.pad, y: size.pad, w: size.w - size.pad * 2, h: size.h - size.pad * 2 }
  const one = real.length <= MOST ? exact(real, room) : undefined
  return one ? { rects: one, simplified: false } : { rects: rough(real, room), simplified: true }
}
