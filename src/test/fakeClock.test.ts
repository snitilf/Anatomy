import { IDBFactory } from 'fake-indexeddb'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => void vi.useRealTimers())

it('finishes the work of the browser database that began under a fake clock', async () => {
  vi.useFakeTimers()
  const request = new IDBFactory().open('kept')
  const opened = new Promise((resolve) => (request.onsuccess = resolve))
  vi.useRealTimers()
  const late = new Promise((resolve) => setTimeout(resolve, 1000, 'never opened'))
  expect(await Promise.race([opened.then(() => 'opened'), late])).toBe('opened')
})
