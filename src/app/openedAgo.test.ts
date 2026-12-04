import { describe, expect, it } from 'vitest'
import { openedAgo } from './openedAgo'

const NOW = Date.parse('2026-12-04T12:00:00Z')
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
    expect(openedAgo(Date.parse('2026-11-04T09:00:00Z'), NOW)).toBe('Opened 4 Nov 2026')
  })

  it('says nothing for a time that is not known, and reads a clock that is ahead as now', () => {
    expect(openedAgo(undefined, NOW)).toBeUndefined()
    expect(openedAgo(Number.NaN, NOW)).toBeUndefined()
    expect(openedAgo(NOW + 5 * MINUTE, NOW)).toBe('Opened just now')
  })
})
