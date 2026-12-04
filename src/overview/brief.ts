import type { LucideIcon } from 'lucide-react'
import { ITEM_LABEL } from '../app/labels'
import { markerTarget, type MarkerTarget } from '../app/markerTarget'
import type { Selection } from '../app/state'
import type { Board } from '../board/schema'
import { endsOf } from '../inspector/flowRows'
import { shortDate } from '../inspector/names'
import type { YoursRow as SidebarYoursRow } from '../inspector/yoursRows'
import type { BoardDiff } from '../layer/diff'
import type { Layer } from '../layer/model'
import { findLesson } from '../lessons/catalog'
import { hasChanges, reviewCounts } from '../notes/review'
import { STATE_WORD, type ItemState } from '../status/state'
import { partGroups, plural, startHereLessons, type PartGroup } from './model'
import type { OverviewTab } from './memory'
import {
  changeCounts,
  changeLine,
  connectionRows,
  filterConnections,
  filterGroups,
  filterQuestions,
  partRowFlowText,
  questionGroups,
  responseLine,
  type Between,
  type PartFilter,
} from './pageModel'

/**
 * What the Overview page shows, as plain data: the sections of the document in reading order, what waits for the user, and the
 * rows each section lists. `briefBase` does the work that no filter changes, once for a board and a layer. `briefView` narrows it
 * with the filter and hands back the row objects it was given, so a row that stays is the same object and a memoized row is not
 * drawn again while the user types.
 */

/** The sections of the page, in reading order. */
export type SectionId = 'start' | 'parts' | 'connections' | 'open' | 'yours' | 'scope'

export const SECTION_IDS: readonly SectionId[] = ['start', 'parts', 'connections', 'open', 'yours', 'scope']

/** The section that a list is. */
export const sectionOfTab = (tab: OverviewTab): SectionId => (tab === 'questions' ? 'open' : tab)

/** What every row of the page that can be picked stands for. `key` is `part:<id>`, `conn:<id>`, `q:<id>` or `yours:<id>`. */
export interface RowRef {
  key: string
  /** What the app selects while the row is picked. */
  target: Selection
}

export interface PartItem extends RowRef {
  id: string
  type: 'component' | 'proposal'
  label: string
  summary: string
  groupKey: string
  /** 1 when the part has a lesson. The signal shows the glyph and no number. */
  lesson: number
  open: number
  yours: number
  yoursState?: ItemState
  /** The agent proposed it and the user has not decided. */
  planned: boolean
  /** Added or changed in the revision under review. */
  changed: boolean
  /** The user made the part. */
  isYours: boolean
  /** "3 in, 2 out", for a screen reader. */
  flowText: string
}

export interface GroupBlock {
  key: string
  label: string
  marker: MarkerTarget
  /** False when the board has no groups: the rows have no head. */
  head: boolean
  rows: PartItem[]
}

export interface ConnItem extends RowRef {
  id: string
  from: string
  to: string
  fromId: string
  toId: string
  label: string
  mine: boolean
  undecided: boolean
  changed: boolean
}

export interface QuestionItem extends RowRef {
  id: string
  kind: 'question' | 'unknown' | 'assumption'
  text: string
  about?: string
}

export interface QuestionBlock {
  key: string
  kind: QuestionItem['kind']
  /** "Questions", "Unknowns" or "Assumptions". */
  label: string
  rows: QuestionItem[]
}

export interface YoursItem extends RowRef {
  id: string
  icon: LucideIcon
  text: string
  where: string
  state: ItemState
  stateWord: string
  reason?: string
}

/** A walkthrough or a lesson of Start here. */
export interface StartEntry {
  key: string
  kind: 'walk' | 'lesson'
  /** The scenario id, or the lesson id. */
  id: string
  title: string
  /** "5 steps", or "on <part>". */
  meta: string
  /** What it is about, in one sentence, for the tooltip. */
  says: string
  partId?: string
}

/** One line of Needs you about the user's own items. */
export interface NeedLine {
  key: 'answers' | 'relinking' | 'outdated'
  state: ItemState
  text: string
  /** The title of the group of the Review tab that holds it. */
  group: string
}

export interface Needs {
  lines: NeedLine[]
  /** "Revision 4 answered 9 items: 5 adopted, 3 answered, 1 declined." */
  response: string | undefined
  /** Parts and connections the agent proposed that the user has not decided. */
  undecided: number
  /** Parts and connections that the revision under review changed. */
  changed: number
  /** The group of the Review tab that the pill opens, or nothing when the Review tab has nothing. */
  reviewGroup: string | undefined
  /** The Review tab has something to show. */
  review: boolean
}

