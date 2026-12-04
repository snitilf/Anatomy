import { describe, expect, it } from 'vitest'
import { openedAgo } from './openedAgo'

// Local times, so the date that is shown is the same in every time zone.
const NOW = new Date(2026, 11, 4, 12, 0).getTime()
const before = (ms: number) => NOW - ms
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('when a folder was opened, in a few words', () => {
  it.each([
    [0, 'Opened just now'],
    [59_000, 'Opened just now'],
    [MINUTE, 'Opened 1 minute ago'],
    [5 * MINUTE, 'Opened 5 minutes ago'],
    [HOUR, 'Opened 1 hour ago'],
    [23 * HOUR, 'Opened 23 hours ago'],
    [DAY, 'Opened yesterday'],
    [3 * DAY, 'Opened 3 days ago'],
    [13 * DAY, 'Opened 13 days ago'],
  ])('says %i ms ago as "%s"', (ago, text) => {
    expect(openedAgo(before(ago), NOW)).toBe(text)
  })

  it('gives the date once it is more than two weeks ago', () => {
    expect(openedAgo(new Date(2026, 10, 4, 9, 0).getTime(), NOW)).toBe('Opened 4 Nov 2026')
  })

  it('switches from days to the date at fourteen days, to the second', () => {
    expect(openedAgo(before(14 * DAY - 1), NOW)).toBe('Opened 13 days ago')
    expect(openedAgo(before(14 * DAY), NOW)).toBe('Opened 20 Nov 2026')
  })

  it('says nothing for a time that is outside the range of dates', () => {
    for (const time of [-1e16, 1e16, 8.64e15 + 1, Number.MAX_VALUE]) expect(openedAgo(time, NOW), String(time)).toBeUndefined()
  })

  it('says nothing for a time that is not known, and reads a clock that is ahead as now', () => {
    expect(openedAgo(undefined, NOW)).toBeUndefined()
    expect(openedAgo(Number.NaN, NOW)).toBeUndefined()
    expect(openedAgo(NOW + 5 * MINUTE, NOW)).toBe('Opened just now')
  })
})
