import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { overlaps, inflate, type Rect } from '../layout/geometry'
import { groupNameRect, nameRoom, nameScaleCap } from './bands'
import { FAR_ENTER, labelScale, labelStep } from './far'
import {
  LABEL_CLEAR,
  LABEL_STEPS,
  paintedRect,
  pillRect,
  placeLabel,
  roomAmongCards,
  RunIndex,
  stepsWithoutRoom,
  wrap,
  type LabelContext,
} from './labelPlacement'

const card = (x: number, y: number, width = 200, height = 60): Rect => ({ x, y, width, height })
const spot = (x: number, y: number, text: string) => ({ x, y, ...(wrap(text) as { lines: number; width: number }) })
const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
const clearOf = (label: Rect, scale: number, other: Rect) => !overlaps(inflate(label, LABEL_CLEAR * scale), other)

describe('the steps of the label scale', () => {
  it('run in tenths from full size to the largest scale above the far view', () => {
    expect(LABEL_STEPS[0]).toBe(10)
    expect(LABEL_STEPS[LABEL_STEPS.length - 1]).toBe(Math.round(labelScale(FAR_ENTER, false) * 10))
    for (let zoom = 1.2; zoom >= FAR_ENTER; zoom -= 0.01) expect(LABEL_STEPS).toContain(labelStep(zoom))
  })

  it('name the painted scale in tenths', () => {
    for (let zoom = 1.2; zoom >= FAR_ENTER; zoom -= 0.01) expect(labelStep(zoom) / 10).toBeCloseTo(labelScale(zoom, false), 6)
  })

  it('each have the rule that leaves out a label with no room', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/canvas/Canvas.module.css'), 'utf8')
    for (const step of LABEL_STEPS) expect(css).toContain(`[data-label-step='${step}'] [data-no-room~='${step}']`)
  })
})

describe('the painted label', () => {
  it('lies inside its pill at full size, and grows about its middle with the scale', () => {
    const s = spot(100, 50, 'checked board')
    expect(inside(paintedRect(s, 1), pillRect(s))).toBe(true)
    const big = paintedRect(s, 2)
    expect(big.width).toBeGreaterThan(paintedRect(s, 1).width * 1.8)
    expect(big.x + big.width / 2).toBeCloseTo(100)
    expect(big.y + big.height / 2).toBeCloseTo(50)
  })
})

describe('roomAmongCards', () => {
  it('is the largest scale at which the painted label keeps clear of every card', () => {
    // A gap of 160 between two cards, and the label in the middle of it.
    const cards = [card(0, 0), card(360, 0)]
    const s = spot(280, 30, 'checked board')
    const room = roomAmongCards(s, cards)
    expect(room).toBeGreaterThan(1)
    expect(room).toBeLessThan(LABEL_STEPS[LABEL_STEPS.length - 1]! / 10)
    for (const c of cards) {
      expect(clearOf(paintedRect(s, room - 0.01), room - 0.01, c)).toBe(true)
    }
    expect(cards.some((c) => !clearOf(paintedRect(s, room + 0.01), room + 0.01, c))).toBe(true)
  })

  it('has no limit with no card near', () => {
    expect(roomAmongCards(spot(0, 0, 'reads'), [card(2000, 2000)])).toBeGreaterThan(5)
  })
})

describe('stepsWithoutRoom', () => {
  it('leaves a label out at the steps where it would cover a card, and only there', () => {
    const cards = [card(0, 0), card(360, 0)]
    const s = spot(280, 30, 'checked board')
    const room = roomAmongCards(s, cards)
    const [steps] = stepsWithoutRoom([s], cards, [])
    expect(steps).not.toContain(10)
    for (const step of LABEL_STEPS) expect(steps!.includes(step)).toBe(step / 10 > room)
  })

  it('of two labels that would touch, keeps the first and leaves out the second', () => {
    const a = spot(0, 0, 'reads')
    const b = spot(0, 40, 'writes')
    const [first, second] = stepsWithoutRoom([a, b], [], [])
    expect(first).toEqual([])
    expect(second!.length).toBeGreaterThan(0)
    for (const step of LABEL_STEPS) {
      const scale = step / 10
      if (!second!.includes(step)) expect(clearOf(paintedRect(b, scale), scale, paintedRect(a, scale))).toBe(true)
    }
  })

  it('keeps a label clear of a group name as both grow', () => {
    const area = { x: 0, y: 100, width: 400, height: 200, label: 'Writing the answer' }
    const s = spot(80, 88, 'probabilities')
    const [steps] = stepsWithoutRoom([s], [], [(scale) => groupNameRect(area, scale)])
    expect(steps!.length).toBeGreaterThan(0)
    for (const step of LABEL_STEPS) {
      const scale = step / 10
      expect(steps!.includes(step)).toBe(!clearOf(paintedRect(s, scale), scale, groupNameRect(area, scale)))
    }
  })
})

describe('placeLabel and the scale', () => {
  it('takes the place on its line where the label shows at more zoom levels', () => {
    // A long level line: its middle runs between two cards a little apart, its right part in the open.
    const run = [
      { x: 0, y: 0 },
      { x: 900, y: 0 },
    ] as const
    const cards = [card(300, -76), card(300, 26)]
    const lines = new RunIndex()
    lines.add(0, [run])
    const ctx: LabelContext = { cards, bands: [], taken: [], lines, own: 0 }
    const text = 'the last layer of vectors'
    const placed = placeLabel([run], text, ctx)
    expect(placed.hidden).toBeUndefined()
    // The middle of the line has room at full size, but not as the map zooms out.
    const middle = roomAmongCards({ ...placed, x: 450 }, cards)
    expect(middle).toBeGreaterThan(1)
    expect(middle).toBeLessThan(1.5)
    expect(roomAmongCards(placed, cards)).toBeGreaterThan(2)
  })
})

describe('the name of a group', () => {
  it('grows with the scale up to the width of its area, and never past it', () => {
    const area = { x: 0, y: 0, width: 220, height: 200, label: 'Inside the transformer' }
    const cap = nameScaleCap(area)
    expect(cap).toBeGreaterThanOrEqual(1)
    for (const step of LABEL_STEPS) {
      const rect = groupNameRect(area, step / 10)
      expect(rect.x + rect.width).toBeLessThanOrEqual(area.x + area.width - 12 + 0.01)
    }
    expect(groupNameRect(area, 3).width).toBeCloseTo(groupNameRect(area, cap).width)
  })

  it('is cut at full size only when it is too long for its area at full size', () => {
    const narrow = { x: 0, y: 0, width: 120, height: 200, label: 'A rather long name for a narrow group' }
    expect(nameScaleCap(narrow)).toBe(1)
    expect(groupNameRect(narrow, 2).width).toBeCloseTo(nameRoom(narrow) + 8)
  })

  it('stays inside the band at the top of its area at every scale', () => {
    const area = { x: 0, y: 0, width: 900, height: 200, label: 'Extension points' }
    for (const step of LABEL_STEPS) {
      const rect = groupNameRect(area, step / 10)
      expect(rect.y).toBeGreaterThanOrEqual(0)
      // 4px clear of the first row of cards, which starts 46px down.
      expect(rect.y + rect.height).toBeLessThanOrEqual(46 - LABEL_CLEAR)
    }
  })
})
