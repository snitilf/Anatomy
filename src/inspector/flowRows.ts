import type { Board } from '../board/schema'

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
}

/** One connection row in the unified Connections section, with its direction. */
export interface ConnectionRow extends FlowRow {
  part: string
  side: Side
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The rows of the flow block for one part: connections first, then the board's inputs or outputs. */
export function flowRows(board: Board, partId: string): Record<Side, FlowRow[]> {
  const rows: Record<Side, FlowRow[]> = { in: [], out: [] }
  for (const r of board.relationships) {
    const base = { what: r.label, select: { type: 'relationship' as const, id: r.id }, edge: r.id }
    if (r.from === partId) rows.out.push({ key: `r-${r.id}-out`, ...base, part: r.to })
    if (r.to === partId) rows.in.push({ key: `r-${r.id}-in`, ...base, part: r.from })
  }
  const component = board.components.find((c) => c.id === partId)
  // A plain input or output that a connection already names is the same thing said twice, so only the connection shows.
  const covered = (side: Side, text: string) => rows[side].some((row) => row.select && same(row.what, text))
  component?.inputs.forEach((text, i) => covered('in', text) || rows.in.push({ key: `input-${i}`, what: text }))
  component?.outputs.forEach((text, i) => covered('out', text) || rows.out.push({ key: `output-${i}`, what: text }))
  return rows
}

/** Incoming and outgoing connections as one list, incoming first, each with its direction. Plain inputs and outputs stay out. */
export function connectionRows(board: Board, partId: string): ConnectionRow[] {
  const rows = flowRows(board, partId)
  const tagged = (side: Side): ConnectionRow[] =>
    rows[side].filter((row): row is FlowRow & { part: string } => row.part !== undefined).map((row) => ({ ...row, side }))
  return [...tagged('in'), ...tagged('out')]
}
