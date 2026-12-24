import { MARK_WORDS } from '../layer/markWords'
import type { Mark } from '../layer/model'

/** Something of the user's layer that a delete removes. */
export type Deleted = { type: 'note' } | { type: 'question' } | { type: 'mark'; kind: Mark['kind'] }

const WORDS = { note: 'Note', question: 'Question' } as const

/** What the user calls it, such as `Circle` or `Note`. */
export const thingWord = (thing: Deleted): string => (thing.type === 'mark' ? MARK_WORDS[thing.kind] : WORDS[thing.type])

/** The toast for a delete, by any way of deleting: it names the kind, such as `Circle deleted` or `Note deleted`. */
export const deletedMessage = (thing: Deleted): string => `${thingWord(thing)} deleted`
