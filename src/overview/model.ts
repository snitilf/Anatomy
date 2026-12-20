import type { Board, BoardPart } from '../board/schema'
import type { Layer } from '../layer/model'
import { partStates, type ItemState } from '../status/state'
import { must } from '../util/must.ts'

export interface PartRow {
  id: string
  label: string
  summary: string
  /** Assumptions, unknowns, and questions about the part. */
  open: number
  /** The user's notes on the part. */
  notes: number
  /** Where the notes on the part stand in the round trip: the state that wins among them. Absent when it has none. */
  state?: ItemState
  in: number
  out: number
  source: BoardPart['source']['kind']
}

export interface PartGroup {
  key: string
  label: string
  rows: PartRow[]
}

/** How many connections come in to each part and go out of it. */
function degrees(board: Board): Map<string, { in: number; out: number }> {
  const out = new Map<string, { in: number; out: number }>()
  const bump = (id: string, side: 'in' | 'out') => {
    const d = out.get(id) ?? { in: 0, out: 0 }
    d[side]++
    out.set(id, d)
  }
  for (const r of board.relationships) {
    bump(r.from, 'out')
    bump(r.to, 'in')
  }
  return out
}

/** The name of the parts with no group: `Ungrouped` beside groups, and `All parts` on a board that has none. */
export function ungroupedLabel(board: Pick<Board, 'groups'>): string {
  return board.groups.length > 0 ? 'Ungrouped' : 'All parts'
}

/** Every part as one row of the list, grouped in the board's order. Parts with no group come last under `ungroupedLabel`. */
export function partGroups(board: Board, layer: Layer): PartGroup[] {
  const flow = degrees(board)
  const states = partStates(board, layer)
  const open = new Map<string, number>()
  for (const i of board.items) if (i.about) open.set(i.about, (open.get(i.about) ?? 0) + 1)
  const notes = new Map<string, number>()
  for (const n of layer.notes) {
    if (n.target.type !== 'component') continue
    notes.set(n.target.id, (notes.get(n.target.id) ?? 0) + 1)
  }
  const row = (c: BoardPart): PartRow => ({
    id: c.id,
    label: c.label,
    summary: c.summary,
    open: open.get(c.id) ?? 0,
    notes: notes.get(c.id) ?? 0,
    ...(states.has(c.id) ? { state: must(states.get(c.id)).state } : {}),
    in: flow.get(c.id)?.in ?? 0,
    out: flow.get(c.id)?.out ?? 0,
    source: c.source.kind,
  })
  const known = new Set(board.groups.map((g) => g.id))
  const groups: PartGroup[] = board.groups.map((g) => ({
    key: g.id,
    label: g.label,
    rows: board.components.filter((c) => c.group === g.id).map(row),
  }))
  const other = board.components.filter((c) => c.group === undefined || !known.has(c.group)).map(row)
  if (other.length > 0) groups.push({ key: 'other', label: ungroupedLabel(board), rows: other })
  return groups.filter((g) => g.rows.length > 0)
}

/** A count with its noun. */
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The source icon shows on a part row only when the part is an undecided agent proposal. */
export function showRowSource(row: Pick<PartRow, 'source'>): boolean {
  return row.source === 'agent-proposal'
}

export interface RowSlots {
  open: number | undefined
  yours: { count: number; state: ItemState } | undefined
  source: boolean
}

/** Which of the two right-aligned slots and the undecided marker a part row shows. */
export function rowSlots(row: PartRow): RowSlots {
  return {
    open: row.open > 0 ? row.open : undefined,
    yours: row.notes > 0 && row.state ? { count: row.notes, state: row.state } : undefined,
    source: showRowSource(row),
  }
}

/** Show "Show more" on the goal only when at least one full line is hidden. */
export function isGoalClamped(scrollHeight: number, clientHeight: number, lineHeight: number): boolean {
  return lineHeight > 0 && scrollHeight - clientHeight >= lineHeight - 1
}

/** A walkthrough of Start here. */
export interface StartEntry {
  key: string
  /** The scenario id. */
  id: string
  title: string
  /** "5 steps". */
  meta: string
  /** What it is about, in one sentence, for the tooltip. */
  says: string
}

/** The first sentence of a text, for a tooltip. */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const end = /[.!?](?=\s+[\p{Lu}\p{N}"'(])/u.exec(flat)
  return end ? flat.slice(0, end.index + 1) : flat
}

export function startEntries(board: Board): StartEntry[] {
  return board.scenarios.map((s): StartEntry => ({
    key: `walk:${s.id}`,
    id: s.id,
    title: s.title,
    meta: plural(s.steps.length, 'step', 'steps'),
    says: firstSentence(s.summary ?? s.steps[0]?.caption ?? ''),
  }))
}
