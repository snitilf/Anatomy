const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** After this long, a date says more than a count of days. */
const DATE_AFTER = 14 * DAY

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/**
 * When a folder was opened last, in a few words: "Opened 2 hours ago", and a date after two weeks. Undefined for a time that is
 * not known. A clock that is ahead of the time reads as now.
 */
export function openedAgo(openedAt: number | undefined, now: number = Date.now()): string | undefined {
  // A time that a page of another kind may have stored can lie outside the dates that a Date can hold.
  if (openedAt === undefined || !Number.isFinite(new Date(openedAt).getTime())) return undefined
  const ago = Math.max(0, now - openedAt)
  if (ago < MINUTE) return 'Opened just now'
  if (ago >= DATE_AFTER) return `Opened ${date.format(openedAt)}`
  if (ago < HOUR) return `Opened ${relative.format(-Math.floor(ago / MINUTE), 'minute')}`
  if (ago < DAY) return `Opened ${relative.format(-Math.floor(ago / HOUR), 'hour')}`
  return `Opened ${relative.format(-Math.floor(ago / DAY), 'day')}`
}
