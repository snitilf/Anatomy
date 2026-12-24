import { describe, expect, it } from 'vitest'
import { choosePlace, coverOf, PLACES, type Cover, type Place } from './walkPlace'

const covers = (some: Partial<Record<Place, Partial<Cover>>>) =>
  Object.fromEntries(PLACES.map((p) => [p, { step: 0, total: 0, ...some[p] }])) as Record<Place, Cover>

describe('the place of the walkthrough box', () => {
  it('stays home when nothing is under it, and wins a tie where it is', () => {
    expect(choosePlace('bottom', covers({}))).toBe('bottom')
    expect(choosePlace('top-right', covers({}))).toBe('top-right')
  })

  it('leaves a place that hides something of the step, for the one that hides least', () => {
    const all = covers({ bottom: { step: 1, total: 50 }, 'bottom-left': { total: 400 }, 'bottom-right': { total: 30 }, top: { total: 40 } })
    expect(choosePlace('bottom', all)).toBe('top-left')
  })

  it('stays over what the step dims, however much of it another place would leave free', () => {
    expect(choosePlace('bottom', covers({ bottom: { total: 5000 } }))).toBe('bottom')
    expect(choosePlace('top-left', covers({ 'top-left': { total: 5000 } }))).toBe('top-left')
  })

  it('counts what is under the box in the view, the step far above the rest, and nothing for empty map', () => {
    const box = { x: 0, y: 0, width: 100, height: 100 }
    const card = { x: 40, y: 40, width: 10, height: 10 }
    const nothing = { step: [], stepRuns: [], rest: [], restRuns: [] }
    expect(coverOf(box, { x: 0, y: 0, zoom: 1 }, nothing)).toEqual({ step: 0, total: 0 })
    expect(coverOf(box, { x: 0, y: 0, zoom: 1 }, { ...nothing, rest: [card] })).toEqual({ step: 0, total: 100 })
    expect(coverOf(box, { x: 0, y: 0, zoom: 1 }, { ...nothing, step: [card] })).toEqual({ step: 100, total: 5000 })
    // The view carries the card out from under the box.
    expect(coverOf(box, { x: 200, y: 0, zoom: 1 }, { ...nothing, step: [card] })).toEqual({ step: 0, total: 0 })
    // A line is a strip 8 pixels wide, at any zoom.
    const run = [
      { x: 0, y: 25 },
      { x: 25, y: 25 },
    ] as const
    expect(coverOf(box, { x: 10, y: 0, zoom: 2 }, { ...nothing, stepRuns: [run] }).step).toBe(58 * 8)
  })
})
