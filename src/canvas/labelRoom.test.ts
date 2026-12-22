import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { overlaps, inflate, type Rect } from '../layout/geometry'
import { groupNameRect, NAME_LEAST, nameRoom, nameScaleCap } from './bands'
import { FAR_ENTER, labelScale, labelStep } from './far'
import {
  LABEL_CLEAR,
  LABEL_STEPS,
  paintedRect,
  pillRect,
  placeLabel,
  Pills,
  roomAmongCards,
  roomAt,
  RunIndex,
  stepsWithoutRoom,
  textArea,
  wrap,
  wraps,
  type LabelContext,
} from './labelPlacement'
import { labelCutY, measuringForLayout } from './textMeasure'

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

describe('the cutout of a 12px label', () => {
  const height = () => paintedRect({ x: 0, y: 0, width: 60, lines: 1 }, 1).height

  it('is no taller than the room that the layout keeps for it, so a board shows each label that it showed at 11px', () => {
    expect(height()).toBeLessThanOrEqual(measuringForLayout(height))
  })

  it('reaches less than 1px past its 16px line on each side, so a label is about as tall as the lines it takes', () => {
    expect(height()).toBeLessThan(18)
    expect((height() - 12 * 1.22) / 2).toBeLessThanOrEqual(1)
  })

  it('is drawn with the padding that the placement counts with', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/canvas/RelationshipEdge.module.css'), 'utf8')
    expect(css).toContain(`--cut-y: ${labelCutY()}px;`)
    expect(css).toContain('padding: var(--cut-y, 2px) var(--space-1);')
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
    const ctx: LabelContext = { cards, areas: cards.map(textArea), bands: [], taken: new Pills(), lines, own: 0 }
    const text = 'the last layer of vectors'
    const placed = placeLabel([run], text, ctx)
    expect(placed.hidden).toBeUndefined()
    // The middle of the line has room at full size in one line, but not as the map zooms out, in any wrap.
    expect(roomAmongCards({ ...wrap(text)!, x: 450, y: 0 }, cards)).toBeGreaterThan(1)
    for (const size of wraps(text)) expect(roomAmongCards({ ...size, x: 450, y: 0 }, cards)).toBeLessThan(1.5)
    expect(roomAmongCards(placed, cards)).toBeGreaterThan(2)
  })
})

describe('the name of a group', () => {
  it('is 12px where it fits, shrinks to 11px at most, and past that is as wide as its area', () => {
    const label = 'Inside the transformer'
    for (const width of [120, 170, 200, 220, 320, 900]) {
      const area = { x: 0, y: 0, width, height: 200, label }
      for (const step of LABEL_STEPS) {
        const scale = step / 10
        // The scale the name is drawn at, read from the height of the words.
        const drawn = (groupNameRect(area, scale).height - 4) / (12 * 1.22)
        expect(drawn / scale).toBeGreaterThanOrEqual(NAME_LEAST - 1e-9)
        expect(drawn / scale).toBeLessThanOrEqual(1 + 1e-9)
        if (nameScaleCap(area) >= scale) expect(drawn).toBeCloseTo(scale)
        expect(groupNameRect(area, scale).x + groupNameRect(area, scale).width).toBeLessThanOrEqual(area.width - 12 + 0.01)
      }
    }
  })

  it('is cut, at the least size, when it is too long for its area', () => {
    const narrow = { x: 0, y: 0, width: 120, height: 200, label: 'A rather long name for a narrow group' }
    expect(nameScaleCap(narrow)).toBeLessThan(NAME_LEAST)
    expect(groupNameRect(narrow, 2).width).toBeCloseTo(nameRoom(narrow) + 8)
    expect(groupNameRect(narrow, 2).height).toBeCloseTo(12 * 1.22 * 2 * NAME_LEAST + 4)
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

describe('roomAt', () => {
  it('is the largest scale at which a label keeps clear of a label placed before it, as both grow', () => {
    const a = spot(0, 0, 'reads')
    const b = spot(120, 0, 'writes')
    const room = roomAt(b, { cards: [], placed: [a] })
    expect(room).toBeGreaterThan(1)
    const [, steps] = stepsWithoutRoom([a, b], [], [])
    for (const step of LABEL_STEPS) expect(steps!.includes(step)).toBe(step / 10 > room)
  })

  it('counts a group name at its largest as an obstacle', () => {
    const area = { x: 0, y: 100, width: 400, height: 200, label: 'Writing the answer' }
    const s = spot(80, 80, 'probabilities')
    expect(roomAt(s, { cards: [], names: [groupNameRect(area, LABEL_STEPS.at(-1)! / 10)] })).toBeLessThan(roomAt(s, { cards: [] }))
  })
})

describe('the wrap of a label and the scale', () => {
  it('offers one line for a label that wraps to two, and two for one of several words', () => {
    expect(wraps('vectors with context mixed in').map((w) => w.lines)).toEqual([2, 1])
    expect(wraps('a tool call, then a pause').map((w) => w.lines)).toEqual([1, 2])
  })

  it('takes two lines in a short gap between two cards side by side, where they show at more zoom levels', () => {
    // Two cards 230 apart, and a level line between them: one line fits there at full size, but not for long.
    const run = [
      { x: 200, y: 30 },
      { x: 430, y: 30 },
    ] as const
    const cards = [card(0, 0), card(430, 0)]
    const lines = new RunIndex()
    lines.add(0, [run])
    const text = 'what should happen next?'
    const placed = placeLabel([run], text, { cards, areas: cards.map(textArea), bands: [], taken: new Pills(), lines, own: 0 })
    expect(wrap(text)!.lines).toBe(1)
    expect(placed.lines).toBe(2)
    expect(roomAmongCards(placed, cards)).toBeGreaterThan(roomAmongCards({ ...placed, ...wrap(text)! }, cards))
  })

  it('takes one line in a short gap between two cards one above the other', () => {
    const run = [
      { x: 100, y: 60 },
      { x: 100, y: 130 },
    ] as const
    const cards = [card(0, 0), card(0, 130)]
    const lines = new RunIndex()
    lines.add(0, [run])
    const placed = placeLabel([run], 'vectors with context mixed in', { cards, areas: cards.map(textArea), bands: [], taken: new Pills(), lines, own: 0 })
    expect(placed.hidden).toBeUndefined()
    expect(placed.lines).toBe(1)
  })
})
