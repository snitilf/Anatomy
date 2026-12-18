import { describe, expect, it, vi } from 'vitest'
import { StorageError } from './db'
import { folderName, recentRows, saveFailure } from './recent'
import type { Folder } from './folder'
import { createMemoryFolder } from '../test/memoryFolder'

const shop = createMemoryFolder('shop')
/** A list in which no entry has a time. */
const untimed = new Map<unknown, number>()
/** What an earlier version stored for a folder that was picked in the browser. */
const handle = { kind: 'directory', name: 'blog' }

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
  it('follow the stored list, each folder by its path', () => {
    const rows = recentRows([{ bridgePath: '/code/shop' }, { bridgePath: '/code/blog' }], {
      open: async () => 'stopped',
      forget: async () => {},
      openedAt: untimed,
    })
    expect(rows.map(({ name, path }) => ({ name, path }))).toEqual([
      { name: 'shop', path: '/code/shop' },
      { name: 'blog', path: '/code/blog' },
    ])
    expect(new Set(rows.map((row) => row.key)).size).toBe(2)
  })

  it('carry the time that each folder was opened, by the entry it came from', () => {
    const [a, b] = [{ bridgePath: '/code/a' }, { bridgePath: '/code/b' }]
    const rows = recentRows([a, b], { open: async () => 'stopped', forget: async () => {}, openedAt: new Map([[a, 5]]) })
    expect(rows.map((row) => row.openedAt)).toEqual([5, undefined])
  })

  it('leave out what is not a path, such as a folder that an earlier version picked', () => {
    const rows = recentRows(['text', 3, null, {}, { bridgePath: 4 }, handle, { bridgePath: '/code/shop' }], {
      open: async () => 'stopped',
      forget: async () => {},
      openedAt: untimed,
    })
    expect(rows.map((row) => row.name)).toEqual(['shop'])
  })

  describe('opened by a path', () => {
    const row = (answer: 'missing' | 'not-a-folder' | 'not-absolute' | 'denied' | 'stopped' | Folder) =>
      recentRows([{ bridgePath: '/code/shop' }], { open: async () => answer, forget: async () => {}, openedAt: untimed })[0]!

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
      expect(await row('denied').unreadable()).toBe(true)
      expect(await row(shop).unreadable()).toBe(false)
      expect(await row('missing').unreadable()).toBe(false)
    })

    it('asks the server once to tell both', async () => {
      const open = vi.fn(async () => 'denied' as const)
      const one = recentRows([{ bridgePath: '/code/shop' }], { open, forget: async () => {}, openedAt: untimed })[0]!
      await Promise.all([one.gone(), one.unreadable()])
      expect(open).toHaveBeenCalledOnce()
    })

    it('is not said to be gone while the server does not answer', async () => {
      expect(await row('stopped').open()).toBe('stopped')
      expect(await row('stopped').gone()).toBe(false)
    })
  })

  it('forget the entry that the row came from', async () => {
    const forget = vi.fn(async (_entry: unknown) => {})
    const entry = { bridgePath: '/code/shop' }
    await recentRows([entry], { open: async () => 'stopped', forget, openedAt: untimed })[0]!.forget()
    expect(forget).toHaveBeenCalledWith(entry)
  })
})

describe('the failure of a save into a folder', () => {
  const failed = new Error('io')
  const folder = (gone: Folder['gone']): Folder => ({ ...createMemoryFolder('shop'), path: '/code/shop', ...(gone ? { gone } : {}) })

  it('says where the folder was when it is gone', async () => {
    const error = await saveFailure(
      folder(async () => true),
      failed,
    )
    expect(error).toBeInstanceOf(StorageError)
    expect(error).toMatchObject({ kind: 'gone', message: 'The folder is not at /code/shop any more.', cause: failed })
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
