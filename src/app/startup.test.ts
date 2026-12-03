import { describe, expect, it, vi } from 'vitest'
import type { LastOpened } from '../workspace/db'
import { createMemoryFolder, memoryFolderAccess } from '../workspace/memoryFolder'
import { startSource } from './startup'

const opened = (last: LastOpened | undefined) => () => Promise.resolve(last)
const shop = (permission: 'granted' | 'prompt' | 'denied' = 'granted') => createMemoryFolder('shop', undefined, { permission })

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

  it('is the folder that was open last, when the browser still allows it', async () => {
    const folder = shop()
    const permission = vi.spyOn(folder, 'permission')
    const source = await startSource({ lastOpened: opened({ mode: 'folder' }), access: remembers(folder).access })
    expect(source).toEqual({ kind: 'folder', folder })
    // The browser asks only in a click, so the start never asks.
    expect(permission.mock.calls).toEqual([[false]])
  })

  it.each(['prompt', 'denied'] as const)('is a folder to open again, when the permission of the browser is %s', async (permission) => {
    const folder = shop(permission)
    const source = await startSource({ lastOpened: opened({ mode: 'folder' }), access: remembers(folder).access })
    expect(source).toEqual({ kind: 'reopen', folder })
  })

  it('is a folder to open again, when the permission cannot be read', async () => {
    const folder = shop()
    vi.spyOn(folder, 'permission').mockRejectedValue(new Error('no'))
    const source = await startSource({ lastOpened: opened({ mode: 'folder' }), access: remembers(folder).access })
    expect(source).toEqual({ kind: 'reopen', folder })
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
