import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { untilReady } from './untilReady'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

test('it waits through a rejection and a false answer, and resolves on the first true one', async () => {
  const ready = vi.fn<() => Promise<boolean>>().mockRejectedValueOnce(new Error('stopped')).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const done = vi.fn<() => void>()
  void untilReady(ready, 1000).then(done)
  await vi.advanceTimersByTimeAsync(1999)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(done).toHaveBeenCalledOnce()
  expect(ready).toHaveBeenCalledTimes(3)
})

test('it resolves at once when all is ready', async () => {
  const done = vi.fn<() => void>()
  void untilReady(() => Promise.resolve(true)).then(done)
  await vi.advanceTimersByTimeAsync(0)
  expect(done).toHaveBeenCalledOnce()
})
