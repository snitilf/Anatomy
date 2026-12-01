import { MARK_WORDS } from '../layer/markWords'
import type { Mark } from '../layer/model'

/** Something of the user's layer that a delete removes. */
export type Deleted = { type: 'link' } | { type: 'proposal' } | { type: 'note' } | { type: 'question' } | { type: 'mark'; kind: Mark['kind'] }

/** The toast for a delete, by any way of deleting: it names the kind, such as `Rectangle deleted` or `Link deleted`. */
export function deletedMessage(thing: Deleted): string {
  switch (thing.type) {
    case 'link':
      return 'Link deleted'
    case 'proposal':
      return 'Part deleted'
    case 'note':
      return 'Note deleted'
    case 'question':
      return 'Question deleted'
    case 'mark':
      return `${MARK_WORDS[thing.kind]} deleted`
  }
}