export type SignalKind = 'lesson' | 'open' | 'yours'

export interface Counts {
  parts: number
  connections: number
  questions: number
  yours: number
}

export interface BriefBase {
  board: Board
  layer: Layer
  groups: GroupBlock[]
  hasGroups: boolean
  connections: ConnItem[]
  questions: QuestionBlock[]
  yours: YoursItem[]
  start: StartEntry[]
  needs: Needs
  unsent: number
  /** The signal columns that some part has, in order. A column that is empty on every row is not drawn. */
  signals: SignalKind[]
  facts: { revision: number; lastSent: string | undefined }
  scope: { covers: string[]; excludes: string[] }
  total: Counts
  /** The rows the filter does not touch, for what an open row lists about its part. */
  byPart: ReadonlyMap<string, { conns: ConnItem[]; questions: QuestionItem[]; yours: YoursItem[] }>
  /** The product's rows that these were made from, so the filter can keep their identity. */
  source: { flat: PartGroup[]; conns: ReturnType<typeof connectionRows>; qs: ReturnType<typeof questionGroups>; item: ReadonlyMap<unknown, unknown> }
}

export interface BriefFilter {
  query: string
  undecided: boolean
  between: Between | undefined
}

export interface BriefView {
  groups: GroupBlock[]
  connections: ConnItem[]
  questions: QuestionBlock[]
  yours: YoursItem[]
  shown: Counts
  /** A query, the undecided toggle or a pair narrows the lists. */
  filtered: boolean
}

export interface BriefInput {
  board: Board
  layer: Layer
  changes: BoardDiff | undefined
  lessons: ReadonlySet<string>
  /** The rows of Yours, as the sidebar builds them. */
  yours: readonly SidebarYoursRow[]
  unsent: number
}

