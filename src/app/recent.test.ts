import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BoardSummary } from '../workspace/db'
import { recentMeta } from './recent'

/* The Recent meta line: the revision, then the day the save was made. The year is noise for a recent item, so it
 * appears only when the save is not from this year. The line around the day is English, so the day is too, whatever
 * the browser's language. Dates are built in local time, the time the reader sees. */

const summary = (savedAt: string): BoardSummary => ({ id: 'b', title: 'A board', revision: 3, savedAt })

/** A local date and time, as the ISO string a save stores. */
const at = (year: number, month: number, day: number, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute).toISOString()

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('recentMeta', () => {
  it('names the revision and the day of a save from today', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 29, 15) })
    expect(recentMeta(summary(at(2026, 11, 29, 9)))).toBe('Revision 3 · saved Nov 29')
  })

  it('leaves the year out for a save from earlier this year', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 29, 15) })
    expect(recentMeta(summary(at(2026, 5, 4)))).toBe('Revision 3 · saved May 4')
  })

  it('says the year of a save from an earlier one', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 29, 15) })
    expect(recentMeta(summary(at(2020, 1, 2)))).toBe('Revision 3 · saved Jan 2, 2020')
  })

  it('counts the year by the local day across the new year', () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1, 0, 30) })
    expect(recentMeta(summary(at(2026, 12, 31, 23, 30)))).toBe('Revision 3 · saved Dec 31, 2026')
    expect(recentMeta(summary(at(2027, 1, 1, 0, 10)))).toBe('Revision 3 · saved Jan 1')
  })

  it('stops at the revision when the date cannot be read', () => {
    expect(recentMeta(summary('not a date'))).toBe('Revision 3')
  })

  it('spells the day in English when the browser speaks another language', async () => {
    // The formatters are made when the module loads, so the browser's default is swapped first and the module loaded fresh.
    const Native = Intl.DateTimeFormat
    const german = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
      return new Native(locales ?? 'de-DE', options)
    }
    vi.stubGlobal('Intl', Object.assign(Object.create(Intl) as typeof Intl, { DateTimeFormat: german }))
    vi.resetModules()
    const { recentMeta: fresh } = await import('./recent')
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 29, 15) })
    expect(fresh(summary(at(2026, 11, 28)))).toBe('Revision 3 · saved Nov 28')
    expect(fresh(summary(at(2020, 1, 2)))).toBe('Revision 3 · saved Jan 2, 2020')
  })
})
