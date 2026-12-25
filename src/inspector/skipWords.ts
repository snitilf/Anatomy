import type { SkipReason } from '../feedback/types'
import { STATE_WORD } from '../status/state'

/** What a mark that a send leaves out still needs. */
export const SKIP_WORDS: Record<SkipReason, string> = {
  'touches-nothing': STATE_WORD.skipped,
  'no-start': 'Start it on a part',
  'no-end': 'Point it at a part',
  'no-ends': 'Put both ends on parts',
  'one-part': 'Point it at another part',
  'end-gone': 'Its part is gone',
}
