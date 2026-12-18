import { Circle, CircleHelp, MessageSquare, Pen, Spline } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import type { Mark } from '../layer/model'
import { itemIcon } from './itemGlyph'
import { MARK_ICONS } from './markIcons'

describe('the icon of an item in Yours and Review', () => {
  it('shows the tool that made a mark', () => {
    const expected: Record<Mark['kind'], unknown> = { stroke: Pen, ellipse: Circle }
    for (const kind of Object.keys(expected) as Mark['kind'][]) {
      expect(itemIcon({ type: 'mark', item: { kind } })).toBe(expected[kind])
      expect(MARK_ICONS[kind]).toBe(expected[kind])
    }
  })

  it('shows a speech square for a note and a question mark for a question', () => {
    expect(itemIcon({ type: 'note', item: { kind: 'note' } })).toBe(MessageSquare)
    expect(itemIcon({ type: 'note', item: { kind: 'question' } })).toBe(CircleHelp)
  })

  it('keeps the glyph of a moved end', () => {
    expect(itemIcon({ type: 'reconnect', item: {} })).toBe(Spline)
  })
})
