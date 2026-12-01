import { Circle, MessageSquare, MoveUpRight, Pen, Square, StickyNote, Type, type LucideIcon } from 'lucide-react'
import type { Mark } from '../layer/model'

/** The icon of the tool that made each kind of mark, in its detail view and in the Yours and Review lists. */
export const MARK_ICONS: Record<Mark['kind'], LucideIcon> = {
  stroke: Pen,
  rect: Square,
  ellipse: Circle,
  arrow: MoveUpRight,
  text: Type,
  sticky: StickyNote,
}

/** A note on a part or a line. The sticky note tool keeps `StickyNote`, so a note has its own icon. */
export const NOTE_ICON: LucideIcon = MessageSquare
