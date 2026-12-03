import { describe, expect, it } from 'vitest'
import type { Rect } from './geometry'
import { TILE_SIZES, tileRects, type TileRect, type TileSize } from './tileMap'

const sizes = Object.entries(TILE_SIZES) as [string, TileSize][]

/** A card of the standard size at a place. */
const card = (x: number, y: number, width = 240, height = 112): Rect => ({ x, y, width, height })

/** A small seeded generator, so a failing layout is the same on every run. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Parts on a loose grid, as the layout places them: columns 320 apart, rows 176 apart, with a few that the user moved off the grid. */
function layout(seed: number, count: number): Rect[] {
  const next = random(seed)
  const taken = new Set<string>()
  const out: Rect[] = []
  while (out.length < count) {
    const col = Math.floor(next() * 6)
    const row = Math.floor(next() * 4)
    if (taken.has(`${col},${row}`)) continue
    taken.add(`${col},${row}`)
    const moved = next() < 0.25
    out.push(
      card(
        col * 320 + (moved ? Math.round(next() * 64) : 0),
        row * 176 + (moved ? Math.round(next() * 40) : 0),
        next() < 0.2 ? 320 : 240,
        next() < 0.2 ? 160 : 112,
      ),
    )
  }
  return out
}

const room = (size: TileSize) => ({ x: size.pad, y: size.pad, w: size.w - size.pad * 2, h: size.h - size.pad * 2 })

/** The cards inside the room of the tile, which is the tile less its edge and the air around the cards. */
function inside(rects: readonly TileRect[], size: TileSize): boolean {
  const r = room(size)
  return rects.every((c) => c.x >= r.x && c.y >= r.y && c.x + c.w <= r.x + r.w && c.y + c.h <= r.y + r.h)
}

const whole = (rects: readonly TileRect[]) => rects.every((c) => [c.x, c.y, c.w, c.h].every(Number.isInteger))

const touching = (a: TileRect, b: TileRect) => a.x < b.x + b.w + 1 && b.x < a.x + a.w + 1 && a.y < b.y + b.h + 1 && b.y < a.y + a.h + 1

const key = (c: TileRect) => `${c.x},${c.y},${c.w},${c.h}`
const sorted = (rects: readonly TileRect[]) => rects.map(key).sort()

