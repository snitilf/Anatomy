import type { BoardSummary } from '../workspace/db'

const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/**
 * The meta line of a Recent entry: the revision, then the day of the save.
 * A recent save is from this year, so the year is noise; an older one says it.
 */
export function recentMeta(board: BoardSummary): string {
  const date = new Date(board.savedAt)
  if (Number.isNaN(date.getTime())) return `Revision ${board.revision}`
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `, ${date.getFullYear()}`
  return `Revision ${board.revision} · saved ${DAY.format(date)}${year}`
}
