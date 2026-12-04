import { describe, expect, it } from 'vitest'
import { emptyLayer, type Layer } from '../layer/model'
import { mergeLayers as merge } from '../layer/merge'
import { carryOver, emptyHistory, remember, stepBack } from './history'

const at = '2026-01-01T00:00:00.000Z'
const withNotes = (...texts: string[]): Layer => ({
  ...emptyLayer('board'),
  notes: texts.map((text) => ({ id: `note-${text}`, kind: 'note', text, target: { type: 'board' }, targetFingerprint: 'f', createdAt: at, updatedAt: at })),
})
const texts = (layer: Layer | undefined) => layer?.notes.map((n) => n.text)

describe('carryOver', () => {
  const steps = remember(emptyHistory, withNotes('mine'))

  it('joins work that comes in again before the page changes, and keeps work apart when the page changed in between', () => {
    const [a, b, c] = [withNotes('mine', 'x'), withNotes('mine', 'x', 'one'), withNotes('mine', 'x', 'one', 'two')]
    const once = carryOver(carryOver(steps, a, b, merge), b, c, merge)
    expect(once.rebases).toHaveLength(1)
    expect(texts(stepBack(once, c)?.layer)).toEqual(['mine', 'one', 'two'])
    // Here the page was another layer when the second work came in, so that work is made on its own.
    const apart = carryOver(carryOver(steps, a, b, merge), withNotes('mine', 'one'), withNotes('mine', 'one', 'two'), merge)
    expect(apart.rebases).toHaveLength(2)
    expect(texts(stepBack(apart, c)?.layer)).toEqual(['mine', 'one', 'two'])
  })

  it('notes nothing when there is no step to make again', () => {
    expect(carryOver(emptyHistory, withNotes(), withNotes('one'), merge)).toBe(emptyHistory)
  })
})
