import { Question } from '../icons/icons'
import type { IconComponent } from '../icons/Icon'
import type { Mark, Note } from '../layer/model'
import { MARK_ICONS, NOTE_ICON } from './markIcons'

/** What the glyph of an item reads: the type, and the kind of a note or a mark. A `UserItem` fits. */
type ItemWithGlyph = { type: 'note'; item: Pick<Note, 'kind'> } | { type: 'mark'; item: Pick<Mark, 'kind'> }

/** The glyph of the kind of item the user made, the same in Yours and in Review, so an item is told apart by its shape. */
export function itemIcon(entry: ItemWithGlyph): IconComponent {
  switch (entry.type) {
    case 'note':
      return entry.item.kind === 'note' ? NOTE_ICON : Question
    case 'mark':
      return MARK_ICONS[entry.item.kind]
  }
}
