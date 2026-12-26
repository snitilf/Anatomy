import { describe, expect, it } from 'vitest'
import { pointAlong, type Point } from '../layout/geometry'
import type { Mark } from '../layer/model'
import { isLoneDot, markBounds, translateMark } from './geometry'
import { lineWithin } from './nearLine'

const iso = '2026-01-01T00:00:00.000Z'
const bent = [
  { x: 0, y: 200 },
  { x: 100, y: 200 },
  { x: 100, y: 300 },
]

/** The distance from a point to a line, measured over every segment, with no shortcut. */
function distanceTo(line: readonly Point[], p: Point): number {
  if (line.length === 0) return Infinity
  let best = Math.hypot(p.x - line[0]!.x, p.y - line[0]!.y)
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!
    const b = line[i]!
    const dx = b.x - a.x
    const dy = b.y - a.y
    const span = Math.hypot(dx, dy)
    const s = span === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (span * span)))
    best = Math.min(best, Math.hypot(p.x - (a.x + dx * s), p.y - (a.y + dy * s)))
  }
  return best
}

describe('points along a line', () => {
  it('walks a line by length, and clamps outside 0 to 1', () => {
    expect(pointAlong(bent, 0.25)).toEqual({ x: 50, y: 200 })
    expect(pointAlong(bent, 0.75)).toEqual({ x: 100, y: 250 })
    expect(pointAlong(bent, 2)).toEqual({ x: 100, y: 300 })
    expect(pointAlong([], 0.5)).toBeUndefined()
  })
})

describe('whether a line is within reach', () => {
  it('measures the nearest segment for degenerate lines, a point at the reach, and a negative reach', () => {
    const same = (line: { x: number; y: number }[], p: { x: number; y: number }, reach: number) =>
      expect(lineWithin(line, p, reach), JSON.stringify({ line, p, reach })).toBe(distanceTo(line, p) <= reach)
    const dot = { x: 5, y: 5 }
    // Segments of no length, alone and inside a line.
    same([dot, dot], { x: 5, y: 8 }, 3)
    same([dot, dot], { x: 5, y: 8 }, 2.99)
    same([{ x: 0, y: 0 }, dot, dot, { x: 10, y: 0 }], { x: 5, y: 9 }, 4)
    // A point exactly at the reach, on a corner, on an end, and on the line itself.
    same(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      { x: 5, y: 8 },
      8,
    )
    same(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      { x: 13, y: 4 },
      5,
    )
    same(
      [
        { x: 6, y: 0 },
        { x: 28, y: 33 },
      ],
      { x: 22, y: 24 },
      0,
    )
    same([{ x: 14.8, y: 9.4 }], { x: 10, y: 15.8 }, 8)
    // A negative reach holds nothing, not even a point on the line.
    same(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      { x: 5, y: 0 },
      -1,
    )
    same([{ x: 5, y: 0 }], { x: 5, y: 0 }, -1)
  })

  it('agrees with a plain measure on many lines made from a fixed seed', () => {
    let seed = 20261201
    const next = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32
    const whole = (n: number) => Math.floor(next() * n)
    for (let k = 0; k < 20000; k++) {
      // Whole numbers and tenths, so many points sit exactly at a reach.
      const at = () => (k % 3 === 0 ? Math.round(next() * 200) / 10 : whole(40))
      const line = Array.from({ length: whole(5) }, () => ({ x: at(), y: at() }))
      if (line.length > 2 && k % 4 === 0) line[1] = line[0] as { x: number; y: number }
      const p = { x: at(), y: at() }
      const reach = k % 7 === 0 ? 0 : k % 3 === 0 ? Math.round(next() * 100) / 10 : whole(12)
      if (lineWithin(line, p, reach) !== distanceTo(line, p) <= reach) expect.fail(JSON.stringify({ line, p, reach }))
    }
  })
})

describe('moving marks', () => {
  const stroke: Mark = {
    id: 'mark-abcdef',
    createdAt: iso,
    kind: 'stroke',
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 5 },
    ],
  }
  const circle: Mark = { id: 'mark-bcdefg', createdAt: iso, kind: 'ellipse', x: 10, y: 10, width: 160, height: 120 }

  const arrow: Mark = { id: 'mark-cdefgh', createdAt: iso, kind: 'arrow', from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }

  it('moves every kind by the same distance', () => {
    expect(translateMark(arrow, 5, -5)).toMatchObject({ from: { x: 5, y: -5 }, to: { x: 105, y: -5 } })
    expect(translateMark(stroke, 5, -5)).toMatchObject({
      points: [
        { x: 5, y: -5 },
        { x: 15, y: 0 },
      ],
    })
    expect(translateMark(circle, 1.25, 2)).toMatchObject({ x: 11.3, y: 12 })
    expect(translateMark(circle, 0, 0)).toBe(circle)
  })

  it('measures the box of a mark as drawn', () => {
    expect(
      markBounds({
        ...stroke,
        points: [
          { x: 5, y: 1 },
          { x: -5, y: 9 },
        ],
      }),
    ).toEqual({ x: -5, y: 1, width: 10, height: 8 })
    expect(markBounds(circle)).toEqual({ x: 10, y: 10, width: 160, height: 120 })
    // The head of an arrow is wider than its shaft.
    expect(markBounds(arrow).height).toBeCloseTo(16)
  })
})

describe('a lone dot', () => {
  const at = { id: 'mark-dot001', createdAt: iso }
  const dot = (x: number, y: number): Mark => ({ ...at, kind: 'stroke', points: [{ x, y }] })
  const ink: Mark[] = [
    { id: 'mark-line01', createdAt: iso, kind: 'stroke', points: bent },
    { id: 'mark-arrow1', createdAt: iso, kind: 'arrow', from: { x: 500, y: 0 }, to: { x: 600, y: 0 } },
    { id: 'mark-ring01', createdAt: iso, kind: 'ellipse', x: 800, y: 800, width: 200, height: 100 },
  ]
  const lone = (mark: Mark) => isLoneDot(mark, [...ink, mark])

  it('is a speck with no note and no other ink near it', () => {
    expect(lone(dot(300, 100))).toBe(true)
    const jittery: Mark = {
      ...at,
      kind: 'stroke',
      points: [
        { x: 300, y: 100 },
        { x: 303, y: 102 },
      ],
    }
    expect(lone(jittery)).toBe(true)
    expect(lone({ ...dot(300, 100), note: 'here' })).toBe(false)
  })

  it('is not one near a line, an arrow, the line of a circle, or another dot', () => {
    for (const [x, y] of [
      [50, 190],
      [550, 12],
      [900, 790],
    ] as const)
      expect(lone(dot(x, y)), `at ${x}, ${y}`).toBe(false)
    expect(lone(dot(900, 850)), 'in the middle of a circle, far from its line').toBe(true)
    expect(isLoneDot(dot(300, 100), [dot(300, 100), { ...dot(310, 100), id: 'mark-dot002' }])).toBe(false)
  })

  it('is never a longer line, a circle, or an arrow', () => {
    const line: Mark = {
      ...at,
      kind: 'stroke',
      points: [
        { x: 300, y: 100 },
        { x: 340, y: 100 },
      ],
    }
    for (const mark of [line, ...ink.slice(1)]) expect(isLoneDot(mark, [mark])).toBe(false)
  })
})
