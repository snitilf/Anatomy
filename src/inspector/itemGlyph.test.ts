import { Circle, CircleHelp, Link2, MessageSquare, MoveUpRight, Pen, Spline, Square, SquarePlus, StickyNote, Type } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import type { Mark, UserItem } from '../layer/model'
import { itemIcon } from './itemGlyph'
import { MARK_ICONS } from './markIcons'

const of = <T extends UserItem>(entry: Pick<T, 'type'> & { item: Record<string, unknown> }) => entry as unknown as UserItem

describe('the icon of an item in Yours and Review', () => {
  it('shows the tool that made a mark', () => {
    const expected: Record<Mark['kind'], unknown> = { stroke: Pen, rect: Square, ellipse: Circle, arrow: MoveUpRight, text: Type, sticky: StickyNote }
    for (const kind of Object.keys(expected) as Mark['kind'][]) {
      expect(itemIcon(of({ type: 'mark', item: { kind } }))).toBe(expected[kind])
      expect(MARK_ICONS[kind]).toBe(expected[kind])
    }
  })

  it('shows a speech square for a note and a question mark for a question', () => {
    expect(itemIcon(of({ type: 'note', item: { kind: 'note' } }))).toBe(MessageSquare)
    expect(itemIcon(of({ type: 'note', item: { kind: 'question' } }))).toBe(CircleHelp)
  })

  it('keeps the glyph of a link, a new part and a moved end', () => {
    expect(itemIcon(of({ type: 'link', item: {} }))).toBe(Link2)
    expect(itemIcon(of({ type: 'proposal', item: {} }))).toBe(SquarePlus)
    expect(itemIcon(of({ type: 'reconnect', item: {} }))).toBe(Spline)
  })
})
