import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { folderAccess } from './access'
import { bridgeFolderAccess } from './bridge'
import { DB_NAME, MAX_RECENT_FOLDERS, MAX_WALL_FOLDERS, openStore, type BoardStore } from './db'

const at = (path: string) => ({ bridgePath: path })
const paths = (from: number, to: number) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => `/code/${from + (to < from ? -i : i)}`)

const opened: BoardStore[] = []
async function open(factory = new IDBFactory()) {
  const store = await openStore(factory)
  opened.push(store)
  return store
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const store of opened.splice(0)) store.close()
})

/** Opens the folders `/code/1` to `/code/<last>` in turn, so the last one is the newest. */
async function remember(store: BoardStore, last: number) {
  for (const path of paths(1, last)) await store.rememberRecentFolder(at(path))
}

const olderOf = async (store: BoardStore) =>
  (await store.getAllOpened()).filter((item) => item.older).map((item) => (item.entry as { bridgePath: string }).bridgePath)
const allOf = async (store: BoardStore) => (await store.getAllOpened()).map((item) => (item.entry as { bridgePath: string }).bridgePath)

/** Puts a value into the `meta` store as an earlier page, or an edit by hand, would. */
async function put(factory: IDBFactory, key: string, value: unknown) {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = factory.open(DB_NAME)
    request.onsuccess = () => resolve(request.result)
  })
  await new Promise<void>((resolve) => {
    const tx = db.transaction(['meta'], 'readwrite')
    tx.objectStore('meta').put(value, key)
    tx.oncomplete = () => resolve()
  })
  db.close()
}

