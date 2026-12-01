import { CircleHelp, Link2, SquarePlus, Spline, type LucideIcon } from 'lucide-react'
import type { UserItem } from '../layer/model'
import { MARK_ICONS, NOTE_ICON } from './markIcons'

/** The glyph of the kind of item the user made, the same in Yours and in Review, so an item is told apart by its shape. */
export function itemIcon(entry: UserItem): LucideIcon {
  switch (entry.type) {
    case 'note':
      return entry.item.kind === 'note' ? NOTE_ICON : CircleHelp
    case 'link':
      return Link2
    case 'proposal':
      return SquarePlus
    case 'mark':
      return MARK_ICONS[entry.item.kind]
    case 'reconnect':
      return Spline
  }
}
