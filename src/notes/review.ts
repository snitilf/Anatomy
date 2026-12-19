import type { Board } from '../board/schema'
import type { Selection } from '../app/state'
import type { BoardDiff } from '../layer/diff'
import { userItemsOf, type ArchiveEntry, type UserItem, type Layer, type Note, type Target } from '../layer/model'
import { summarizeLayer } from '../layer/status'
import { must } from '../util/must.ts'

/** Items this revision adopted and the app archived. They show with the answers until the next revision. */
export function adoptedNow(board: Board, layer: Layer): ArchiveEntry[] {
  const responses = board.responses
  if (!responses) return []
  const ids = new Set(responses.items.filter((r) => r.status === 'adopted').map((r) => r.feedbackId))
  return layer.archive.filter((e) => e.response.status === 'adopted' && e.response.respondsTo === responses.respondsTo && ids.has(e.item.id))
}

/** What a note's target selects on the map. A step is not something the map selects: it is played. */
export function selectionOfTarget(target: Target): Selection {
  return target.type === 'board' || target.type === 'step' ? { type: 'board' } : { type: target.type, id: target.id }
}

/** Where an item sits, so a press on it selects that on the map. */
export function selectionOf(entry: UserItem): Selection {
  switch (entry.type) {
    case 'note':
      return selectionOfTarget(entry.item.target)
    default:
      return { type: entry.type, id: entry.item.id }
  }
}

/** Whether two selections point at the same thing. An item never selects a bundle, so the ids settle it. */
export const sameSelection = (a: Selection | undefined, b: Selection): boolean =>
  a !== undefined && a.type === b.type && (a.type === 'board' || a.id === (b as { id: string }).id)

/** The items whose answers still wait for a decision: answered, and not kept. */
export function pendingAnswers(layer: Layer): UserItem[] {
  const kept = new Set(layer.kept)
  return userItemsOf(layer).filter((e) => layer.answers.some((a) => a.id === e.item.id) && !kept.has(e.item.id))
}

/** The item one step forward or back from `current` in the pending list, wrapping at both ends. Without one, forward starts at the first item and back at the last. */
export function stepAnswer(pending: readonly UserItem[], current: string | undefined, move: 1 | -1): UserItem | undefined {
  if (pending.length === 0) return undefined
  const at = current === undefined ? -1 : pending.findIndex((e) => e.item.id === current)
  const from = at < 0 ? (move > 0 ? -1 : 0) : at
  return must(pending[(from + move + pending.length) % pending.length])
}

/** What the Review tab lists, each item in one group. */
export interface ReviewGroups {
  /** The items whose answers wait for a decision. An outdated or removed target shows inside the item, not in a group of its own. */
  pending: UserItem[]
  outdated: Note[]
  needsRelinking: Note[]
}

/** The groups of the Review tab. An item whose answer waits is listed only under Answers, so it is counted and decided once. */
export function reviewGroups(board: Board, layer: Layer): ReviewGroups {
  const pending = pendingAnswers(layer)
  const waiting = new Set(pending.map((e) => e.item.id))
  const { outdated, needsRelinking } = summarizeLayer(board, layer)
  const own = <T extends { id: string }>(list: T[]) => list.filter((x) => !waiting.has(x.id))
  return { pending, outdated: own(outdated), needsRelinking: own(needsRelinking) }
}

/** How many entries each group of the Review tab holds. */
export interface ReviewCounts {
  answers: number
  /** Archived items, which can be restored. */
  archive: number
  relinking: number
  outdated: number
  changes: number
  /** Entries that need a decision: everything but the change list. */
  decisions: number
  total: number
}

export function hasChanges(changes: BoardDiff | undefined): changes is BoardDiff {
  return changes !== undefined && changeCount(changes) > 0
}

function changeCount(d: BoardDiff): number {
  return (d.boardChanged ? 1 : 0) + [d.added, d.removed, d.changed].reduce((n, c) => n + c.components.length + c.relationships.length, 0)
}

export function reviewCounts(board: Board | undefined, layer: Layer | undefined, changes: BoardDiff | undefined): ReviewCounts {
  if (!board || !layer) return { answers: 0, archive: 0, relinking: 0, outdated: 0, changes: 0, decisions: 0, total: 0 }
  // Answers on the map wait for a decision, unless the user kept them. Adoptions are done, so they show without asking for one.
  const groups = reviewGroups(board, layer)
  const open = groups.pending.length
  const adopted = adoptedNow(board, layer).length
  const answers = open + adopted
  const archive = layer.archive.length - adopted
  const relinking = groups.needsRelinking.length
  const outdated = groups.outdated.length
  const changed = changes ? changeCount(changes) : 0
  return {
    answers,
    archive,
    relinking,
    outdated,
    changes: changed,
    decisions: open + relinking + outdated,
    total: answers + archive + relinking + outdated + changed,
  }
}
