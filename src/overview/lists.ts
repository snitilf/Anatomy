import { markerTarget, type MarkerTarget } from '../app/markerTarget'
import type { OverviewView } from '../app/ui'
import type { Board, BoardItem, Source } from '../board/schema'
import { partName } from '../inspector/names'

/** The views of the Overview, in the order of the list on its left. */
export const OVERVIEW_VIEWS: readonly { id: OverviewView; label: string }[] = [
  { id: 'goal', label: 'Goal' },
  { id: 'scope', label: 'On this board' },
  { id: 'walks', label: 'Walkthroughs' },
  { id: 'open', label: 'Open items' },
  { id: 'refs', label: 'References' },
]

/** What a part or a connection is called where the page names it: a connection by its two ends. */
export function aboutName(board: Board, id: string): string | undefined {
  const part = partName(board, id)
  if (part !== undefined) return part
  const link = board.relationships.find((r) => r.id === id)
  return link && `${partName(board, link.from) ?? link.from} to ${partName(board, link.to) ?? link.to}`
}

/** A block of "What it is made of": a group with its parts, or the parts that are in no group. */
export interface Block {
  key: string
  /** The group's name. The parts of a board with no groups have none. */
  name?: string
  description?: string
  marker?: MarkerTarget
  parts: { id: string; label: string }[]
}

/** The groups of the board in their order, each with its parts, and then the parts that are in no group. */
export function madeOf(board: Board): Block[] {
  const blocks: Block[] = board.groups.map((g, place) => ({
    key: g.id,
    name: g.label,
    ...(g.description === undefined ? {} : { description: g.description }),
    marker: markerTarget({ key: g.id }, place),
    parts: board.components.filter((c) => c.group === g.id),
  }))
  const grouped = new Set(blocks.flatMap((b) => b.parts))
  const parts = board.components.filter((c) => !grouped.has(c))
  if (blocks.length === 0) return [{ key: 'parts', parts }]
  if (parts.length > 0) blocks.push({ key: 'no-group', name: 'Not in a group', marker: { form: 'ungrouped' }, parts })
  return blocks
}

/** The items about one thing, or the ones about nothing the board has. */
export interface OpenGroup {
  /** The part or connection, or `board` for the items that are about the whole board or about something that is gone. */
  key: string
  name: string
  /** The part or connection that the name shows on the map, when there is one. */
  target?: { type: 'component' | 'relationship'; id: string }
  /** The marker of the part's group. */
  marker?: MarkerTarget
  items: BoardItem[]
}

/** Every item of the board once, grouped by what it is about: parts first in the order of the board, then connections, then the rest. */
export function openGroups(board: Board): OpenGroup[] {
  const by = new Map<string, BoardItem[]>()
  for (const item of board.items) by.set(item.about ?? '', [...(by.get(item.about ?? '') ?? []), item])
  const groups: OpenGroup[] = []
  for (const c of board.components) {
    const items = by.get(c.id)
    if (items)
      groups.push({
        key: c.id,
        name: c.label,
        target: { type: 'component', id: c.id },
        marker: markerTarget(
          { key: c.group ?? '' },
          board.groups.findIndex((g) => g.id === c.group),
        ),
        items,
      })
  }
  for (const r of board.relationships) {
    const items = by.get(r.id)
    if (items) groups.push({ key: r.id, name: aboutName(board, r.id) ?? r.id, target: { type: 'relationship', id: r.id }, items })
  }
  const known = new Set(groups.map((g) => g.key))
  const rest = board.items.filter((i) => !known.has(i.about ?? ''))
  if (rest.length > 0) groups.push({ key: 'board', name: 'The whole board', items: rest })
  return groups
}

/** A reference with every part and connection that cites it. */
export interface RefEntry {
  /** The path when there is one, else the label. */
  key: string
  label: string
  path?: string
  note?: string
  citedBy: { type: 'component' | 'relationship'; id: string; name: string }[]
}

type Reference = Source['references'][number]

const refKey = (r: Reference) => r.path ?? r.label

/** Every reference of every part and connection once, in the order the board first names it. */
export function refEntries(board: Board): RefEntry[] {
  const entries = new Map<string, RefEntry>()
  const cite = (type: 'component' | 'relationship', id: string, name: string, references: readonly Reference[]) => {
    for (const r of references) {
      let entry = entries.get(refKey(r))
      if (!entry) {
        entry = { key: refKey(r), label: r.label, ...(r.path ? { path: r.path } : {}), ...(r.note ? { note: r.note } : {}), citedBy: [] }
        entries.set(entry.key, entry)
      }
      if (!entry.note && r.note) entry.note = r.note
      if (!entry.citedBy.some((c) => c.id === id)) entry.citedBy.push({ type, id, name })
    }
  }
  for (const c of board.components) cite('component', c.id, c.label, c.source.references)
  for (const r of board.relationships) cite('relationship', r.id, aboutName(board, r.id) ?? r.id, r.source.references)
  return [...entries.values()]
}

/** The number beside each view in the list. The goal and the scope have none. */
export function viewCounts(board: Board): Partial<Record<OverviewView, number>> {
  return { walks: board.scenarios.length, open: board.items.length, refs: refEntries(board).length }
}

/** What the panel says of a part or a connection: its own open items and the distinct references it cites. */
export function ownCounts(board: Board, id: string): { open: number; refs: number } {
  const own = board.components.find((c) => c.id === id) ?? board.relationships.find((r) => r.id === id)
  return {
    open: board.items.filter((i) => i.about === id).length,
    refs: new Set(own?.source.references.map(refKey)).size,
  }
}
