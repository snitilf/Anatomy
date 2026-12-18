import { CircleHelp, Spline, type LucideIcon } from 'lucide-react'
import type { Mark, Note } from '../layer/model'
import { MARK_ICONS, NOTE_ICON } from './markIcons'

/** What the glyph of an item reads: the type, and the kind of a note or a mark. A `UserItem` fits. */
type ItemWithGlyph = { type: 'note'; item: Pick<Note, 'kind'> } | { type: 'mark'; item: Pick<Mark, 'kind'> } | { type: 'reconnect'; item: object }

/** The glyph of the kind of item the user made, the same in Yours and in Review, so an item is told apart by its shape. */
export function itemIcon(entry: ItemWithGlyph): LucideIcon {
  switch (entry.type) {
    case 'note':
      return entry.item.kind === 'note' ? NOTE_ICON : CircleHelp
    case 'mark':
      return MARK_ICONS[entry.item.kind]
    case 'reconnect':
      return Spline
  }
}
