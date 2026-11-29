import type { BoardSummary } from '../workspace/db'

// The line around the day is English, so the day is spelled in English too, as the rest of the app spells its dates.
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' })
const DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/**
 * The meta line of a Recent entry: the revision, then the day of the save.
 * A recent save is from this year, so the year is noise; an older one says it.
 */
export function recentMeta(board: BoardSummary): string {
  const date = new Date(board.savedAt)
  if (Number.isNaN(date.getTime())) return `Revision ${board.revision}`
  const day = (date.getFullYear() === new Date().getFullYear() ? DAY : DAY_YEAR).format(date)
  return `Revision ${board.revision} · saved ${day}`
}
