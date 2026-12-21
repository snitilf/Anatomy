import type { Board } from '../board/schema'
import type { BoardDiff } from './diff'
import { userItemsOf, type ArchiveEntry, type Layer, type Note, type UserItem } from './model'
import { summarizeLayer } from './status'

/** Items this revision adopted and the app archived. They show with the answers until the next revision. */
export function adoptedNow(board: Board, layer: Layer): ArchiveEntry[] {
  const responses = board.responses
  if (!responses) return []
  const ids = new Set(responses.items.filter((r) => r.status === 'adopted').map((r) => r.feedbackId))
  return layer.archive.filter((e) => e.response.status === 'adopted' && e.response.respondsTo === responses.respondsTo && ids.has(e.item.id))
}

/** The items whose answers still wait for a decision: answered, and not kept. */
export function pendingAnswers(layer: Layer): UserItem[] {
  const kept = new Set(layer.kept)
  return userItemsOf(layer).filter((e) => layer.answers.some((a) => a.id === e.item.id) && !kept.has(e.item.id))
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

export function hasChanges(changes: BoardDiff | undefined): changes is BoardDiff {
  return changes !== undefined && changeCount(changes) > 0
}

function changeCount(d: BoardDiff): number {
  return (d.boardChanged ? 1 : 0) + [d.added, d.removed, d.changed].reduce((n, c) => n + c.components.length + c.relationships.length, 0)
}

/** The counts of one round of review. Every place that counts shows these numbers and nothing else. */
export interface RoundCounts {
  /** Answers that wait for the user: pending (answered, not kept) plus this round's adopted answers until the round is approved. */
  answers: number
  /** Parts, connections and board words changed since the last approve (changeCount of the diff). */
  changes: number
  /** The user's notes to check: needs relinking plus possibly outdated. */
  notes: number
  /** Archived items, restorable. Not counted in total. */
  archive: number
  /** answers + changes + notes: the one number of the round. */
  total: number
}

/** Whether the round of the open board is approved: the layer holds the open board as the one the user last approved. */
export function roundApproved(board: Board | undefined, layer: Layer | undefined): boolean {
  const reviewed = layer?.reviewed
  return board !== undefined && reviewed !== undefined && reviewed.id === board.id && reviewed.revision === board.revision
}

export function roundCounts(board: Board | undefined, layer: Layer | undefined, changes: BoardDiff | undefined): RoundCounts {
  if (!board || !layer) return { answers: 0, changes: 0, notes: 0, archive: 0, total: 0 }
  const groups = reviewGroups(board, layer)
  const adopted = adoptedNow(board, layer).length
  const answers = groups.pending.length + (roundApproved(board, layer) ? 0 : adopted)
  const changed = changes ? changeCount(changes) : 0
  const notes = groups.needsRelinking.length + groups.outdated.length
  return { answers, changes: changed, notes, archive: layer.archive.length - adopted, total: answers + changed + notes }
}

/** Whether Review has anything to show: the round, or archived items that can be restored. */
export const anythingToReview = (c: RoundCounts): boolean => c.total > 0 || c.archive > 0

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What the toast of an approve says. */
export function approvedMessage(changes: BoardDiff | undefined): string {
  return hasChanges(changes) ? `${plural(changeCount(changes), 'change', 'changes')} approved` : 'Approved'
}

/** "2 answers, 3 changes, 1 note to check". Undefined when total is 0. One word for one thing, everywhere. */
export function roundLine(c: RoundCounts): string | undefined {
  const parts = [
    c.answers > 0 && plural(c.answers, 'answer', 'answers'),
    c.changes > 0 && plural(c.changes, 'change', 'changes'),
    c.notes > 0 && `${plural(c.notes, 'note', 'notes')} to check`,
  ].filter((x): x is string => x !== false)
  return parts.length === 0 ? undefined : parts.join(', ')
}
