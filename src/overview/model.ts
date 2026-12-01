import { KIND_WORDS } from '../app/labels'
import type { Board, BoardItem, BoardPart } from '../board/schema'
import { clusterOf } from '../canvas/bundles'
import type { RowSelection } from './rowState'
import type { BoardDiff } from '../layer/diff'
import { endsOf } from '../inspector/flowRows'
import { partName } from '../inspector/names'
import type { Layer } from '../layer/model'
import { findLesson, type LessonEntry } from '../lessons/catalog'
import { partStates, type ItemState } from '../status/state'
import { must } from '../util/must.ts'

export interface PartRow {
  id: string
  type: 'component' | 'proposal'
  label: string
  summary: string
  lesson: boolean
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
  /** The user's own new parts, which carry no group. */
  yours: boolean
}

/** How many connections and links come in to each part and go out of it, with the user's moved ends applied. */
function degrees(board: Board, layer: Layer): Map<string, { in: number; out: number }> {
  const out = new Map<string, { in: number; out: number }>()
  const bump = (id: string, side: 'in' | 'out') => {
    const d = out.get(id) ?? { in: 0, out: 0 }
    d[side]++
    out.set(id, d)
  }
  for (const r of board.relationships) {
    const e = endsOf(layer, r)
    bump(e.from, 'out')
    bump(e.to, 'in')
  }
  for (const l of layer.links) {
    bump(l.from, 'out')
    bump(l.to, 'in')
  }
  return out
}

/** The name of the parts with no group: `Ungrouped` beside groups, and `All parts` on a board that has none. */
export function ungroupedLabel(board: Pick<Board, 'groups'>): string {
  return board.groups.length > 0 ? 'Ungrouped' : 'All parts'
}

/** Every part as one row of the list, grouped in the board's order. Parts with no group come last under `ungroupedLabel`. */
export function partGroups(board: Board, layer: Layer, lessons: ReadonlySet<string>): PartGroup[] {
  const flow = degrees(board, layer)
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
    type: 'component',
    label: c.label,
    summary: c.summary,
    lesson: c.lesson !== undefined && lessons.has(c.lesson),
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
    yours: false,
  }))
  const other = board.components.filter((c) => c.group === undefined || !known.has(c.group)).map(row)
  if (other.length > 0) groups.push({ key: 'other', label: ungroupedLabel(board), rows: other, yours: false })
  const proposed = layer.proposals.map<PartRow>((p) => ({
    id: p.id,
    type: 'proposal',
    label: p.label,
    summary: p.summary,
    lesson: false,
    open: 0,
    notes: 0,
    in: flow.get(p.id)?.in ?? 0,
    out: flow.get(p.id)?.out ?? 0,
    source: 'user-stated',
  }))
  if (proposed.length > 0) groups.push({ key: 'yours', label: 'New parts', rows: proposed, yours: true })
  return groups.filter((g) => g.rows.length > 0)
}

export type PartFilter = { query: string; mode: 'all' | 'undecided' }

/** The rows a filter keeps. A group with none left drops out. */
export function filterGroups(groups: readonly PartGroup[], filter: PartFilter): PartGroup[] {
  const q = filter.query.trim().toLowerCase()
  if (q === '' && filter.mode === 'all') return [...groups]
  return groups
    .map((g) => ({
      ...g,
      rows: g.rows.filter((r) => {
        if (filter.mode === 'undecided' && r.source !== 'agent-proposal') return false
        return q === '' || r.label.toLowerCase().includes(q) || r.summary.toLowerCase().includes(q) || g.label.toLowerCase().includes(q)
      }),
    }))
    .filter((g) => g.rows.length > 0)
}

export interface ChangeCounts {
  parts: number
  connections: number
  boardChanged: boolean
}

