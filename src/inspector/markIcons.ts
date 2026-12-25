import { Chat, Circle, PencilSimple } from '../icons/icons'
import type { IconComponent } from '../icons/Icon'
import type { Mark } from '../layer/model'

/** The icon of the tool that made each kind of mark, in its detail view and in the drafts on the page of the notes. */
export const MARK_ICONS: Record<Mark['kind'], IconComponent> = {
  stroke: PencilSimple,
  ellipse: Circle,
}

/** A note on a part or a line. */
export const NOTE_ICON: IconComponent = Chat