/** The first sentence of a text, for a tooltip. */
export function firstSentence(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  const end = /[.!?](?=\s+[\p{Lu}\p{N}"'(])/u.exec(flat)
  return end ? flat.slice(0, end.index + 1) : flat
}

export function startEntries(board: Board): StartEntry[] {
  const walks = board.scenarios.map((s): StartEntry => ({
    key: `walk:${s.id}`,
    kind: 'walk',
    id: s.id,
    title: s.title,
    meta: plural(s.steps.length, 'step', 'steps'),
    says: firstSentence(s.summary ?? s.steps[0]?.caption ?? ''),
  }))
  const lessons = startHereLessons(board).map(({ part, lesson }): StartEntry => ({
    key: `lesson:${part.id}`,
    kind: 'lesson',
    id: lesson.id,
    title: lesson.title,
    meta: `on ${part.label}`,
    says: firstSentence(findLesson(lesson.id)?.summary ?? ''),
    partId: part.id,
  }))
  return [...walks, ...lessons]
}

export function needsOf(board: Board, layer: Layer, changes: BoardDiff | undefined): Needs {
  const counts = reviewCounts(board, layer, changes)
  const lines: NeedLine[] = []
  if (counts.answers > 0) lines.push({ key: 'answers', state: 'answered', text: `${plural(counts.answers, 'answer', 'answers')} to read`, group: 'Answers' })
  if (counts.relinking > 0)
    lines.push({
      key: 'relinking',
      state: 'relinking',
      text: `${counts.relinking} ${counts.relinking === 1 ? 'needs' : 'need'} relinking`,
      group: 'Needs relinking',
    })
  if (counts.outdated > 0) lines.push({ key: 'outdated', state: 'outdated', text: `${counts.outdated} possibly outdated`, group: 'Possibly outdated' })
  const reviewing = hasChanges(changes)
  const diff = changeCounts(changes)
  const undecided =
    board.components.filter((c) => c.source.kind === 'agent-proposal').length + board.relationships.filter((r) => r.source.kind === 'agent-proposal').length
  const sentence = reviewing ? changeLine(diff, board.revision) : undefined
  return {
    lines,
    response: responseLine(board, layer),
    undecided,
    changed: reviewing ? diff.parts + diff.connections : 0,
    reviewGroup: sentence ? `Changed in revision ${board.revision}` : lines[0]?.group,
    review: counts.total > 0,
  }
}

/** Whether anything is under Needs you. Without it the section is not drawn. */
export function isWaiting(needs: Needs, unsent: number): boolean {
  const answered = needs.lines.some((l) => l.key === 'answers')
  return needs.lines.length > 0 || needs.undecided > 0 || (needs.response !== undefined && !answered) || unsent > 0
}

const lower = (s: string) => s.trim().toLowerCase()

export function briefBase(input: BriefInput): BriefBase {
  const { board, layer, changes } = input
  const reviewing = hasChanges(changes)
  const changedParts = new Set(reviewing ? [...changes.added.components, ...changes.changed.components] : [])
  const changedLinks = new Set(reviewing ? [...changes.added.relationships, ...changes.changed.relationships] : [])
  const flat = partGroups(board, layer, input.lessons)
  const hasGroups = flat.some((g) => g.key !== 'other' && g.key !== 'yours')
  const item = new Map<unknown, unknown>()

  const part = (r: PartGroup['rows'][number], groupKey: string): PartItem => {
    const made: PartItem = {
      key: `part:${r.id}`,
      target: { type: r.type, id: r.id },
      id: r.id,
      type: r.type,
      label: r.label,
      summary: r.summary,
      groupKey,
      lesson: r.lesson ? 1 : 0,
      open: r.open,
      yours: r.notes,
      ...(r.state ? { yoursState: r.state } : {}),
      planned: r.type === 'component' && r.source === 'agent-proposal',
      changed: changedParts.has(r.id),
      isYours: r.type === 'proposal',
      flowText: partRowFlowText(r),
    }
    item.set(r, made)
    return made
  }
  const groupOf = (g: PartGroup): GroupBlock => ({
    key: g.key,
    label: g.label,
    marker: markerTarget(
      g,
      board.groups.findIndex((x) => x.id === g.key),
    ),
    head: hasGroups,
    rows: g.rows.map((r) => part(r, g.key)),
  })
  const groups = flat.map(groupOf)

  const ends = new Map<string, { from: string; to: string }>([
    ...board.relationships.map((r) => [r.id, endsOf(layer, r)] as const),
    ...layer.links.map((l) => [l.id, { from: l.from, to: l.to }] as const),
  ])
  const conns = connectionRows(board, layer)
  const connections = conns.map((r): ConnItem => {
    const made: ConnItem = {
      key: r.key,
      target: r.selection,
      id: r.id,
      from: r.from,
      to: r.to,
      fromId: ends.get(r.id)?.from ?? '',
      toId: ends.get(r.id)?.to ?? '',
      label: r.label,
      mine: r.mine,
      undecided: r.undecided,
      changed: !r.mine && changedLinks.has(r.id),
    }
    item.set(r, made)
    return made
  })

  const qs = questionGroups(board, layer)
  const questionItem =
    (g: (typeof qs)[number]) =>
    (r: (typeof qs)[number]['rows'][number]): QuestionItem => {
      const made: QuestionItem = {
        key: `q:${r.id}`,
        target: r.about?.selection ?? { type: 'board' },
        id: r.id,
        kind: g.kind,
        text: r.text,
        ...(r.about ? { about: r.about.label } : {}),
      }
      item.set(r, made)
      return made
    }
  const questions = qs.map((g): QuestionBlock => ({
    key: `questions:${g.kind}`,
    kind: g.kind,
    label: `${ITEM_LABEL[g.kind]}s`,
    rows: g.rows.map(questionItem(g)),
  }))

  const yours = input.yours.map((r): YoursItem => ({
    key: `yours:${r.key}`,
    target: r.select,
    id: r.key,
    icon: r.icon,
    text: r.text,
    where: r.where,
    state: r.state,
    stateWord: STATE_WORD[r.state],
    ...(r.reason ? { reason: r.reason } : {}),
  }))

  const byPart = new Map<string, { conns: ConnItem[]; questions: QuestionItem[]; yours: YoursItem[] }>()
  const at = (id: string) => {
    let entry = byPart.get(id)
    if (!entry) byPart.set(id, (entry = { conns: [], questions: [], yours: [] }))
    return entry
  }
  for (const c of connections) {
    if (c.fromId) at(c.fromId).conns.push(c)
    if (c.toId && c.toId !== c.fromId) at(c.toId).conns.push(c)
  }
  for (const g of questions) for (const q of g.rows) if (q.target.type === 'component') at(q.target.id).questions.push(q)
  for (const y of yours) if (y.target.type === 'component' || y.target.type === 'proposal') at(y.target.id).yours.push(y)

  const sum = (blocks: readonly { rows: readonly unknown[] }[]) => blocks.reduce((n, g) => n + g.rows.length, 0)
  const rows = flat.flatMap((g) => g.rows)
  const signals: SignalKind[] = []
  if (rows.some((r) => r.lesson)) signals.push('lesson')
  if (rows.some((r) => r.open > 0)) signals.push('open')
  if (rows.some((r) => r.notes > 0)) signals.push('yours')

  return {
    board,
    layer,
    groups: hasGroups || groups.length < 2 ? groups : mergeUngrouped(groups),
    hasGroups,
    connections,
    questions,
    yours,
    start: startEntries(board),
    needs: needsOf(board, layer, changes),
    unsent: input.unsent,
    signals,
    facts: { revision: board.revision, lastSent: layer.sent ? shortDate(layer.sent.at) : undefined },
    scope: { covers: board.scope.includes, excludes: board.scope.excludes },
    total: { parts: sum(groups), connections: connections.length, questions: sum(questions), yours: yours.length },
    byPart,
    source: { flat, conns, qs, item },
  }
}

/** No groups on the board: one flow of rows with no head, and the user's new parts after the board's. */
function mergeUngrouped(groups: GroupBlock[]): GroupBlock[] {
  const first = groups[0]
  if (!first) return groups
  return [{ key: 'other', label: 'All parts', marker: { form: 'ungrouped' }, head: false, rows: groups.flatMap((g) => g.rows) }]
}

const sum = (blocks: readonly { rows: readonly unknown[] }[]) => blocks.reduce((n, g) => n + g.rows.length, 0)

/** The lists that the filter keeps. Start here and the scope are not narrowed. */
export function briefView(base: BriefBase, filter: BriefFilter): BriefView {
  const q = lower(filter.query)
  const plain: PartFilter = { query: filter.query, mode: filter.undecided ? 'undecided' : 'all' }
  const filtered = q !== '' || filter.undecided || filter.between !== undefined
  if (!filtered) {
    return {
      groups: base.groups,
      connections: base.connections,
      questions: base.questions,
      yours: base.yours,
      shown: base.total,
      filtered,
    }
  }
  const { item } = base.source
  const mapped = <T>(rows: readonly unknown[]): T[] => rows.map((r) => item.get(r) as T)
  const kept = filterGroups(base.source.flat, plain)
  let groups: GroupBlock[] = kept.map((g) => {
    const whole = base.groups.find((x) => x.key === g.key) ?? base.groups[0]
    return { key: g.key, label: g.label, marker: whole?.marker ?? { form: 'ungrouped' }, head: whole?.head ?? true, rows: mapped<PartItem>(g.rows) }
  })
  if (!base.hasGroups && groups.length > 1) groups = mergeUngrouped(groups)
  const connections = mapped<ConnItem>(filterConnections(base.source.conns, plain, filter.between))
  const questions = filterQuestions(base.source.qs, filter.query).map((g): QuestionBlock => ({
    key: `questions:${g.kind}`,
    kind: g.kind,
    label: `${ITEM_LABEL[g.kind]}s`,
    rows: mapped<QuestionItem>(g.rows),
  }))
  const yours = q === '' ? base.yours : base.yours.filter((r) => `${r.text} ${r.where}`.toLowerCase().includes(q))
  return {
    groups,
    connections,
    questions,
    yours,
    shown: { parts: sum(groups), connections: connections.length, questions: sum(questions), yours: yours.length },
    filtered,
  }
}

/** One entry of the left list. */
export interface SectionEntry {
  id: SectionId
  label: string
  /** The number beside it, or nothing. */
  count: number | undefined
  /** The section is not on the page: nothing in it, or nothing the filter matches. */
  absent: boolean
}

/** The sections of the left list with their counts, which follow the filter. */
export function sectionEntries(base: BriefBase, view: BriefView): SectionEntry[] {
  const { shown, filtered } = view
  const scoped = base.scope.covers.length + base.scope.excludes.length > 0
  return [
    ...(base.start.length > 0 ? [{ id: 'start' as const, label: 'Start here', count: base.start.length, absent: false }] : []),
    { id: 'parts', label: 'Parts', count: shown.parts, absent: shown.parts === 0 && filtered },
    { id: 'connections', label: 'Connections', count: shown.connections, absent: shown.connections === 0 },
    { id: 'open', label: 'Open questions', count: shown.questions, absent: shown.questions === 0 },
    { id: 'yours', label: 'Yours', count: shown.yours, absent: shown.yours === 0 && filtered },
    ...(scoped ? [{ id: 'scope' as const, label: 'Scope', count: undefined, absent: false }] : []),
  ]
}

/** The row on the page that an outside selection stands for: a part, or a connection or a link. Anything else stands for no row. */
export function rowOfSelection(selection: Selection | undefined): string | null {
  if (!selection) return null
  if (selection.type === 'component' || selection.type === 'proposal') return `part:${selection.id}`
  if (selection.type === 'relationship' || selection.type === 'link') return `conn:${selection.id}`
  return null
}

/** A list is capped only when the limit hides at least two items: a link that hides one row is never shown. */
export const isCapped = (total: number, limit: number): boolean => total > limit + 1
