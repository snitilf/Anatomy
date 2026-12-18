import type { Board } from '../board/schema'
import type { Layer } from '../layer/model'

export type Side = 'in' | 'out'

/** One thing that flows into or out of a part. */
export interface FlowRow {
  key: string
  /** What flows: the connection's label, or a board input or output. */
  what: string
  /** The connection the row selects. Plain text rows have none. */
  select?: { type: 'relationship'; id: string }
  /** The edge on the map that the row emphasizes. */
  edge?: string
  /** The part at the other end. */
  part?: string
  /** The part the user moved this end away from. */
  was?: string
  /** The user moved one of its ends. */
  yours?: 'moved'
}

/** One connection row in the unified Connections section, with its direction. */
export interface ConnectionRow extends FlowRow {
  part: string
  side: Side
}

/** Where a connection's ends are now, after the user's edits. */
export function endsOf(layer: Pick<Layer, 'reconnects'> | undefined, r: { id: string; from: string; to: string }) {
  const edit = layer?.reconnects.find((e) => e.relationshipId === r.id)
  return { from: edit?.from ?? r.from, to: edit?.to ?? r.to, edit }
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The rows of the flow block for one part: connections first, then the board's inputs or outputs. */
export function flowRows(board: Board, layer: Pick<Layer, 'reconnects'> | undefined, partId: string): Record<Side, FlowRow[]> {
  const rows: Record<Side, FlowRow[]> = { in: [], out: [] }
  for (const r of board.relationships) {
    const now = endsOf(layer, r)
    const select = { type: 'relationship' as const, id: r.id }
    const base = { what: r.label, select, edge: r.id }
    if (now.from === partId || r.from === partId) {
      const movedHere = now.from === partId
      rows.out.push({
        key: `r-${r.id}-out`,
        ...base,
        part: movedHere ? now.to : now.from,
        ...(movedHere ? (now.to !== r.to ? { was: r.to, yours: 'moved' as const } : {}) : { was: partId, yours: 'moved' as const }),
      })
    }
    if (now.to === partId || r.to === partId) {
      const movedHere = now.to === partId
      rows.in.push({
        key: `r-${r.id}-in`,
        ...base,
        part: movedHere ? now.from : now.to,
        ...(movedHere ? (now.from !== r.from ? { was: r.from, yours: 'moved' as const } : {}) : { was: partId, yours: 'moved' as const }),
      })
    }
  }
  const component = board.components.find((c) => c.id === partId)
  // A plain input or output that a connection already names is the same thing said twice, so only the connection shows.
  const covered = (side: Side, text: string) => rows[side].some((row) => row.select && same(row.what, text))
  component?.inputs.forEach((text, i) => covered('in', text) || rows.in.push({ key: `input-${i}`, what: text }))
  component?.outputs.forEach((text, i) => covered('out', text) || rows.out.push({ key: `output-${i}`, what: text }))
  return rows
}

/** Incoming and outgoing connections as one list, incoming first, each with its direction. Plain inputs and outputs stay out. */
export function connectionRows(board: Board, layer: Pick<Layer, 'reconnects'> | undefined, partId: string): ConnectionRow[] {
  const rows = flowRows(board, layer, partId)
  const tagged = (side: Side): ConnectionRow[] =>
    rows[side].filter((row): row is FlowRow & { part: string } => row.part !== undefined).map((row) => ({ ...row, side }))
  return [...tagged('in'), ...tagged('out')]
}