describe('the older folders', () => {
  it('take in the folder that falls off the end of the recent ones, newest first', async () => {
    const store = await open()
    await remember(store, MAX_RECENT_FOLDERS + 3)
    expect(await store.getRecentFolders()).toEqual(paths(8, 4).map(at))
    expect(await olderOf(store)).toEqual(paths(3, 1))
    expect(await allOf(store)).toEqual(paths(8, 1))
  })

  it('keep the time each folder was opened', async () => {
    const store = await open()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000)
    await remember(store, 1)
    clock.mockReturnValue(2000)
    for (const path of paths(2, MAX_RECENT_FOLDERS + 1)) await store.rememberRecentFolder(at(path))
    expect((await store.getAllOpened()).at(-1)).toEqual({ entry: at('/code/1'), openedAt: 1000, older: true })
  })

  it('are at most as many as the home page shows beside the recent ones', async () => {
    const store = await open()
    await remember(store, MAX_WALL_FOLDERS + 2)
    expect(await allOf(store)).toEqual(paths(MAX_WALL_FOLDERS + 2, 3))
  })

  it('give a folder back to the recent ones when it opens again, with no double', async () => {
    const store = await open()
    await remember(store, MAX_RECENT_FOLDERS + 2)
    await store.rememberRecentFolder(at('/code/1'))
    expect(await store.getRecentFolders()).toEqual(['/code/1', ...paths(7, 4)].map(at))
    expect(await olderOf(store)).toEqual(['/code/3', '/code/2'])
  })

  it('lose no folder when the older list is full and one of its folders opens again', async () => {
    const store = await open()
    await remember(store, MAX_WALL_FOLDERS)
    await store.rememberRecentFolder(at('/code/1'))
    expect((await allOf(store)).sort()).toEqual(paths(1, MAX_WALL_FOLDERS).sort())
  })

  it('lose a folder that is forgotten, as the recent ones do', async () => {
    const store = await open()
    await remember(store, MAX_RECENT_FOLDERS + 2)
    await store.forgetRecentFolder(at('/code/1'))
    await store.forgetRecentFolder(at('/code/7'))
    expect(await store.getRecentFolders()).toEqual(paths(6, 3).map(at))
    expect(await olderOf(store)).toEqual(['/code/2'])
  })

  it('are renamed with the recent ones, and leave no double', async () => {
    const store = await open()
    await remember(store, MAX_RECENT_FOLDERS + 3)
    await store.replaceRecentFolder(at('/code/2'), at('/real/2'))
    expect(await olderOf(store)).toEqual(['/code/3', '/real/2', '/code/1'])
    // Two older ones that turn out to be one folder are one.
    await store.replaceRecentFolder(at('/code/1'), at('/code/3'))
    expect(await olderOf(store)).toEqual(['/code/3', '/real/2'])
    // An older one that turns out to be a recent one is the recent one only.
    await store.replaceRecentFolder(at('/code/3'), at('/code/8'))
    expect(await olderOf(store)).toEqual(['/real/2'])
    expect(await store.getRecentFolders()).toEqual(paths(8, 4).map(at))
    // And a recent one that turns out to be an older one takes its place in the recent list.
    await store.replaceRecentFolder(at('/code/8'), at('/real/2'))
    expect(await allOf(store)).toEqual(['/real/2', ...paths(7, 4)])
  })

  it('hold no folder that the recent ones hold, such as one that a page of before them opened', async () => {
    const factory = new IDBFactory()
    const store = await open(factory)
    await remember(store, MAX_RECENT_FOLDERS + 2)
    // What such a page writes: the recent list only, with an older folder in it again.
    await put(factory, 'recentFolders', [at('/code/1'), at('/code/7')])
    expect(await allOf(store)).toEqual(['/code/1', '/code/7', '/code/2'])
  })

  it.each([
    ['nothing', undefined],
    ['a word', 'broken'],
    ['a record', { entry: at('/code/x') }],
    ['a list of what is no folder', [null, 3, 'x', { bridgePath: 4 }, { kind: 'directory', name: 'shop' }]],
  ])('are none when the stored value is %s, and the next folder that falls off still arrives', async (_name, value) => {
    const factory = new IDBFactory()
    const store = await open(factory)
    await remember(store, MAX_RECENT_FOLDERS)
    await put(factory, 'olderFolders', value)
    expect(await olderOf(store)).toEqual([])
    await store.rememberRecentFolder(at('/code/6'))
    expect(await olderOf(store)).toEqual(['/code/1'])
  })

  it('take in only folders that a path names', async () => {
    const store = await open()
    await store.rememberRecentFolder({ kind: 'directory', name: 'picked' })
    await remember(store, MAX_RECENT_FOLDERS)
    expect(await olderOf(store)).toEqual([])
  })

  it('are written with the recent ones at once, the older list first', async () => {
    const store = await open()
    await remember(store, MAX_RECENT_FOLDERS)
    const writes = vi.spyOn(IDBObjectStore.prototype, 'put')
    await store.rememberRecentFolder(at('/code/6'))
    expect(writes.mock.calls.map(([, key]) => key)).toEqual(['olderFolders', 'recentFolders'])
    expect(new Set(writes.mock.contexts.map((table) => (table as IDBObjectStore).transaction)).size).toBe(1)
  })

  it('and the recent ones are both as before when the write fails', async () => {
    const store = await open()
    await remember(store, MAX_RECENT_FOLDERS)
    const real = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      if (key === 'recentFolders') throw new DOMException('full', 'QuotaExceededError')
      return real.call(this, value, key)
    })
    await expect(store.rememberRecentFolder(at('/code/6'))).rejects.toMatchObject({ kind: 'quota' })
    vi.restoreAllMocks()
    expect(await store.getRecentFolders()).toEqual(paths(5, 1).map(at))
    expect(await olderOf(store)).toEqual([])
  })

  it('lose no folder when two tabs add at the same moment', async () => {
    const factory = new IDBFactory()
    const tabs = [await open(factory), await open(factory), await open(factory)]
    await remember(tabs[0]!, MAX_RECENT_FOLDERS)
    await Promise.all(tabs.map((store, i) => store.rememberRecentFolder(at(`/code/${i + 6}`))))
    expect((await allOf(tabs[0]!)).sort()).toEqual(paths(1, 8).sort())
  })
})

describe('the rows of the folders', () => {
  it('are the recent ones and then the older ones, each marked', async () => {
    const factory = new IDBFactory()
    vi.stubGlobal('indexedDB', factory)
    const store = await open(factory)
    await remember(store, MAX_RECENT_FOLDERS + 2)
    const rows = await folderAccess(bridgeFolderAccess('a'.repeat(64), async () => new Response(null, { status: 500 }))).recent!()
    expect(rows.map((row) => [row.path, row.older === true])).toEqual([...paths(7, 3).map((path) => [path, false]), ...paths(2, 1).map((path) => [path, true])])
    await rows.at(-1)!.forget()
    expect(await allOf(store)).toEqual(paths(7, 2))
  })
})
