import type { Board } from '../board/schema'
import type { BoardDiff } from './diff'
import { userItemsOf, type ArchiveEntry, type Layer, type Note, type UserItem } from './model'
import { noteStatus, wasSent } from './status'

/**
 * Items that left the map with an answer of this revision: the notes it adopted, and every drawing it answered. They show with
 * the answers until the next revision. A drawing that the user dismissed has no answer left in `answers`, so it is not one.
 */
export function adoptedNow(board: Board, layer: Layer): ArchiveEntry[] {
  const responses = board.responses
  if (!responses) return []
  const answered = new Map(responses.items.map((r) => [r.feedbackId, r]))
  const left = new Set(layer.answers.map((a) => a.id))
  // A later revision can carry an answer that the user approved with an earlier one. A drawing is not new again for it.
  const reviewed = layer.reviewed?.id === board.id && layer.reviewed.revision < board.revision ? layer.reviewed.responses : undefined
  const approved = new Map(reviewed?.respondsTo === responses.respondsTo ? reviewed.items.map((r) => [r.feedbackId, r]) : [])
  return layer.archive.filter((e) => {
    const now = answered.get(e.item.id)
    if (!now || e.response.respondsTo !== responses.respondsTo) return false
    if (e.type !== 'mark') return e.response.status === 'adopted' && now.status === 'adopted'
    const before = approved.get(e.item.id)
    return left.has(e.item.id) && !(before && before.status === now.status && before.text === now.text)
  })
}

/** The items whose answers still wait for a decision: answered, and not kept. */
export function pendingAnswers(layer: Layer): UserItem[] {
  const kept = new Set(layer.kept)
  return userItemsOf(layer).filter((e) => layer.answers.some((a) => a.id === e.item.id) && !kept.has(e.item.id))
}

/**
 * The notes to check: settled before, and about something that changed or left since. A note that waits for a decision, for a
 * send or for the agent says so where it is listed, so it is counted once.
 */
export function notesToCheck(board: Board, layer: Layer): Note[] {
  const kept = new Set(layer.kept)
  const answered = new Set(layer.answers.map((a) => a.id))
  return layer.notes.filter((n) => answered.has(n.id) && kept.has(n.id) && wasSent(layer, n) && noteStatus(board, n) !== 'current')
}

const changeCount = (d: BoardDiff): number =>
  (d.boardChanged ? 1 : 0) + [d.added, d.removed, d.changed].reduce((n, c) => n + c.components.length + c.relationships.length, 0)

export const hasChanges = (changes: BoardDiff | undefined): changes is BoardDiff => changes !== undefined && changeCount(changes) > 0

/**
 * The counts of one round of review. Every place that counts shows these numbers and nothing else.
 * `answers` waiting (pending, plus those that left the map this round until it is approved), `changes` since the last approve, and `notes` to check
 * make `total`. `archive` (restorable, without those that left this round) is not in it.
 */
export type RoundCounts = Record<'answers' | 'changes' | 'notes' | 'archive' | 'total', number>

/** Whether the layer holds the open board as the one the user last approved. */
export function roundApproved(board: Board | undefined, layer: Layer | undefined): boolean {
  const reviewed = layer?.reviewed
  return board !== undefined && reviewed !== undefined && reviewed.id === board.id && reviewed.revision === board.revision
}

export function roundCounts(board: Board | undefined, layer: Layer | undefined, changes: BoardDiff | undefined): RoundCounts {
  if (!board || !layer) return { answers: 0, changes: 0, notes: 0, archive: 0, total: 0 }
  const adopted = adoptedNow(board, layer).length
  const answers = pendingAnswers(layer).length + (roundApproved(board, layer) ? 0 : adopted)
  const changed = changes ? changeCount(changes) : 0
  const notes = notesToCheck(board, layer).length
  return { answers, changes: changed, notes, archive: layer.archive.length - adopted, total: answers + changed + notes }
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function approvedMessage(changes: BoardDiff | undefined): string {
  return hasChanges(changes) ? `${plural(changeCount(changes), 'change', 'changes')} approved` : 'Approved'
}

/** What can wait for the user, and the one set of words for it, which every place that counts says. */
export const WAITS = {
  answers: (n: number) => plural(n, 'new answer', 'new answers'),
  changes: (n: number) => plural(n, 'change', 'changes'),
  notes: (n: number) => `${plural(n, 'note', 'notes')} to check`,
  unsent: (n: number) => `${n} not sent`,
}
export type Waits = keyof typeof WAITS

/** Each thing that waits, in words, in the order of the page of the notes. What does not wait is left out. */
export function waitsIn(counts: Partial<Record<Waits, number>>): { key: Waits; words: string }[] {
  return (Object.keys(WAITS) as Waits[]).flatMap((key) => {
    const n = counts[key] ?? 0
    return n > 0 ? [{ key, words: WAITS[key](n) }] : []
  })
}

/** "2 new answers, 3 changes, 1 note to check". Undefined when total is 0. */
export function roundLine({ answers, changes, notes }: RoundCounts): string | undefined {
  const line = waitsIn({ answers, changes, notes }).map((w) => w.words)
  return line.length === 0 ? undefined : line.join(', ')
}
