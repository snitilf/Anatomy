import { describe, expect, it, vi } from 'vitest'
import type { LastOpened } from '../workspace/db'
import { createMemoryFolder, memoryFolderAccess } from '../test/memoryFolder'
import { startSource } from './startup'

const opened = (last: LastOpened | undefined) => () => Promise.resolve(last)
const shop = () => createMemoryFolder('shop')

/** Access that remembers a folder. */
function remembers(folder: ReturnType<typeof shop> | undefined) {
  const access = memoryFolderAccess(undefined, folder)
  return { access, recall: vi.spyOn(access, 'recall') }
}

describe('what a page opens at start', () => {
  it('is nothing on a first visit, and no folder is asked for', async () => {
    const { access, recall } = remembers(shop())
    expect(await startSource({ lastOpened: opened(undefined), access })).toEqual({ kind: 'none' })
    expect(recall).not.toHaveBeenCalled()
  })

  it('is nothing when what was open last cannot be read', async () => {
    const { access, recall } = remembers(shop())
    const lastOpened = () => Promise.reject(new Error('storage broke'))
    expect(await startSource({ lastOpened, access })).toEqual({ kind: 'none' })
    expect(recall).not.toHaveBeenCalled()
  })

  it('is the board of this browser that was open last, and no folder is asked for', async () => {
    const { access, recall } = remembers(shop())
    expect(await startSource({ lastOpened: opened({ mode: 'file', boardId: 'refund' }), access })).toEqual({ kind: 'file', id: 'refund' })
    expect(recall).not.toHaveBeenCalled()
  })

  it('is the folder that was open last', async () => {
    const folder = shop()
    expect(await startSource({ lastOpened: opened({ mode: 'folder' }), access: remembers(folder).access })).toEqual({ kind: 'folder', folder })
  })

  it('is nothing when the folder is not remembered, cannot be recalled, or no folder can be opened here', async () => {
    const lastOpened = opened({ mode: 'folder' })
    expect(await startSource({ lastOpened, access: remembers(undefined).access })).toEqual({ kind: 'none' })
    const { access, recall } = remembers(shop())
    recall.mockRejectedValue(new Error('storage broke'))
    expect(await startSource({ lastOpened, access })).toEqual({ kind: 'none' })
    expect(await startSource({ lastOpened, access: undefined })).toEqual({ kind: 'none' })
  })
})

describe('what a page opens for its tab', () => {
  const blog = createMemoryFolder('blog')
  /** Access that remembers a folder, and whose ticket and tab give these answers, one after another. */
  function launches(...answers: ({ folder: ReturnType<typeof shop> } | { notice: string } | undefined)[]) {
    const left = [...answers]
    const launched = vi.fn(async () => left.shift())
    return { access: { ...memoryFolderAccess(undefined, shop()), launched }, launched }
  }

  it('is before what was open last, even when that cannot be read', async () => {
    for (const lastOpened of [opened({ mode: 'file', boardId: 'refund' }), opened(undefined), () => Promise.reject(new Error('storage broke'))]) {
      expect(await startSource({ lastOpened, access: launches({ folder: blog }).access })).toEqual({ kind: 'folder', folder: blog })
    }
  })

  it('is what was open last when neither a ticket nor the tab names a folder', async () => {
    const { access, launched } = launches(undefined)
    expect(await startSource({ lastOpened: opened({ mode: 'file', boardId: 'refund' }), access })).toEqual({ kind: 'file', id: 'refund' })
    expect(launched).toHaveBeenCalledOnce()
  })

  it('is the folder of the tab after a ticket that was refused, with the reason', async () => {
    const { access } = launches({ notice: 'Run anatomy again.' }, { folder: blog })
    expect(await startSource({ lastOpened: opened({ mode: 'folder' }), access })).toEqual({ kind: 'folder', folder: blog, notice: 'Run anatomy again.' })
  })

  it.each([
    ['nothing', opened(undefined), { kind: 'none' }],
    ['nothing that can be read', () => Promise.reject(new Error('storage broke')), { kind: 'none' }],
    ['a board of this browser', opened({ mode: 'file', boardId: 'refund' }), { kind: 'file', id: 'refund' }],
  ])('keeps the reason of a refused ticket when %s was open last', async (_name, lastOpened, source) => {
    const { access } = launches({ notice: 'Run anatomy again.' })
    expect(await startSource({ lastOpened, access })).toEqual({ ...source, notice: 'Run anatomy again.' })
  })

  it('is what was open last when the ticket and the tab cannot be read', async () => {
    const access = { ...memoryFolderAccess(undefined, shop()), launched: () => Promise.reject(new Error('no')) }
    expect(await startSource({ lastOpened: opened({ mode: 'file', boardId: 'refund' }), access })).toEqual({ kind: 'file', id: 'refund' })
  })
})

describe('what a page opens when the remembered folder is not there any more', () => {
  const lastOpened = opened({ mode: 'folder' })
  const goneFolder = () => ({ ...shop(), gone: async () => true })

  it('is gone with its path for a folder that says so', async () => {
    const access = memoryFolderAccess(undefined, goneFolder())
    expect(await startSource({ lastOpened, access })).toEqual({ kind: 'gone', name: 'shop', path: '/shop' })
  })

  it('is gone for a path that the bridge cannot open, as access says', async () => {
    const access = { ...memoryFolderAccess(undefined), recall: async () => ({ kind: 'gone' as const, name: 'shop', path: '/code/shop' }) }
    expect(await startSource({ lastOpened, access })).toEqual({ kind: 'gone', name: 'shop', path: '/code/shop' })
  })

  it('is the folder when it cannot tell, or fails to tell, and the folder is there', async () => {
    const folder = shop()
    expect(await startSource({ lastOpened, access: remembers(folder).access })).toEqual({ kind: 'folder', folder })
    const fails = { ...shop(), gone: () => Promise.reject(new Error('no')) }
    expect(await startSource({ lastOpened, access: memoryFolderAccess(undefined, fails) })).toEqual({ kind: 'folder', folder: fails })
    const there = { ...shop(), gone: async () => false }
    expect(await startSource({ lastOpened, access: memoryFolderAccess(undefined, there) })).toEqual({ kind: 'folder', folder: there })
  })

  it('keeps the reason of a refused ticket beside a folder that is gone', async () => {
    const access = { ...memoryFolderAccess(undefined, goneFolder()), launched: async () => ({ notice: 'Run anatomy again.' }) }
    expect(await startSource({ lastOpened, access })).toEqual({ kind: 'gone', name: 'shop', path: '/shop', notice: 'Run anatomy again.' })
  })
})
