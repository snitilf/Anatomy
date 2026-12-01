import { describe, expect, it } from 'vitest'
import { markTitle } from './markWords'
import type { Mark } from './model'

const AT = '2026-11-14T00:00:00.000Z'
const box = { x: 0, y: 0, width: 10, height: 10 }

describe('the words of a mark in a list', () => {
  it('names a shape by its kind, as Yours does, not "Drawing" for all of them', () => {
    const shapes: Mark[] = [
      { id: 'mark-aaaaaa', createdAt: AT, kind: 'stroke', points: [{ x: 0, y: 0 }] },
      { id: 'mark-bbbbbb', createdAt: AT, kind: 'rect', ...box },
      { id: 'mark-cccccc', createdAt: AT, kind: 'ellipse', ...box },
      { id: 'mark-dddddd', createdAt: AT, kind: 'arrow', from: { type: 'point', x: 0, y: 0 }, to: { type: 'point', x: 1, y: 1 } },
    ]
    expect(shapes.map(markTitle)).toEqual(['Drawing', 'Rectangle', 'Ellipse', 'Arrow'])
  })

  it('uses what the user said about a shape', () => {
    expect(markTitle({ id: 'mark-eeeeee', createdAt: AT, kind: 'ellipse', ...box, note: 'The slow part' })).toBe('The slow part')
  })

  it('uses the words of a text or a sticky note, and the kind when a sticky note is empty', () => {
    expect(markTitle({ id: 'mark-ffffff', createdAt: AT, kind: 'text', ...box, text: 'Why here?', note: 'aside' })).toBe('Why here?')
    expect(markTitle({ id: 'mark-gggggg', createdAt: AT, kind: 'sticky', ...box, text: '' })).toBe('Sticky note')
  })
})
