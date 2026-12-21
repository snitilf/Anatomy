import type { Board, SourceKind } from './schema'

/** A part the agent proposed and the user has not decided: it is planned, not built. */
export const isPlanned = (kind: SourceKind): boolean => kind === 'agent-proposal'

/** The connections that are planned: ones the agent proposed, and ones with a planned part at either end. */
export function plannedConnections(board: Board): Set<string> {
  const parts = new Set(board.components.filter((c) => isPlanned(c.source.kind)).map((c) => c.id))
  return new Set(board.relationships.filter((r) => isPlanned(r.source.kind) || parts.has(r.from) || parts.has(r.to)).map((r) => r.id))
}
