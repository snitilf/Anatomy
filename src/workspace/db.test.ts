import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import refundText from '../../e2e/fixtures/refund-approval.board.json?raw'
import { parseBoard } from '../board/validate'
import type { Board } from '../board/schema'
import { emptyLayer, type Layer } from '../layer/model'
import { DB_NAME, MAX_FOLDER_IDS, MAX_RECENT_FOLDERS, openStore, StorageError, type BoardStore } from './db'

function exampleBoard(): Board {
  const result = parseBoard(refundText)
  if (!result.ok) throw new Error('example board is invalid')
  return result.board
}

function layerFor(boardId: string): Layer {
  return { ...emptyLayer(boardId), positions: { a: { x: 1, y: 2 } } }
}

const opened: BoardStore[] = []
async function open(factory: IDBFactory) {
  const store = await openStore(factory)
  opened.push(store)
  return store
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const store of opened.splice(0)) store.close()
})

describe('board store', () => {
  it('round-trips a board and its layer', async () => {
    const store = await open(new IDBFactory())
    const board = exampleBoard()
    await store.saveBoard(board)
    await store.saveLayer(layerFor(board.id))
    const loaded = await store.loadBoard(board.id)
    expect(loaded?.board).toEqual(board)
    expect(loaded?.layer).toEqual(layerFor(board.id))
    expect(await store.loadBoard('missing')).toBeUndefined()
  })

  it('keeps a layer of an older version aside before it writes over it, until the board is deleted', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    const board = exampleBoard()
    const old: Layer = Object.assign(layerFor(board.id), { schemaVersion: 2 })
    const aside = () =>
      new Promise<unknown>((resolve) => {
        factory.open(DB_NAME).onsuccess = (event) => {
          const db = (event.target as IDBOpenDBRequest).result
          const got = db.transaction('meta').objectStore('meta').get(`layerBefore:${board.id}`)
          got.onsuccess = () => {
            db.close()
            resolve(got.result)
          }
        }
      })
    await store.saveBoard(board)
    await store.saveLayer(old)
    await store.saveLayer(layerFor(board.id))
    await store.saveLayer({ ...layerFor(board.id), positions: {} })
    expect(await aside()).toEqual(old)
    await store.deleteBoard(board.id)
    expect(await aside()).toBeUndefined()
  })

  it('loads a board with no layer', async () => {
    const store = await open(new IDBFactory())
    const board = exampleBoard()
    await store.saveBoard(board)
    expect((await store.loadBoard(board.id))?.layer).toBeUndefined()
  })

  it('lists boards newest first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const store = await open(new IDBFactory())
      const base = exampleBoard()
      for (const [i, id] of ['one', 'two', 'three'].entries()) {
        vi.setSystemTime(new Date(2026, 0, 1, 0, 0, i))
        await store.saveBoard({ ...base, id })
      }
      vi.setSystemTime(new Date(2026, 0, 2))
      await store.saveBoard({ ...base, id: 'one' })
      expect((await store.listBoards()).map((b) => b.id)).toEqual(['one', 'three', 'two'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('deletes the board and its layer together', async () => {
    const store = await open(new IDBFactory())
    const board = exampleBoard()
    await store.saveBoard(board)
    await store.saveLayer(layerFor(board.id))
    await store.deleteBoard(board.id)
    expect(await store.loadBoard(board.id)).toBeUndefined()
    expect(await store.listBoards()).toEqual([])
  })

  it('remembers what was opened last, and the folder handle', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    expect(await store.getLastOpened()).toBeUndefined()
    await store.setLastOpened({ mode: 'file', boardId: 'abc' })
    expect(await store.getLastOpened()).toEqual({ mode: 'file', boardId: 'abc' })
    await store.setFolder({ kind: 'directory', name: 'shop' })
    store.close()
    const again = await open(factory)
    expect(await again.getLastOpened()).toEqual({ mode: 'file', boardId: 'abc' })
    await again.setLastOpened({ mode: 'folder' })
    expect(await again.getLastOpened()).toEqual({ mode: 'folder' })
    expect(await again.getFolder()).toEqual({ kind: 'directory', name: 'shop' })
    await again.setFolder(undefined)
    expect(await again.getFolder()).toBeUndefined()
  })

  it('uses one database named anatomy', async () => {
    const factory = new IDBFactory()
    await open(factory)
    expect((await factory.databases()).map((d) => d.name)).toEqual(['anatomy'])
  })

  it('reports a quota error thrown by put', async () => {
    const store = await open(new IDBFactory())
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    await expect(store.saveBoard(exampleBoard())).rejects.toMatchObject({
      name: 'StorageError',
      kind: 'quota',
    })
  })

  it('reports an aborted transaction as a failure', async () => {
    const store = await open(new IDBFactory())
    const realPut = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      const request = realPut.apply(this, args)
      queueMicrotask(() => {
        try {
          this.transaction.abort()
        } catch {
          // already finished
        }
      })
      return request
    })
    const error = await store.saveBoard(exampleBoard()).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(StorageError)
    expect((error as StorageError).kind).toBe('failed')
  })

  it('reports unavailable storage', async () => {
    const throwing = {
      open() {
        throw new DOMException('denied', 'SecurityError')
      },
    }
    await expect(openStore(throwing)).rejects.toMatchObject({ kind: 'unavailable' })
  })

  it('reports a missing indexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined)
    try {
      await expect(openStore()).rejects.toMatchObject({ kind: 'unavailable' })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('recent folders', () => {
  const at = (path: string) => ({ bridgePath: path })

  it('are none in a store that never kept a folder', async () => {
    expect(await (await open(new IDBFactory())).getRecentFolders()).toEqual([])
  })

  it('are listed newest first, and a folder that opens again moves to the top', async () => {
    const store = await open(new IDBFactory())
    for (const path of ['/code/a', '/code/b', '/code/c']) await store.rememberRecentFolder(at(path))
    expect(await store.getRecentFolders()).toEqual([at('/code/c'), at('/code/b'), at('/code/a')])
    await store.rememberRecentFolder(at('/code/a'))
    expect(await store.getRecentFolders()).toEqual([at('/code/a'), at('/code/c'), at('/code/b')])
  })

  it(`keep at most ${MAX_RECENT_FOLDERS}, and drop the oldest`, async () => {
    const store = await open(new IDBFactory())
    for (const n of [1, 2, 3, 4, 5, 6, 7]) await store.rememberRecentFolder(at(`/code/${n}`))
    expect(await store.getRecentFolders()).toEqual([7, 6, 5, 4, 3].map((n) => at(`/code/${n}`)))
  })

  it('hold one entry for one folder, whatever kind of entry names it', async () => {
    const store = await open(new IDBFactory())
    const sameName = async (a: unknown, b: unknown) => (a as { name?: string }).name === (b as { name?: string }).name
    await store.rememberRecentFolder({ name: 'shop' }, sameName)
    await store.rememberRecentFolder(at('/code/shop'), sameName)
    await store.rememberRecentFolder({ name: 'shop' }, sameName)
    expect(await store.getRecentFolders()).toEqual([{ name: 'shop' }, at('/code/shop')])
  })

  it('stay as they are when the folder is compared with itself and the comparison fails', async () => {
    const store = await open(new IDBFactory())
    await store.rememberRecentFolder({ name: 'shop' })
    await store.rememberRecentFolder({ name: 'blog' }, () => Promise.reject(new Error('no')))
    expect(await store.getRecentFolders()).toEqual([{ name: 'blog' }, { name: 'shop' }])
  })

  it('are read again from the store, so another tab sees them', async () => {
    const factory = new IDBFactory()
    const first = await open(factory)
    const second = await open(factory)
    await first.rememberRecentFolder(at('/code/a'))
    expect(await second.getRecentFolders()).toEqual([at('/code/a')])
  })

  it('keep every folder that two tabs add at the same moment', async () => {
    const factory = new IDBFactory()
    const tabs = [await open(factory), await open(factory), await open(factory)]
    await Promise.all(tabs.map((store, i) => store.rememberRecentFolder(at(`/code/${i}`))))
    expect((await tabs[0]!.getRecentFolders()).map((e) => (e as { bridgePath: string }).bridgePath).sort()).toEqual(['/code/0', '/code/1', '/code/2'])
  })

  it('start with the folder that a store of 0.2.0 remembers', async () => {
    const store = await open(new IDBFactory())
    await store.setFolder(at('/code/old'))
    expect(await store.getRecentFolders()).toEqual([at('/code/old')])
    await store.rememberRecentFolder(at('/code/new'))
    expect(await store.getRecentFolders()).toEqual([at('/code/new'), at('/code/old')])
    expect(await store.getFolder()).toEqual(at('/code/old'))
  })

  it('leave the remembered folder alone when another one is added, and keep one entry when it is added again', async () => {
    const store = await open(new IDBFactory())
    await store.setFolder(at('/code/old'))
    await store.rememberRecentFolder(at('/code/old'))
    expect(await store.getRecentFolders()).toEqual([at('/code/old')])
  })

  it('lose an entry when it is forgotten, and the remembered folder with it when it is the same one', async () => {
    const store = await open(new IDBFactory())
    await store.setFolder(at('/code/b'))
    for (const path of ['/code/a', '/code/b']) await store.rememberRecentFolder(at(path))
    await store.forgetRecentFolder(at('/code/a'))
    expect(await store.getRecentFolders()).toEqual([at('/code/b')])
    expect(await store.getFolder()).toEqual(at('/code/b'))
    await store.forgetRecentFolder(at('/code/b'))
    expect(await store.getRecentFolders()).toEqual([])
    expect(await store.getFolder()).toBeUndefined()
  })

  it('stay forgotten in a store of 0.2.0, whose only folder was the remembered one', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    await store.setFolder(at('/code/old'))
    await store.forgetRecentFolder(at('/code/old'))
    expect(await store.getRecentFolders()).toEqual([])
  })

  it('ignore a value that is not a list', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = factory.open('anatomy', 1)
      request.onsuccess = () => resolve(request.result)
    })
    await new Promise<void>((resolve) => {
      const tx = db.transaction(['meta'], 'readwrite')
      tx.objectStore('meta').put('broken', 'recentFolders')
      tx.oncomplete = () => resolve()
    })
    db.close()
    expect(await store.getRecentFolders()).toEqual([])
  })

  /** Writes the list as an older page left it, entry by entry as they are, under the key of the list. */
  async function leave(factory: IDBFactory, list: unknown[]) {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = factory.open('anatomy', 1)
      request.onsuccess = () => resolve(request.result)
    })
    await new Promise<void>((resolve) => {
      const tx = db.transaction(['meta'], 'readwrite')
      tx.objectStore('meta').put(list, 'recentFolders')
      tx.oncomplete = () => resolve()
    })
    db.close()
  }

  it('keep one entry for one path, however many separators end it', async () => {
    const store = await open(new IDBFactory())
    await store.rememberRecentFolder(at('/code/a/'))
    await store.rememberRecentFolder(at('/code/b'))
    await store.rememberRecentFolder(at('/code/a//'))
    expect(await store.getRecentFolders()).toEqual([at('/code/a'), at('/code/b')])
    await store.rememberRecentFolder(at('/'))
    await store.rememberRecentFolder(at('C:\\work\\'))
    expect(await store.getRecentFolders()).toEqual([at('C:\\work'), at('/'), at('/code/a'), at('/code/b')])
  })

  it('forget a path by any of its spellings', async () => {
    const store = await open(new IDBFactory())
    await store.rememberRecentFolder(at('/code/a'))
    await store.forgetRecentFolder(at('/code/a/'))
    expect(await store.getRecentFolders()).toEqual([])
  })

  it('merge the entries of one path that an older page wrote twice, keeping the newest place', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    await leave(factory, [at('/code/a/'), at('/code/b'), at('/code/a'), at('/code/c/')])
    expect(await store.getRecentFolders()).toEqual([at('/code/a'), at('/code/b'), at('/code/c')])
  })

  it('say when each folder was opened, and keep what an older page wrote without a time', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    await leave(factory, [at('/code/old')])
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-01T10:00:00Z'))
      await store.rememberRecentFolder(at('/code/a'))
      vi.setSystemTime(new Date('2026-12-02T10:00:00Z'))
      await store.rememberRecentFolder(at('/code/b'))
    } finally {
      vi.useRealTimers()
    }
    expect(await store.getRecentOpened()).toEqual([
      { entry: at('/code/b'), openedAt: Date.parse('2026-12-02T10:00:00Z') },
      { entry: at('/code/a'), openedAt: Date.parse('2026-12-01T10:00:00Z') },
      { entry: at('/code/old') },
    ])
    expect(await store.getRecentFolders()).toEqual([at('/code/b'), at('/code/a'), at('/code/old')])
  })

  it('put the entry that replaces a spelling in its place, with its time', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    await store.rememberRecentFolder(at('~/b'))
    await store.rememberRecentFolder(at('/code/a'))
    const before = await store.getRecentOpened()
    await store.replaceRecentFolder(at('~/b'), at('/home/me/b'))
    expect(await store.getRecentOpened()).toEqual([before[0], { entry: at('/home/me/b'), openedAt: before[1]!.openedAt }])
    // The folder was listed already under its full path: the two merge, and the newer place stays.
    await store.replaceRecentFolder(at('/code/a'), at('/home/me/b'))
    expect((await store.getRecentOpened()).map((row) => row.entry)).toEqual([at('/home/me/b')])
  })
})

