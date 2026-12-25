import { describe, expect, it } from 'vitest'
import type { Boxes } from '../layer/arrow'
import type { Mark } from '../layer/model'
import { arrowCorners, boxCorners, byHand, circleCorners, randomFrom } from '../test/drawnLines'
import { cleanMark } from './cleanMark'

type Stroke = Extract<Mark, { kind: 'stroke' }>
const r = randomFrom(3)
const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
const line = (id: string, points: Stroke['points'], second = 0): Stroke => ({ id, createdAt: at(second), kind: 'stroke', points })
const nothing: Boxes = { component: {}, group: {} }
const cards: Boxes = { component: { a: { x: -104, y: -40, width: 110, height: 80 }, b: { x: 194, y: -40, width: 110, height: 80 } }, group: {} }
const [shaft, head] = arrowCorners(200, 0, 2, r).map((corners) => byHand(corners, r, 0.5)) as [Stroke['points'], Stroke['points']]

describe('the clean mark in the place of a line', () => {
  it('is an arrow like one of the arrow tool, on the parts at its ends', () => {
    const clean = cleanMark(line('mark-headaa', head, 2), { ...line('mark-shafta', shaft), note: 'Then this' }, 1, cards)
    expect(clean?.lines.map((l) => l.id)).toEqual(['mark-shafta', 'mark-headaa'])
    // The words on the shaft stay with the arrow.
    expect(clean?.mark).toMatchObject({ id: 'mark-shafta', kind: 'arrow', note: 'Then this', from: { on: { id: 'a' } }, to: { on: { id: 'b' } } })
  })

  it('leaves two lines alone when the second came much later, or after something else', () => {
    expect(cleanMark(line('mark-headaa', head, 9), line('mark-shafta', shaft), 1, cards)).toBeUndefined()
    const circle: Mark = { id: 'mark-circle', createdAt: at(0), kind: 'ellipse', x: 0, y: 0, width: 200, height: 40 }
    expect(cleanMark(line('mark-headaa', head, 2), circle, 1, cards)).toBeUndefined()
  })

  it('keeps the size and the place of a box and of a circle', () => {
    const box = cleanMark(line('mark-boxaaa', byHand(boxCorners(200, 120, r), r, 0.5)), undefined, 1, nothing)?.mark as Stroke
    const xs = box.points.map((p) => p.x)
    const ys = box.points.map((p) => p.y)
    // Every point is on one of the four sides.
    const on = (n: number, all: number[]) => n === Math.min(...all) || n === Math.max(...all)
    expect(box.points.filter((p) => !on(p.x, xs) && !on(p.y, ys))).toEqual([])
    expect(Math.abs(Math.max(...xs) - Math.min(...xs) - 200)).toBeLessThan(14)
    expect(Math.abs(Math.max(...ys) - Math.min(...ys) - 120)).toBeLessThan(14)
    const circle = cleanMark(line('mark-circle', byHand(circleCorners(150, 150, r), r, 0.5)), undefined, 1, nothing)?.mark
    expect(circle?.kind === 'ellipse' && Math.abs(circle.width - 150) < 14 && circle.width === circle.height).toBe(true)
  })

  it('measures the hand on the screen, so a shape drawn on a map that is far away is found too', () => {
    const far = byHand(circleCorners(150, 150, r), r, 0.5).map((p) => ({ x: p.x * 5, y: p.y * 5 }))
    expect(cleanMark(line('mark-circle', far), undefined, 0.2, nothing)?.mark.kind).toBe('ellipse')
    // The same line close by is a small letter.
    const small = byHand(circleCorners(150, 150, r), r, 0.5).map((p) => ({ x: p.x / 5, y: p.y / 5 }))
    expect(cleanMark(line('mark-circle', small), undefined, 1, nothing)).toBeUndefined()
  })
})