describe('the tile of a group', () => {
  it.each(sizes)('draws nothing for a group with no parts (%s)', (_name, size) => {
    expect(tileRects([], size)).toEqual({ rects: [], simplified: false })
  })

  it.each(sizes)('draws one part as one card in the middle, with air around it (%s)', (_name, size) => {
    const { rects, simplified } = tileRects([card(1200, -300)], size)
    expect(simplified).toBe(false)
    expect(rects).toHaveLength(1)
    const [c] = rects as [TileRect]
    const r = room(size)
    expect(c.x - r.x).toBe(r.x + r.w - (c.x + c.w))
    expect(c.y - r.y).toBe(r.y + r.h - (c.y + c.h))
    expect(c.w).toBeLessThan(r.w)
    expect(c.h).toBeLessThan(r.h)
    expect(c.h).toBeGreaterThanOrEqual(2)
  })

  it.each(sizes)('keeps two parts side by side, and one above the other, as they stand (%s)', (_name, size) => {
    const row = tileRects([card(0, 0), card(320, 0)], size).rects
    expect(row).toHaveLength(2)
    expect(row[0]!.y).toBe(row[1]!.y)
    expect(row[0]!.x + row[0]!.w).toBeLessThan(row[1]!.x)
    const column = tileRects([card(0, 0), card(0, 176)], size).rects
    expect(column).toHaveLength(2)
    expect(column[0]!.x).toBe(column[1]!.x)
    expect(column[0]!.y + column[0]!.h).toBeLessThan(column[1]!.y)
  })

  it.each(sizes)('draws four parts in two rows of two as two rows of two (%s)', (_name, size) => {
    const { rects } = tileRects([card(0, 0), card(320, 0), card(0, 176), card(320, 176)], size)
    expect(new Set(rects.map((c) => c.x)).size).toBe(2)
    expect(new Set(rects.map((c) => c.y)).size).toBe(2)
  })

  it.each(sizes)('keeps the order of the parts left to right and top to bottom (%s)', (_name, size) => {
    for (let seed = 1; seed <= 120; seed++) {
      const parts = layout(seed, 2 + (seed % 7))
      const out = tileRects(parts, size)
      if (out.simplified) continue
      expect(out.rects, `seed ${seed}`).toHaveLength(parts.length)
      for (let i = 0; i < parts.length; i++) {
        for (let j = 0; j < parts.length; j++) {
          const a = parts[i]!
          const b = parts[j]!
          if (a.x + a.width / 2 < b.x + b.width / 2 - 1) expect(out.rects[i]!.x, `seed ${seed}: ${i} left of ${j}`).toBeLessThanOrEqual(out.rects[j]!.x)
          if (a.y + a.height / 2 < b.y + b.height / 2 - 1) expect(out.rects[i]!.y, `seed ${seed}: ${i} above ${j}`).toBeLessThanOrEqual(out.rects[j]!.y)
        }
      }
    }
  })

  it.each(sizes)('keeps every card whole, inside the tile, and a pixel apart from the next (%s)', (_name, size) => {
    for (let seed = 1; seed <= 200; seed++) {
      const parts = layout(seed, 1 + (seed % 14))
      const { rects, simplified } = tileRects(parts, size)
      expect(whole(rects), `seed ${seed}`).toBe(true)
      expect(inside(rects, size), `seed ${seed}`).toBe(true)
      expect(rects.every((c) => c.w >= 1 && c.h >= 1)).toBe(true)
      if (!simplified)
        for (let i = 0; i < rects.length; i++)
          for (let j = i + 1; j < rects.length; j++) expect(touching(rects[i]!, rects[j]!), `seed ${seed}: ${i} and ${j}`).toBe(false)
    }
  })

  it.each(sizes)('draws the cards of one tile at one size, as the map does (%s)', (_name, size) => {
    for (let seed = 1; seed <= 60; seed++) {
      const { rects } = tileRects(layout(seed, 2 + (seed % 6)), size)
      expect(new Set(rects.map((c) => `${c.w}x${c.h}`)).size, `seed ${seed}`).toBe(1)
    }
  })

  it.each(sizes)('shows where the parts are, not each part, above 8 parts (%s)', (_name, size) => {
    const eight = layout(7, 8)
    expect(tileRects(eight, size).rects.length).toBeGreaterThan(0)
    const nine = layout(7, 9)
    const out = tileRects(nine, size)
    expect(out.simplified).toBe(true)
    // A cell is drawn when a part stands in it, so there are never more cells than parts, and never more than the grid has.
    expect(out.rects.length).toBeLessThanOrEqual(nine.length)
    expect(out.rects.length).toBeLessThanOrEqual(12)
    expect(inside(out.rects, size)).toBe(true)
    expect(whole(out.rects)).toBe(true)
  })

  it.each(sizes)('shows where the parts are for nine parts in three rows of three, though each could be drawn alone (%s)', (_name, size) => {
    const grid = Array.from({ length: 9 }, (_, i) => card((i % 3) * 320, Math.floor(i / 3) * 176))
    expect(tileRects(grid, size).simplified).toBe(true)
    expect(tileRects(grid.slice(0, 8), size).rects.length).toBeGreaterThan(0)
  })

  it.each(sizes)('simplifies when a part would be under 2 px: eight cards in one row (%s)', (_name, size) => {
    const parts = Array.from({ length: 8 }, (_, i) => card(i * 320, 0))
    const out = tileRects(parts, size)
    expect(out.simplified).toBe(true)
    expect(inside(out.rects, size)).toBe(true)
  })

  it.each(sizes)('never draws a card under 2 px when the parts are drawn one by one (%s)', (_name, size) => {
    for (let seed = 1; seed <= 200; seed++) {
      const out = tileRects(layout(seed, 1 + (seed % 8)), size)
      if (out.simplified) continue
      expect(
        out.rects.every((c) => c.w >= 2 && c.h >= 2),
        `seed ${seed}`,
      ).toBe(true)
    }
  })

  it.each(sizes)('is the same wherever the group stands on the map, and at any scale (%s)', (_name, size) => {
    for (let seed = 1; seed <= 60; seed++) {
      const parts = layout(seed, 1 + (seed % 12))
      const base = tileRects(parts, size)
      const moved = tileRects(
        parts.map((p) => ({ ...p, x: p.x - 5000, y: p.y + 777 })),
        size,
      )
      expect(moved, `moved, seed ${seed}`).toEqual(base)
      const scaled = tileRects(
        parts.map((p) => ({ x: p.x * 2, y: p.y * 2, width: p.width * 2, height: p.height * 2 })),
        size,
      )
      expect(scaled, `scaled, seed ${seed}`).toEqual(base)
    }
  })

  it.each(sizes)('does not depend on the order of the parts, and does not change them (%s)', (_name, size) => {
    for (let seed = 1; seed <= 60; seed++) {
      const parts = layout(seed, 1 + (seed % 12))
      const copy = structuredClone(parts)
      const out = tileRects(parts, size)
      expect(parts).toEqual(copy)
      expect(sorted(tileRects([...parts].reverse(), size).rects), `seed ${seed}`).toEqual(sorted(out.rects))
    }
  })

  it.each(sizes)('moves the card of a part that the user moved (%s)', (_name, size) => {
    const parts = [card(0, 0), card(320, 0), card(640, 0)]
    const before = tileRects(parts, size).rects
    const after = tileRects([parts[0]!, card(320, 176), parts[2]!], size).rects
    expect(after[1]!.y).toBeGreaterThan(before[1]!.y)
    expect(after[1]!.x).toBe(before[1]!.x)
  })

  it.each(sizes)('follows a card the user made wider: the group gets wider, and the card before it moves toward the start (%s)', (_name, size) => {
    const plain = tileRects([card(0, 0), card(320, 0), card(640, 0)], size).rects
    const wide = tileRects([card(0, 0), card(320, 0), card(640, 0, 480, 112)], size).rects
    expect(wide).not.toEqual(plain)
    expect(wide[1]!.x).toBeLessThanOrEqual(plain[1]!.x)
  })

  it.each(sizes)('stays finite and whole for parts that stand on one another, or have no size (%s)', (_name, size) => {
    for (const parts of [
      [card(0, 0), card(0, 0)],
      [card(10, 10, 0, 0), card(10, 10, 0, 0), card(10, 10, 0, 0)],
      [card(0, 0, -5, -5)],
      Array.from({ length: 30 }, () => card(0, 0)),
    ]) {
      const { rects } = tileRects(parts, size)
      expect(rects.length).toBeGreaterThan(0)
      expect(whole(rects)).toBe(true)
      expect(inside(rects, size)).toBe(true)
    }
  })

  it.each(sizes)('draws 300 parts in well under a frame (%s)', (_name, size) => {
    const parts = Array.from({ length: 300 }, (_, i) => card((i % 20) * 320, Math.floor(i / 20) * 176))
    const start = performance.now()
    for (let n = 0; n < 50; n++) tileRects(parts, size)
    expect((performance.now() - start) / 50).toBeLessThan(2)
  })
})
