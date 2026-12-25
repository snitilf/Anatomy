import { describe, expect, it } from 'vitest'
import { arrowAt, arrowIn, endsOf, pick, reaimed, settled, strokeOf, type Boxes } from './arrow'
import type { Arrow } from './model'

const box = (x: number, y: number, width = 100, height = 60) => ({ x, y, width, height })
/** Two parts with a small space between them, one far away, and a group around the first two. */
const boxes: Boxes = { component: { a: box(0, 0), b: box(110, 0), far: box(500, 300) }, group: { g: box(-30, -50, 300, 150) } }
const held = (p: { x: number; y: number }, now?: ReturnType<typeof pick>) => pick(boxes, p, 12, undefined, now)?.id

describe('what an end of an arrow sticks to', () => {
  it('is the part under the pointer, then a part that is near, then the group', () => {
    expect(held({ x: 50, y: 30 })).toBe('a')
    expect(held({ x: 50, y: 65 })).toBe('a')
    // The room between the parts of a group is the group, and so is its name at the top.
    expect(held({ x: 50, y: 70 })).toBe('g')
    expect(held({ x: 50, y: 85 })).toBe('g')
    expect(held({ x: 50, y: -55 })).toBe('g')
    expect(held({ x: 550, y: 370 })).toBe('far')
    expect(held({ x: 300, y: 400 })).toBeUndefined()
  })

  it('does not jump about between two parts that are near', () => {
    const now = pick(boxes, { x: 95, y: 30 }, 12)
    expect(held({ x: 104, y: 30 }, now)).toBe('a')
    // Nearer to the other part, but not in it.
    expect(held({ x: 108, y: 30 }, now)).toBe('a')
    expect(held({ x: 111, y: 30 }, now)).toBe('b')
  })

  it('lets go of a part that the pointer crossed on its way to the name of the group', () => {
    const now = pick(boxes, { x: 50, y: 10 }, 12)
    expect(held({ x: 50, y: -8 }, now)).toBe('a')
    expect(held({ x: 50, y: -10 }, now)).toBe('g')
  })

  it('leaves the group that holds the other end alone, since the arrow is drawn inside it', () => {
    const inside = arrowAt({ x: 50, y: 30 }, { x: 60, y: 90 }, boxes, 12)
    expect([inside.from.on?.id, inside.to.on?.id]).toEqual(['a', undefined])
    const across = arrowAt({ x: 550, y: 330 }, { x: 60, y: 90 }, boxes, 12)
    expect([across.from.on?.id, across.to.on?.id]).toEqual(['far', 'g'])
  })

  it('does not take a short arrow beside a part for one that is on it twice', () => {
    const away = arrowAt({ x: 550, y: 330 }, { x: 550, y: 368 }, boxes, 12)
    expect([away.from.on?.id, away.to.on]).toEqual(['far', undefined])
  })
})

describe('where an arrow is drawn', () => {
  const arrow: Arrow = { id: 'mark-aaaaaa', createdAt: '2026-01-01T00:00:00.000Z', kind: 'arrow', ...arrowAt({ x: 50, y: 30 }, { x: 550, y: 330 }, boxes, 12) }

  it('runs between the two places, and stops short of the borders', () => {
    expect(arrow.from.y).toBeGreaterThan(30)
    expect(arrow.from.y).toBeLessThanOrEqual(64)
    // 4 px outside the left border of the part.
    expect(arrow.to.x).toBe(496)
  })

  it('follows a part that moves, and stays when nothing did', () => {
    expect(settled(arrow, boxes)).toBe(arrow)
    const moved = settled(arrow, { ...boxes, component: { ...boxes.component, far: box(500, -300) } })
    expect(moved.to.x).toBe(496)
    expect(moved.to.y).toBeLessThan(-230)
    expect(moved.to.on).toEqual(arrow.to.on)
  })

  it('stays where it was when its part is gone', () => {
    const { far: _gone, ...left } = boxes.component
    expect(settled(arrow, { ...boxes, component: left })).toMatchObject({ to: { x: arrow.to.x, y: arrow.to.y, on: { id: 'far' } } })
  })

  it('is still a line when its parts touch', () => {
    const near: Boxes = { component: { a: box(0, 0), b: box(101, 0) }, group: {} }
    const [from, to] = endsOf(
      { x: 0, y: 0, on: { type: 'component', id: 'a', at: { x: 0.5, y: 0.5 } } },
      { x: 0, y: 0, on: { type: 'component', id: 'b', at: { x: 0.5, y: 0.5 } } },
      near,
    )
    expect(Math.hypot(to.x - from.x, to.y - from.y)).toBeGreaterThanOrEqual(12)
  })

  it('takes one end elsewhere and leaves the other', () => {
    const next = reaimed(arrow, 'to', { x: 160, y: 30 }, boxes, 12, arrow.to.on)
    expect([next.from.on, next.to.on?.id]).toEqual([arrow.from.on, 'b'])
    expect(reaimed(arrow, 'to', { x: 900, y: 900 }, boxes, 12, arrow.to.on).to).toEqual({ x: 900, y: 900 })
  })
})

describe('the line that stands for an arrow in the file', () => {
  it('is known again, in every direction and at every length', () => {
    for (let turn = 0; turn < 360; turn += 7)
      for (const length of [5, 30, 400, 3000]) {
        const at = (n: number) => Math.round(n * 10) / 10
        const [from, to] = [
          { x: 12.3, y: -45.6 },
          { x: at(12.3 + Math.cos(turn) * length), y: at(-45.6 + Math.sin(turn) * length) },
        ]
        expect(arrowIn(strokeOf(from, to))).toEqual([from, to])
      }
  })

  it('is not seen in a line that a hand drew', () => {
    expect(arrowIn(Array.from({ length: strokeOf({ x: 0, y: 0 }, { x: 9, y: 9 }).length }, (_, i) => ({ x: i * 4, y: Math.sin(i) * 3 })))).toBeUndefined()
  })
})
