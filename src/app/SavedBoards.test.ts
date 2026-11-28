import { describe, expect, it } from 'vitest'
import type { BoardSummary } from '../workspace/db'
import { recentMeta } from './SavedBoards'

/* The Recent meta line: the revision, then the day the save was made. The year is noise for a recent item, so it
 * appears only when the save is not from this year. The day is spelled by the browser's own words, so the test
 * asks the same formatter the app uses for the expected shape rather than naming a month itself. */

const summary = (savedAt: string): BoardSummary => ({ id: 'b', title: 'A board', revision: 3, savedAt })

const day = (date: Date) => new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(date)

describe('recentMeta', () => {
  it('names the revision and the day, and leaves this year out', () => {
    const date = new Date(new Date().getFullYear(), 4, 4, 12)
    expect(recentMeta(summary(date.toISOString()))).toBe(`Revision 3 · saved ${day(date)}`)
  })

  it('says the year of a save from an earlier one', () => {
    const date = new Date(2020, 0, 2, 12)
    expect(recentMeta(summary(date.toISOString()))).toBe(`Revision 3 · saved ${day(date)}, 2020`)
  })

  it('stops at the revision when the date cannot be read', () => {
    expect(recentMeta(summary('not a date'))).toBe('Revision 3')
  })
})