export function changeCounts(diff: BoardDiff | undefined): ChangeCounts {
  if (!diff) return { parts: 0, connections: 0, boardChanged: false }
  const all = [diff.added, diff.removed, diff.changed]
  return {
    parts: all.reduce((n, c) => n + c.components.length, 0),
    connections: all.reduce((n, c) => n + c.relationships.length, 0),
    boardChanged: diff.boardChanged,
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** "6 parts and 3 connections changed in revision 4". */
export function changeLine(counts: ChangeCounts, revision: number): string | undefined {
  const bits = [
    counts.parts > 0 ? plural(counts.parts, 'part', 'parts') : '',
    counts.connections > 0 ? plural(counts.connections, 'connection', 'connections') : '',
  ].filter(Boolean)
  if (bits.length > 0) return `${bits.join(' and ')} changed in revision ${revision}`
  return counts.boardChanged ? `Title, goal, or scope changed in revision ${revision}` : undefined
}

/** "Revision 4 answered 9 items: 5 adopted, 3 answered, 1 declined." Only for the answers to the last send. */
export function responseLine(board: Board, layer: Layer): string | undefined {
  const responses = board.responses
  if (!responses || responses.items.length === 0 || layer.sent?.feedbackId !== responses.respondsTo) return undefined
  const by = (status: string) => responses.items.filter((r) => r.status === status).length
  const parts = (['adopted', 'answered', 'declined'] as const).filter((s) => by(s) > 0).map((s) => `${by(s)} ${s}`)
  return `Revision ${board.revision} answered ${plural(responses.items.length, 'item', 'items')}: ${parts.join(', ')}.`
}

/** The source icon shows on a part row only when the part is an undecided agent proposal. */
export function showRowSource(row: Pick<PartRow, 'type' | 'source'>): boolean {
  return row.type === 'component' && row.source === 'agent-proposal'
}

export interface RowSlots {
  lesson: boolean
  open: number | undefined
  yours: { count: number; state: ItemState } | undefined
  source: boolean
}

/** Which of the three right-aligned slots and the undecided marker a part row shows. */
export function rowSlots(row: PartRow): RowSlots {
  return {
    lesson: row.lesson,
    open: row.open > 0 ? row.open : undefined,
    yours: row.notes > 0 && row.state ? { count: row.notes, state: row.state } : undefined,
    source: showRowSource(row),
  }
}

/** Flow counts moved off the desktop row into its accessible name and tooltip. */
export function partRowFlowText(row: Pick<PartRow, 'in' | 'out'>): string {
  return row.in + row.out > 0 ? `${row.in} in, ${row.out} out` : ''
}

export interface QuestionRow {
  id: string
  text: string
  /** The part or connection the item is about, as the map can open it. Absent when it is about the whole board. */
  about?: { label: string; selection: { type: 'component' | 'relationship'; id: string } }
}

export interface QuestionGroup {
  kind: BoardItem['kind']
  rows: QuestionRow[]
}

const QUESTION_ORDER = ['question', 'unknown', 'assumption'] as const

/** Every open item of the board by kind, each with what it is about. A connection is named by its two ends. */
export function questionGroups(board: Board, layer: Layer): QuestionGroup[] {
  const about = (id: string): QuestionRow['about'] => {
    const part = board.components.find((c) => c.id === id)
    if (part) return { label: part.label, selection: { type: 'component', id } }
    const r = board.relationships.find((x) => x.id === id)
    if (!r) return undefined
    const now = endsOf(layer, r)
    const name = (end: string) => partName(board, end, layer.proposals) ?? end
    return { label: `${name(now.from)} to ${name(now.to)}`, selection: { type: 'relationship', id } }
  }
  return QUESTION_ORDER.map((kind) => ({
    kind,
    rows: board.items
      .filter((i) => i.kind === kind)
      .map((i): QuestionRow => {
        const target = i.about === undefined ? undefined : about(i.about)
        return { id: i.id, text: i.text, ...(target ? { about: target } : {}) }
      }),
  })).filter((g) => g.rows.length > 0)
}

export interface ConnectionRow {
  id: string
  key: string
  from: string
  to: string
  /** The ends as the map bundles them: a group, or a part with no group. */
  ends: readonly [string, string]
  label: string
  kind: string
  mine: boolean
  /** The agent proposed it and the user has not decided. */
  undecided: boolean
  selection: RowSelection
}

/** Two bundle ends, as `bundleGroups` names them. A connection between these two groups or parts is in the pair. */
export interface Between {
  a: string
  b: string
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Every connection of the board, then the links the user drew, one row each, with its ends as they are now. */
export function connectionRows(board: Board, layer: Layer): ConnectionRow[] {
  const name = (id: string) => partName(board, id, layer.proposals) ?? id
  const clusters = clusterOf(board, layer.proposals)
  const end = (id: string) => clusters.get(id) ?? id
  return [
    ...board.relationships.map((r): ConnectionRow => {
      const now = endsOf(layer, r)
      return {
        id: r.id,
        key: `conn:${r.id}`,
        from: name(now.from),
        to: name(now.to),
        ends: [end(now.from), end(now.to)],
        label: r.label,
        kind: sentence(KIND_WORDS[r.kind]),
        mine: false,
        undecided: r.source.kind === 'agent-proposal',
        selection: { type: 'relationship', id: r.id },
      }
    }),
    ...layer.links.map((l): ConnectionRow => ({
      id: l.id,
      key: `conn:${l.id}`,
      from: name(l.from),
      to: name(l.to),
      ends: [end(l.from), end(l.to)],
      label: l.label || 'Link',
      kind: 'Your link',
      mine: true,
      undecided: false,
      selection: { type: 'link', id: l.id },
    })),
  ]
}

export function filterConnections(rows: readonly ConnectionRow[], filter: PartFilter, between?: Between): ConnectionRow[] {
  const q = filter.query.trim().toLowerCase()
  return rows.filter((r) => {
    if (filter.mode === 'undecided' && !r.undecided) return false
    if (between) {
      const [x, y] = r.ends
      if (!((x === between.a && y === between.b) || (x === between.b && y === between.a))) return false
    }
    return q === '' || [r.from, r.to, r.label, r.kind].join(' ').toLowerCase().includes(q)
  })
}

/** The groups with the rows that hold the query in their text or in the name of what they are about. */
export function filterQuestions(groups: readonly QuestionGroup[], query: string): QuestionGroup[] {
  const q = query.trim().toLowerCase()
  if (q === '') return [...groups]
  return groups
    .map((g) => ({ ...g, rows: g.rows.filter((r) => `${r.text} ${r.about?.label ?? ''}`.toLowerCase().includes(q)) }))
    .filter((g) => g.rows.length > 0)
}

/** What each tab shows now: the rows left by the one filter (D226), so a tab with no match counts 0 before it is opened. */
export function tabCounts(
  parts: readonly PartGroup[],
  connections: readonly ConnectionRow[],
  questions: readonly QuestionGroup[],
  filter: PartFilter,
  between?: Between,
): { parts: number; connections: number; questions: number } {
  const sum = (groups: readonly { rows: readonly unknown[] }[]) => groups.reduce((n, g) => n + g.rows.length, 0)
  return {
    parts: sum(filterGroups(parts, filter)),
    connections: filterConnections(connections, filter, between).length,
    questions: sum(filterQuestions(questions, filter.query)),
  }
}

/** Show "Show more" on the goal only when at least one full line is hidden. */
export function isGoalClamped(scrollHeight: number, clientHeight: number, lineHeight: number): boolean {
  return lineHeight > 0 && scrollHeight - clientHeight >= lineHeight - 1
}

export interface StartHereLesson {
  part: BoardPart
  lesson: LessonEntry
}

/** Parts on the board that carry a known built-in lesson. */
export function startHereLessons(board: Board): StartHereLesson[] {
  return board.components.flatMap((part) => {
    const lesson = part.lesson ? findLesson(part.lesson) : undefined
    return lesson ? [{ part, lesson }] : []
  })
}

/** Total walkthroughs and lessons in Start here. */
export function startHereCount(board: Board): number {
  return board.scenarios.length + startHereLessons(board).length
}

export { plural }
