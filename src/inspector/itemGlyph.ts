import { CircleHelp, Link2, Shapes, SquarePlus, Spline, StickyNote, type LucideIcon } from 'lucide-react'
import type { UserItem } from '../layer/model'

/** The glyph of the kind of item the user made, the same in Yours and in Review, so an item is told apart by its shape. */
export function itemIcon(entry: UserItem): LucideIcon {
  switch (entry.type) {
    case 'note':
      return entry.item.kind === 'note' ? StickyNote : CircleHelp
    case 'link':
      return Link2
    case 'proposal':
      return SquarePlus
    case 'mark':
      return Shapes
    case 'reconnect':
      return Spline
  }
}
