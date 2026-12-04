import { describe, expect, it, vi } from 'vitest'
import { StorageError } from './db'
import { folderName, recentRows, saveFailure } from './recent'
import type { DirectoryHandle, Folder } from './folder'
import { createMemoryFolder } from './memoryFolder'

const shop = createMemoryFolder('shop')
const refuse = () => Promise.reject(new Error('not used'))
const handle = (name: string, permission: 'granted' | 'prompt' | 'denied' = 'granted'): DirectoryHandle => ({
  kind: 'directory',
  name,
  getDirectoryHandle: refuse,
  getFileHandle: refuse,
  removeEntry: refuse,
  keys: () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) }),
  queryPermission: async () => permission,
  requestPermission: async () => permission,
})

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
    const rows = recentRows([{ bridgePath: '/code/shop' }, handle('blog')], {
      open: async () => 'stopped',
      handleFolder: picked('granted', false, 'blog'),
      forget: async () => {},
    })
    expect(rows.map(({ name, path }) => ({ name, path }))).toEqual([
      { name: 'shop', path: '/code/shop' },
      { name: 'blog', path: undefined },
    ])
    expect(new Set(rows.map((row) => row.key)).size).toBe(2)
  })

  it('carry the time that each folder was opened, by the entry it came from', () => {
    const [a, b] = [{ bridgePath: '/code/a' }, { bridgePath: '/code/b' }]
    const rows = recentRows([a, b], { open: async () => 'stopped', forget: async () => {}, openedAt: new Map([[a, 5]]) })
    expect(rows.map((row) => row.openedAt)).toEqual([5, undefined])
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
    const row = (answer: 'missing' | 'not-a-folder' | 'not-absolute' | 'denied' | 'stopped' | Folder) =>
      recentRows([{ bridgePath: '/code/shop' }], { open: async () => answer, forget: async () => {} })[0]!

    it('gives the folder', async () => {
      expect(await row(shop).open()).toEqual({ folder: shop })
      expect(await row(shop).gone()).toBe(false)
    })

    it.each(['missing', 'not-a-folder', 'not-absolute'] as const)('is gone when the server says %s', async (answer) => {
      expect(await row(answer).open()).toBe('gone')
      expect(await row(answer).gone()).toBe(true)
    })

    it('is not gone, but cannot be read, when the server says denied', async () => {
      expect(await row('denied').open()).toBe('unreadable')
      expect(await row('denied').gone()).toBe(false)
      expect(await row('denied').unreadable?.()).toBe(true)
      expect(await row(shop).unreadable?.()).toBe(false)
      expect(await row('missing').unreadable?.()).toBe(false)
    })

    it('asks the server once to tell both', async () => {
      const open = vi.fn(async () => 'denied' as const)
      const one = recentRows([{ bridgePath: '/code/shop' }], { open, forget: async () => {} })[0]!
      await Promise.all([one.gone(), one.unreadable?.()])
      expect(open).toHaveBeenCalledOnce()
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

    it('opens with the ID that the browser keeps with the handle, once permission is given', async () => {
      const folder = { ...createMemoryFolder('picked'), permission: vi.fn(async () => 'granted' as const) }
      const keyedFolder = { ...folder, key: 'picked:0123' }
      const keyed = vi.fn<(handle: DirectoryHandle) => Promise<Folder>>(async () => keyedFolder)
      const entry = handle('picked')
      const opened = recentRows([entry], { handleFolder: () => folder, keyed, forget: async () => {} })[0]!.open()
      expect(folder.permission).toHaveBeenCalledWith(true)
      expect(await opened).toEqual({ folder: keyedFolder })
      expect(keyed).toHaveBeenCalledWith(entry)
    })

    it('does not look for the ID when the user does not allow the folder', async () => {
      const keyed = vi.fn(async () => shop)
      const folder = { ...createMemoryFolder('picked'), permission: async () => 'denied' as const }
      expect(await recentRows([handle('picked')], { handleFolder: () => folder, keyed, forget: async () => {} })[0]!.open()).toBe('denied')
      expect(keyed).not.toHaveBeenCalled()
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

describe('the failure of a save into a folder', () => {
  const failed = new Error('io')
  const folder = (gone: Folder['gone'], path?: string): Folder => ({
    ...createMemoryFolder('shop'),
    ...(gone ? { gone } : {}),
    ...(path === undefined ? {} : { path }),
  })

  it('says the folder is gone when it is, by its name', async () => {
    const error = await saveFailure(
      folder(async () => true),
      failed,
    )
    expect(error).toBeInstanceOf(StorageError)
    expect(error).toMatchObject({ kind: 'gone', message: 'The folder shop is gone.', cause: failed })
  })

  it('says where the folder was when it has a path', async () => {
    expect(
      await saveFailure(
        folder(async () => true, '/code/shop'),
        failed,
      ),
    ).toMatchObject({ kind: 'gone', message: 'The folder is not at /code/shop any more.' })
  })

  it('leaves the error as it was when the folder is there, cannot tell, or the question fails', async () => {
    expect(
      await saveFailure(
        folder(async () => false),
        failed,
      ),
    ).toBe(failed)
    expect(await saveFailure(folder(undefined), failed)).toBe(failed)
    expect(
      await saveFailure(
        folder(() => Promise.reject(new Error('no'))),
        failed,
      ),
    ).toBe(failed)
  })

  it('leaves a server that stopped alone', async () => {
    const stopped = new StorageError('stopped', 'Anatomy stopped.')
    expect(
      await saveFailure(
        folder(async () => true),
        stopped,
      ),
    ).toBe(stopped)
  })
})
