import { describe, expect, it } from 'vitest'
import { markTitle } from './markWords'
import type { Mark } from './model'

const AT = '2026-11-14T00:00:00.000Z'
const box = { x: 0, y: 0, width: 10, height: 10 }

describe('the words of a mark in a list', () => {
  it('names a mark by what drew it, as the map does', () => {
    const marks: Mark[] = [
      { id: 'mark-aaaaaa', createdAt: AT, kind: 'stroke', points: [{ x: 0, y: 0 }] },
      { id: 'mark-cccccc', createdAt: AT, kind: 'ellipse', ...box },
    ]
    expect(marks.map(markTitle)).toEqual(['Drawing', 'Circle'])
  })

  it('uses what the user said about a mark', () => {
    expect(markTitle({ id: 'mark-eeeeee', createdAt: AT, kind: 'ellipse', ...box, note: 'The slow part' })).toBe('The slow part')
  })
})
