import type { SourceKind } from './schema'

/** A part the agent proposed and the user has not decided: it is planned, not built. */
export const isPlanned = (kind: SourceKind): boolean => kind === 'agent-proposal'
