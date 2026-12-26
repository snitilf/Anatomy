import { afterEach, expect, it, vi } from 'vitest'
import { SETTLE, spotlight } from './emphasis'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it.each([
  ['lit', { parts: ['a'] }],
  ['left', undefined],
])('does nothing when a row is %s and the page is gone before the pointer settles', (_, spot) => {
  vi.useFakeTimers()
  spotlight(spot, true)
  vi.stubGlobal('document', undefined)
  expect(() => vi.advanceTimersByTime(SETTLE)).not.toThrow()
})