describe('the ID of a picked folder', () => {
  // A stored handle is compared with `isSameEntry`, which a value of the test database cannot hold. A name and a number stand in for the entry.
  const entry = (name: string, inode = 1) => ({ name, inode })
  const same = async (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const ID = /^[0-9a-f]{32}$/

  it('is made on first use, and is the same for the same folder every time after', async () => {
    const store = await open(new IDBFactory())
    const id = await store.folderId(entry('shop'), same)
    expect(id).toMatch(ID)
    expect(await store.folderId(entry('shop'), same)).toBe(id)
  })

  it('is another one for another folder of the same name', async () => {
    const store = await open(new IDBFactory())
    expect(await store.folderId(entry('shop', 1), same)).not.toBe(await store.folderId(entry('shop', 2), same))
  })

  it('is read again from the store, so another tab of the same folder gets it', async () => {
    const factory = new IDBFactory()
    const [first, second] = [await open(factory), await open(factory)]
    expect(await second.folderId(entry('shop'), same)).toBe(await first.folderId(entry('shop'), same))
  })

  it('is one for tabs that ask for it at the same moment', async () => {
    const factory = new IDBFactory()
    const tabs = [await open(factory), await open(factory), await open(factory)]
    const ids = await Promise.all(tabs.map((store) => store.folderId(entry('shop'), same)))
    expect(new Set(ids).size).toBe(1)
  })

  it('comes for a handle that a store of 0.2.0 remembers, which has none', async () => {
    const store = await open(new IDBFactory())
    await store.setFolder(entry('shop'))
    await store.rememberRecentFolder(entry('shop'), same)
    const id = await store.folderId(await store.getFolder(), same)
    expect(id).toMatch(ID)
    expect(await store.folderId((await store.getRecentFolders())[0], same)).toBe(id)
  })

  it(`is kept for the ${MAX_FOLDER_IDS} folders used last, and the one used longest ago goes first`, async () => {
    const store = await open(new IDBFactory())
    const first = await store.folderId(entry('first'), same)
    const second = await store.folderId(entry('second'), same)
    for (let i = 0; i < MAX_FOLDER_IDS - 2; i++) await store.folderId(entry(`folder ${i}`), same)
    // Used again, so it is not the oldest any more.
    expect(await store.folderId(entry('first'), same)).toBe(first)
    await store.folderId(entry('one more'), same)
    expect(await store.folderId(entry('first'), same)).toBe(first)
    expect(await store.folderId(entry('second'), same)).not.toBe(second)
  })

  it('is a new one when the comparison fails, and never the ID of another folder', async () => {
    const store = await open(new IDBFactory())
    const id = await store.folderId(entry('shop'), same)
    expect(await store.folderId(entry('shop'), () => Promise.reject(new Error('no')))).not.toBe(id)
  })

  it('leaves out stored entries that are not a handle with an ID', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = factory.open('anatomy', 1)
      request.onsuccess = () => resolve(request.result)
    })
    await new Promise<void>((resolve) => {
      const tx = db.transaction(['meta'], 'readwrite')
      tx.objectStore('meta').put([{ handle: entry('shop'), id: 'not an id' }, 'broken', null], 'folderIds')
      tx.oncomplete = () => resolve()
    })
    db.close()
    const id = await store.folderId(entry('shop'), same)
    expect(id).toMatch(ID)
    expect(await store.folderId(entry('shop'), same)).toBe(id)
  })
})
