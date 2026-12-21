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

  it('is the folder that the check of the row opened, with one question to the server', async () => {
    const shop = createMemoryFolder('shop')
    const open = vi.fn(async () => shop)
    const [row] = recentRows([{ bridgePath: '/code/shop' }], sources(open))
    expect(await row!.gone()).toBe(false)
    expect(await row!.unreadable()).toBe(false)
    expect(await row!.folder?.()).toBe(shop)
    expect(open).toHaveBeenCalledTimes(1)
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
