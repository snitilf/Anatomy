import { describe, expect, it, vi } from 'vitest'
import { folderName, recentRows } from './recent'
import type { DirectoryHandle, Folder } from './folder'
import { createMemoryFolder } from './memoryFolder'

const shop = createMemoryFolder('shop')
const handle = (name: string, permission: 'granted' | 'prompt' | 'denied' = 'granted') =>
  ({
    kind: 'directory',
    name,
    getFileHandle: async () => ({}),
    isSameEntry: async () => false,
    queryPermission: async () => permission,
  }) as unknown as DirectoryHandle

/** The folder that a picked handle stands for, as the page makes it. */
const picked = (permission: 'granted' | 'prompt' | 'denied' = 'granted', gone = false, name = 'picked'): ((h: DirectoryHandle) => Folder) => {
  return () => ({
    ...createMemoryFolder(name),
    permission: vi.fn(async (ask: boolean) => (ask && permission === 'prompt' ? ('granted' as const) : permission)),
    gone: async () => gone,
  })
}

describe('the name of a folder', () => {
  it.each([
    ['/code/shop', 'shop'],
    ['/code/shop/', 'shop'],
    ['C:\\code\\shop', 'shop'],
    ['C:\\', 'C:\\'],
    ['/', '/'],
  ])('is the last part of its path: %s', (path, name) => {
    expect(folderName(path)).toBe(name)
  })
})

describe('the rows of the recent folders', () => {
  it('follow the stored list, a bridge folder by its path and a picked folder by its name', () => {
    const rows = recentRows([{ bridgePath: '/code/shop' }, handle('blog')], { open: async () => 'stopped', handleFolder: picked(), forget: async () => {} })
    expect(rows.map(({ name, path }) => ({ name, path }))).toEqual([
      { name: 'shop', path: '/code/shop' },
      { name: 'blog', path: undefined },
    ])
    expect(new Set(rows.map((row) => row.key)).size).toBe(2)
  })

  it('leave out what is not a folder this page can open', () => {
    const rows = recentRows(['text', 3, null, {}, { bridgePath: 4 }, handle('blog'), { bridgePath: '/code/shop' }], {
      handleFolder: undefined,
      forget: async () => {},
    })
    expect(rows).toEqual([])
    const some = recentRows([handle('blog'), { bridgePath: '/code/shop' }], { open: async () => 'stopped', forget: async () => {} })
    expect(some.map((row) => row.name)).toEqual(['shop'])
  })

  describe('opened by a path', () => {
    const row = (answer: 'missing' | 'not-a-folder' | 'not-absolute' | 'stopped' | Folder) =>
      recentRows([{ bridgePath: '/code/shop' }], { open: async () => answer, forget: async () => {} })[0]!

    it('gives the folder', async () => {
      expect(await row(shop).open()).toEqual({ folder: shop })
      expect(await row(shop).gone()).toBe(false)
    })

    it.each(['missing', 'not-a-folder', 'not-absolute'] as const)('is gone when the server says %s', async (answer) => {
      expect(await row(answer).open()).toBe('gone')
      expect(await row(answer).gone()).toBe(true)
    })

    it('is not said to be gone while the server does not answer', async () => {
      expect(await row('stopped').open()).toBe('stopped')
      expect(await row('stopped').gone()).toBe(false)
    })
  })

  describe('opened by a handle', () => {
    const row = (folder: ReturnType<typeof picked>) => recentRows([handle('picked')], { handleFolder: folder, forget: async () => {} })[0]!

    it('asks for permission first, in the same turn, and gives the folder', async () => {
      const make = picked('prompt')
      const result = row(make).open()
      await expect(result).resolves.toMatchObject({ folder: { name: 'picked' } })
    })

    it('asks before anything else is asked of it', async () => {
      const folder = { ...createMemoryFolder('picked'), permission: vi.fn(async () => 'granted' as const), gone: vi.fn(async () => false) }
      void recentRows([handle('picked')], { handleFolder: () => folder, forget: async () => {} })[0]!.open()
      expect(folder.permission).toHaveBeenCalledWith(true)
      expect(folder.gone).not.toHaveBeenCalled()
    })

    it.each(['denied', 'prompt'] as const)('does not open when the user leaves the browser at %s', async (permission) => {
      const folder = { ...createMemoryFolder('picked'), permission: async () => permission }
      expect(await recentRows([handle('picked')], { handleFolder: () => folder, forget: async () => {} })[0]!.open()).toBe('denied')
    })

    it('is gone when the folder says so, once permission is given', async () => {
      expect(await row(picked('granted', true)).open()).toBe('gone')
      expect(await row(picked('granted', true)).gone()).toBe(true)
    })

    it('is not said to be gone when the folder cannot tell, or fails to', async () => {
      const silent = { ...createMemoryFolder('picked') }
      expect(await recentRows([handle('picked')], { handleFolder: () => silent, forget: async () => {} })[0]!.gone()).toBe(false)
      const fails = { ...createMemoryFolder('picked'), gone: () => Promise.reject(new Error('no')) }
      expect(await recentRows([handle('picked')], { handleFolder: () => fails, forget: async () => {} })[0]!.gone()).toBe(false)
    })
  })

  it('forget the entry that the row came from', async () => {
    const forget = vi.fn(async (_entry: unknown) => {})
    const entry = { bridgePath: '/code/shop' }
    await recentRows([entry], { open: async () => 'stopped', forget })[0]!.forget()
    expect(forget).toHaveBeenCalledWith(entry)
  })
})
