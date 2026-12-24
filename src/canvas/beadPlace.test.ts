import { describe, expect, it } from 'vitest'
import type { Point, Rect } from '../layout/geometry'
import { BEAD, beadPlace, wordAtFoot } from './beadPlace'

const R = BEAD / 2
const gapTo = (p: Point, r: Rect) => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.width), Math.max(r.y - p.y, 0, p.y - r.y - r.height))
const label = { x: 180, y: -9, width: 40, height: 18 }

describe('the place of a bead on its line', () => {
  it('is a point of the path, clear of the label, on the side of the start of the line', () => {
    const at = beadPlace('M 0 0 L 400 0', { label, scale: 1, cards: [] })
    expect(at.y).toBe(0)
    expect(gapTo(at, label)).toBeGreaterThanOrEqual(R + 6)
    expect(gapTo(at, label)).toBeLessThan(R + 9)
    expect(at.x).toBeLessThan(label.x)
  })

  it('takes the other side of the label when a card is on the first', () => {
    const card = { x: 100, y: -20, width: 75, height: 40 }
    const at = beadPlace('M 0 0 L 400 0', { label, scale: 1, cards: [card] })
    expect(at.x).toBeGreaterThan(label.x + label.width)
    expect(gapTo(at, card)).toBeGreaterThanOrEqual(R)
    expect(gapTo(at, label)).toBeGreaterThanOrEqual(R + 6)
  })

  it('stays on a path with corners and curves', () => {
    const path = 'M 0 0 L 92 0 Q 100 0 100 8 L 100 300'
    const on = { x: 80, y: 141, width: 40, height: 18 }
    const at = beadPlace(path, { label: on, scale: 1, cards: [] })
    expect(at.x).toBeCloseTo(100, 6)
    expect(at.y).toBeLessThan(on.y - R - 5)
  })

  it('keeps off the arrowhead', () => {
    const end = { x: 20, y: -9, width: 40, height: 18 }
    const at = beadPlace('M 0 0 L 90 0', { label: end, scale: 1, cards: [{ x: -100, y: -20, width: 110, height: 40 }] })
    expect(90 - at.x).toBeGreaterThanOrEqual(R + 8)
  })

  it('is at the middle of the path when the line has no label to keep off', () => {
    expect(beadPlace('M 0 0 L 100 0 L 100 100', { scale: 1, cards: [] })).toEqual({ x: 100, y: 0 })
  })

  it('leaves the middle only as far as a card asks', () => {
    const card = { x: 180, y: -20, width: 40, height: 40 }
    const at = beadPlace('M 0 0 L 400 0', { scale: 1, cards: [card] })
    expect(gapTo(at, card)).toBeGreaterThanOrEqual(R)
    expect(Math.abs(at.x - 200)).toBeLessThan(20 + R + 5)
  })

  it('grows its room with the scale the map draws it at', () => {
    const at = beadPlace('M 0 0 L 400 0', { label, scale: 2, cards: [] })
    expect(gapTo(at, label)).toBeGreaterThanOrEqual(BEAD + 12)
  })

  it('gives up its room before it covers the words, on a line too short for both', () => {
    // A line of 39 upward between two cards, its label across the middle: at neither end is there full room.
    const short = { x: -30, y: 12, width: 60, height: 18 }
    const cards = [
      { x: -50, y: -40, width: 100, height: 40 },
      { x: -50, y: 39, width: 100, height: 40 },
    ]
    const at = beadPlace('M 0 39 L 0 0', { label: short, scale: 1, cards })
    expect(at.x).toBe(0)
    expect(gapTo(at, short)).toBeGreaterThanOrEqual(R)
    // At the start of the line, so the arrowhead shows.
    expect(at.y).toBeGreaterThan(short.y + short.height)
  })

  it('still marks a line with no clear room, as far from the cards as it can', () => {
    const cards = [
      { x: -100, y: -20, width: 100, height: 40 },
      { x: 12, y: -20, width: 100, height: 40 },
    ]
    expect(beadPlace('M 0 0 L 12 0', { label, scale: 1, cards })).toEqual({ x: 6, y: 0 })
  })
})

describe('the word of a removed part', () => {
  const ghost = { x: 100, y: 100, width: 200, height: 72 }
  const spot = (x: number, y: number) => ({ x, y, width: 100, lines: 1 })

  it('stands at the top right corner, as every bead does', () => {
    expect(wordAtFoot(ghost, 'Removed', [], [])).toBe(false)
    expect(wordAtFoot(ghost, 'Removed', [spot(150, 172)], [])).toBe(false)
  })

  it('goes to the foot where the words of a line run over the top corner', () => {
    expect(wordAtFoot(ghost, 'Removed', [spot(260, 100)], [])).toBe(true)
  })

  it('stays at the top when the foot is no better, for words or for a card', () => {
    expect(wordAtFoot(ghost, 'Removed', [spot(260, 100), spot(260, 172)], [])).toBe(false)
    expect(wordAtFoot(ghost, 'Removed', [spot(260, 100)], [{ x: 200, y: 172, width: 200, height: 72 }])).toBe(false)
  })
})
