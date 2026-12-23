import { describe, expect, it } from 'vitest'
import { overlaps, type Rect } from '../layout/geometry'
import { paintedRect, type LabelSpot } from './labelPlacement'
import { placeLit, type LitLabel } from './litLabels'

/** A level line from the card at the left to the card at the right, its label in the middle of the gap between them. */
const LINE: LitLabel = {
  id: 'a',
  text: 'sends the order',
  mark: false,
  home: { x: 250, y: 100, width: 112, lines: 1 },
  runs: [
    [
      { x: 100, y: 100 },
      { x: 400, y: 100 },
    ],
  ],
}
const CARDS: Rect[] = [
  { x: 0, y: 60, width: 100, height: 80 },
  { x: 400, y: 60, width: 100, height: 80 },
]

const place = (labels: LitLabel[], scale: number, cards = CARDS, before = new Map<string, LabelSpot | null>()) =>
  placeLit(labels, { cards, names: [], scale }, before)

/** The words at this place, at this scale, against every card. */
const clear = (spot: LabelSpot, scale: number, cards = CARDS) => !cards.some((c) => overlaps(paintedRect(spot, scale), c))

describe('the place of a lit label', () => {
  it('is the one the layout gave it, while its words are clear there', () => {
    expect(place([LINE], 1).get('a')).toEqual(LINE.home)
  })

  it('is another on or beside its line when the words grow onto a card there', () => {
    // A card right above the middle of the line, which the words reach only as they grow.
    const cards = [...CARDS, { x: 220, y: 30, width: 60, height: 55 }]
    const spot = place([LINE], 2, cards).get('a')!
    expect(spot).not.toEqual(LINE.home)
    expect(clear(spot, 2, cards)).toBe(true)
  })

  it('is none where no place is free', () => {
    expect(place([LINE], 2, [{ x: -500, y: -500, width: 2000, height: 2000 }]).get('a')).toBeNull()
  })

  it('stays where it went while the zoom changes a little, in and back out', () => {
    const cards = [...CARDS, { x: 220, y: 30, width: 60, height: 55 }]
    const moved = place([LINE], 1.6, cards).get('a')!
    for (const scale of [1.5, 1.4, 1.5, 1.6, 1.3, 1]) expect(place([LINE], scale, cards, new Map([['a', moved]])).get('a')).toEqual(moved)
  })

  it('goes to the first of two that want it, and the other takes another', () => {
    const second = { ...LINE, id: 'b' }
    const spots = place([LINE, second], 1)
    expect(spots.get('a')).toEqual(LINE.home)
    expect(overlaps(paintedRect(spots.get('a')!, 1), paintedRect(spots.get('b')!, 1))).toBe(false)
  })
})
