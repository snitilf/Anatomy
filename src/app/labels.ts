import type { RelationshipKind, SourceKind } from '../board/schema'

/** Where something comes from, in a few words. */
export const SOURCE_LABEL: Record<SourceKind, string> = {
  'agent-explanation': 'Agent explanation',
  'agent-proposal': 'Agent proposal',
  'documented-intent': 'From a document',
  'user-stated': 'You said this',
}

/** The kind, as words that fit between two part names. */
export const KIND_WORDS: Record<RelationshipKind, string> = {
  calls: 'calls',
  'sends-data-to': 'sends data to',
  'stores-in': 'stores data in',
  'reads-from': 'reads data from',
  'depends-on': 'depends on',
  triggers: 'triggers',
  unknown: 'Meaning unknown',
}

export const ITEM_LABEL = { assumption: 'Assumption', unknown: 'Unknown', question: 'Question' } as const

/** What an assumption means. The other kinds say it themselves. */
export const ASSUMPTION_MEANING = 'Taken as true, not checked.'
