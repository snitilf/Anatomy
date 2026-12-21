import { describe, expect, it } from 'vitest'
import { placeCards } from '../layout/cards'
import type { Point, Rect } from '../layout/geometry'
import { generatedBoard } from '../test/boards'
import { bundleGroups } from './bundles'
import { blocksOf, computeBundles, ROUTE_SHRINK } from './bundleRoutes'
import { bendCorners, carryBundles, carryLines, shiftPath } from './carry'
import { computeGeometry } from './mapGeometry'

const onBorder = (p: Point, r: Rect) => {
  const inside = p.x >= r.x - 0.5 && p.x <= r.x + r.width + 0.5 && p.y >= r.y - 0.5 && p.y <= r.y + r.height + 0.5
  const edge = Math.min(Math.abs(p.x - r.x), Math.abs(p.x - r.x - r.width), Math.abs(p.y - r.y), Math.abs(p.y - r.y - r.height))
  return inside && edge <= 0.5
}

/** Every run is level or upright and none doubles back on the one before it. */
function squareRuns(list: readonly Point[]): boolean {
  let last: Point | undefined
  for (let i = 1; i < list.length; i++) {
    const p = list[i - 1] as Point
    const q = list[i] as Point
    if (p.x === q.x && p.y === q.y) continue
    if (p.x !== q.x && p.y !== q.y) return false
    const run = { x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) }
    if (last && last.x * run.x + last.y * run.y < 0) return false
    last = run
  }
  return true
}

describe('shiftPath', () => {
  it('moves every point of a path with curves', () => {
    expect(shiftPath('M 10 20 L 30 20 Q 40 20 40 30 L 40 50', 5, -2)).toBe('M 15 18 L 35 18 Q 45 18 45 28 L 45 48')
  })
})

describe('bendCorners', () => {
  const was: Rect = { x: 100, y: 100, width: 100, height: 60 }
  it('meets the side squarely after a card moved in every direction', () => {
    for (const [dx, dy] of [
      [80, 0],
      [-250, 0],
      [0, 120],
      [0, -140],
      [160, 90],
      [-90, -200],
      [10, 10],
    ] as const) {
      for (const [side, end, via] of [
        ['left', { x: 100, y: 130 }, { x: 40, y: 130 }],
        ['right', { x: 200, y: 130 }, { x: 260, y: 130 }],
        ['top', { x: 150, y: 100 }, { x: 150, y: 40 }],
        ['bottom', { x: 150, y: 160 }, { x: 150, y: 220 }],
      ] as const) {
        const fixed = { x: 150 - 400, y: via.y + 300 }
        const corners = [fixed, { x: via.x, y: fixed.y }, via, end]
        const now = { ...was, x: was.x + dx, y: was.y + dy }
        const bent = bendCorners(corners, 'b', was, now, 20)
        const last = bent[bent.length - 1] as Point
        expect(onBorder(last, now), `${side} ${dx},${dy}`).toBe(true)
        expect(squareRuns(bent), `${side} ${dx},${dy} runs`).toBe(true)
        expect(bent[0], 'the fixed end stays').toEqual(fixed)
        expect(bent[1], 'its first corner stays').toEqual(corners[1])
        // The point where it leaves is on the side that faces the first corner, and it joins in at most two corners of its own.
        const k = corners[1] as Point
        const mid = { x: now.x + now.width / 2, y: now.y + now.height / 2 }
        const horizontal = Math.abs(k.x - mid.x) / now.width >= Math.abs(k.y - mid.y) / now.height
        const away = bent[bent.length - 2] as Point
        expect(horizontal ? away.y === last.y : away.x === last.x, `${side} ${dx},${dy} leaves squarely`).toBe(true)
        expect(
          horizontal ? Math.abs(last.x - now.x) === 0 || Math.abs(last.x - now.x - now.width) === 0 : last.y === now.y || last.y === now.y + now.height,
        ).toBe(true)
        expect(bent.length, `${side} ${dx},${dy} corners`).toBeLessThanOrEqual(7)
      }
    }
  })
})

describe('carrying the lines of a group', () => {
  for (let seed = 1; seed <= 12; seed++) {
    it(`board ${seed}: every line of the moved group touches its cards and is square`, () => {
      const board = generatedBoard(seed)
      const rects = placeCards(board, { positions: {}, sizes: {} })
      const geometry = computeGeometry(board, rects)
      const group = board.groups[0]
      if (!group) return
      const ids = new Set(board.components.filter((c) => c.group === group.id).map((c) => c.id))
      const now: Record<string, Rect> = { ...rects }
      for (const id of ids) now[id] = { ...(rects[id] as Rect), x: (rects[id] as Rect).x + 130, y: (rects[id] as Rect).y - 70 }
      const lines = carryLines(board.relationships, geometry.edges, rects, now, ids)
      for (const r of board.relationships) {
        const touches = ids.has(r.from) || ids.has(r.to)
        const shape = geometry.edges.get(r.id)
        expect(lines.has(r.id), r.id).toBe(touches && shape !== undefined)
        const carried = lines.get(r.id)
        if (!carried) continue
        expect(carried.cheap).toBe(true)
        expect(carried.carried).toBe(ids.has(r.from) && ids.has(r.to) ? 'whole' : 'bent')
        const nums = carried.path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
        const start = { x: nums[0] as number, y: nums[1] as number }
        const end = { x: nums[nums.length - 2] as number, y: nums[nums.length - 1] as number }
        expect(onBorder(start, now[r.from] as Rect), `${r.id} leaves its card`).toBe(true)
        expect(onBorder(end, now[r.to] as Rect), `${r.id} arrives at its card`).toBe(true)
        if (carried.runs) expect(squareRuns([carried.runs[0]?.[0] as Point, ...carried.runs.map((run) => run[1])]), `${r.id} is square`).toBe(true)
      }
      // A line with no end on the group is not touched.
      expect([...lines.keys()].every((id) => board.relationships.some((r) => r.id === id && (ids.has(r.from) || ids.has(r.to))))).toBe(true)
    })
  }

  it('keeps a bundle that joins no moved block as the same object, and joins the rest to the moved block', () => {
    const board = generatedBoard(3)
    const rects = placeCards(board, { positions: {}, sizes: {} })
    const bundles = computeBundles(board, rects, bundleGroups(board))
    const group = board.groups[0]
    if (!group) return
    const now: Record<string, Rect> = { ...rects }
    for (const c of board.components)
      if (c.group === group.id) now[c.id] = { ...(rects[c.id] as Rect), x: (rects[c.id] as Rect).x + 200, y: (rects[c.id] as Rect).y + 90 }
    const was = blocksOf(board, rects)
    const after = blocksOf(board, now)
    const carried = carryBundles(bundles, was, after, ROUTE_SHRINK)
    bundles.forEach((b, i) => {
      const touches = b.a === `group:${group.id}` || b.b === `group:${group.id}`
      expect(carried[i] === b, b.id).toBe(!touches)
      if (!touches) return
      const mine = (carried[i] as typeof b).points
      const block = after.get(`group:${group.id}`) as Rect
      const end = b.a === `group:${group.id}` ? (mine[0] as Point) : (mine[mine.length - 1] as Point)
      expect(onBorder(end, block), b.id).toBe(true)
      expect(squareRuns(mine), b.id).toBe(true)
    })
  })
})
