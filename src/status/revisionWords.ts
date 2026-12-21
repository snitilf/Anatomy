export type MarkKind = 'new' | 'changed' | 'removed'

/** The word of each kind, for the bead of a revision (`RevisionMark`), a list of changes, and a name tag in the far view. */
export const REVISION_WORDS: Record<MarkKind, string> = { new: 'New', changed: 'Changed', removed: 'Removed' }
