import { Circle, MessageSquare, Pen, type LucideIcon } from 'lucide-react'
import type { Mark } from '../layer/model'

/** The icon of the tool that made each kind of mark, in its detail view and in the Yours and Review lists. */
export const MARK_ICONS: Record<Mark['kind'], LucideIcon> = {
  stroke: Pen,
  ellipse: Circle,
}

/** A note on a part or a line. */
export const NOTE_ICON: LucideIcon = MessageSquare
