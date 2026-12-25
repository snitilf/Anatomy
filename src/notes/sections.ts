import type { Board } from '../board/schema'
import type { FeedbackDraft } from '../feedback/build'
import { userItemsOf, type ArchiveEntry, type Layer, type Note, type UserItem } from '../layer/model'
import { adoptedNow, pendingAnswers, plural, roundApproved } from '../layer/round'
import { noteStatus } from '../layer/status'

/**
 * The page of the notes, section by section. Every item of the user, on the map or archived, is in exactly one of these
 * lists, so the page never says a thing twice and nothing is missing from it (`sections.test.ts`).
 */
export interface NoteSections {
  /** Answered, and waiting for Keep, Dismiss or Reply. */
  answers: UserItem[]
  /** Adopted by the open revision, until the user approves it. Nothing to decide. */
  adopted: ArchiveEntry[]
  /** The same once it is approved, which a revision that changed nothing is from the start: in view until the next one. */
  done: ArchiveEntry[]
  /** Settled before, and about something that changed or left since. */
  check: Note[]
  /** What the next send hands over for the first time. */
  unsent: UserItem[]
  /** Deleted since the last send, which the agent is told. */
  withdrawn: number
  /** Drawings that say nothing the agent could use, so a send leaves them out. */
  wordless: UserItem[]
  /** Sent, with no answer. They go again with each send. */
  waiting: UserItem[]
  /** Answered and kept. */
  kept: UserItem[]
  /** Dismissed, or adopted by a revision before the open one. */
  archive: ArchiveEntry[]
}

/** What the user has to look at comes first in its list: a note whose part changed or left. */
function checkFirst(board: Board, items: UserItem[]): UserItem[] {
  const toCheck = (e: UserItem) => e.type === 'note' && noteStatus(board, e.item) !== 'current'
  return [...items.filter(toCheck), ...items.filter((e) => !toCheck(e))]
}

/** `draft` is what a send would hold now, which decides what is sent, what is not, and what is left out. */
export function noteSections(board: Board, layer: Layer, draft: Pick<FeedbackDraft, 'fresh' | 'skipped' | 'feedback'>): NoteSections {
  const took = adoptedNow(board, layer)
  const now = new Set(took)
  const approved = roundApproved(board, layer)
  const answers = pendingAnswers(layer)
  const pending = new Set(answers.map((e) => e.item.id))
  const answered = new Set(layer.answers.map((a) => a.id))
  const fresh = new Set(draft.fresh)
  const skipped = new Set(draft.skipped.map((s) => s.id))
  const check: Note[] = []
  const unsent: UserItem[] = []
  const wordless: UserItem[] = []
  const waiting: UserItem[] = []
  const kept: UserItem[] = []
  for (const entry of userItemsOf(layer)) {
    const { id } = entry.item
    if (pending.has(id)) continue
    if (fresh.has(id)) unsent.push(entry)
    else if (answered.has(id)) {
      if (entry.type === 'note' && noteStatus(board, entry.item) !== 'current') check.push(entry.item)
      else kept.push(entry)
    } else if (skipped.has(id)) wordless.push(entry)
    else waiting.push(entry)
  }
  return {
    answers,
    adopted: approved ? [] : took,
    done: approved ? took : [],
    check,
    unsent: checkFirst(board, unsent),
    withdrawn: draft.feedback.withdrawn.length,
    wordless,
    waiting: checkFirst(board, waiting),
    kept: kept.reverse(),
    archive: layer.archive.filter((e) => !now.has(e)).reverse(),
  }
}

/** What the user can act on, which is the number in the bar, and the words for it. */
export function toActOn(s: NoteSections): { count: number; words: string } {
  const answers = s.answers.length + s.adopted.length
  const unsent = s.unsent.length + s.withdrawn
  const words = [answers > 0 && plural(answers, 'new answer', 'new answers'), unsent > 0 && `${unsent} not sent`]
  return { count: answers + unsent, words: words.filter(Boolean).join(', ') }
}
