import type { RelationshipKind, SourceKind } from '../board/schema'

/** Where something comes from, in a few words. */
export const SOURCE_LABEL: Record<SourceKind, string> = {
  'agent-explanation': 'Agent explanation',
  'agent-proposal': 'Proposal, not decided',
  'documented-intent': 'From a written plan',
  'user-stated': 'You said this',
}

/** One plain sentence about how far to trust a source. */
export const SOURCE_MEANING: Record<SourceKind, string> = {
  'agent-explanation': 'Your agent describes this as it understands it.',
  'agent-proposal': 'Your agent suggests this.',
  'documented-intent': 'A written plan or spec says this.',
  'user-stated': 'You told your agent this.',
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

/** What the kinds of items mean, for the words that carry one. A question needs none. */
export const ITEM_MEANING = { assumption: 'Taken as true, not checked.', unknown: 'Nobody knows this yet.' } as const
