import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryFolder } from '../test/memoryFolder'
import { openStore } from './db'
import { recentRows } from './recent'

describe('the folder of a recent row', () => {
  const sources = (open: () => Promise<ReturnType<typeof createMemoryFolder> | 'missing' | 'denied' | 'stopped'>) => ({
    open,
    forget: async () => {},
    openedAt: new Map<unknown, number>(),
  })

  it('is opened when it is asked for, since the server lets go of the one that the check of a long list opened', async () => {
    const checked = createMemoryFolder('shop')
    const now = createMemoryFolder('shop')
    const open = vi.fn(async () => now).mockResolvedValueOnce(checked)
    const [row] = recentRows([{ bridgePath: '/code/shop' }], sources(open))
    expect(await row!.gone()).toBe(false)
    expect(await row!.unreadable()).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
    expect(await row!.folder?.()).toBe(now)
    expect(open).toHaveBeenCalledTimes(2)
  })

  it.each(['missing', 'denied', 'stopped'] as const)('is none when the answer is %s', async (answer) => {
    const [row] = recentRows(
      [{ bridgePath: '/code/shop' }],
      sources(async () => answer),
    )
    expect(await row!.folder?.()).toBeUndefined()
  })
})

describe('the stored pictures of the maps', () => {
  it('are one value that is read and replaced as it is', async () => {
    const store = await openStore(new IDBFactory())
    expect(await store.getPreviews()).toBeUndefined()
    const value = { format: 1, entries: [] }
    await store.setPreviews(value)
    expect(await store.getPreviews()).toEqual(value)
    await store.setPreviews(undefined)
    expect(await store.getPreviews()).toBeUndefined()
    store.close()
  })
})
