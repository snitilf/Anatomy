import type { Board, BoardItem, BoardPart } from '../board/schema'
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

/** Every part as one row of the list, grouped in the board's order. Parts with no group come last under Other. */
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
  if (other.length > 0) groups.push({ key: 'other', label: board.groups.length > 0 ? 'Other' : 'All parts', rows: other, yours: false })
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

export interface MetaItem {
  section: 'parts' | 'between' | 'questions'
  text: string
}

/** One quiet line under the goal: parts (and groups when present), connections, and open questions. */
export function boardMeta(counts: { parts: number; groups: number; connections: number; questions: number }): MetaItem[] {
  const items: MetaItem[] = [
    {
      section: 'parts',
      text:
        counts.groups > 0 ? `${plural(counts.parts, 'part', 'parts')} in ${plural(counts.groups, 'group', 'groups')}` : plural(counts.parts, 'part', 'parts'),
    },
  ]
  if (counts.connections > 0) items.push({ section: 'between', text: plural(counts.connections, 'connection', 'connections') })
  if (counts.questions > 0) items.push({ section: 'questions', text: plural(counts.questions, 'open question', 'open questions') })
  return items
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

export interface ScopeSlice<T = string> {
  items: readonly T[]
  moreLabel: string | undefined
}

/** Caps a list (the scope, the open questions of one kind) to `limit` items unless expanded, with a "Show all N" or "Show less" label. */
export function scopeSlice<T>(items: readonly T[], limit: number, expanded: boolean): ScopeSlice<T> {
  if (expanded || items.length <= limit) {
    return { items, moreLabel: items.length > limit ? 'Show less' : undefined }
  }
  return { items: items.slice(0, limit), moreLabel: `Show all ${items.length}` }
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
