import 'fake-indexeddb/auto'
import { act, render, screen, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import shopRaw from '../../e2e/fixtures/url-shortener.board.json?raw'
import type { Board } from '../board/schema'
import type * as db from '../workspace/db'
import { openStore, type BoardStore } from '../workspace/db'
import { FILES, withStore, type Folder, type FolderAccess } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess } from '../workspace/memoryFolder'
import { AppStoreProvider } from './AppStoreProvider'
import { useAppStore } from './store'
import { WorkspaceProvider } from './workspace'
import { useWorkspace } from './workspaceContext'
import type { WorkspaceApi } from './workspaceContext'

// What the page opens by itself at start, and what it must not open once the user was faster. `startSource` finds it
// (startup.test.ts), and the workspace opens it.

const refund = JSON.parse(refundRaw) as Board
const shop = JSON.parse(shopRaw) as Board
const folderOf = (raw: string) => createMemoryFolder('project', new Map([[FILES.board, { text: raw, lastModified: 1 }]]))

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
})

/** The store that the next start opens. It reads what was open last, and gives it when the test lets it go. */
function holdLastOpened() {
  let go = () => {}
  const held = new Promise<void>((resolve) => {
    go = resolve
  })
  const asked = vi.fn()
  hold.current = (store) => ({
    ...store,
    async getLastOpened() {
      const last = await store.getLastOpened()
      asked()
      await held
      return last
    },
  })
  return { go, asked }
}
const hold = vi.hoisted(() => ({ current: undefined as ((store: BoardStore) => BoardStore) | undefined }))
vi.mock('../workspace/db', async (load) => {
  const real = await load<typeof db>()
  return {
    ...real,
    async openStore() {
      const store = await real.openStore()
      const wrap = hold.current
      hold.current = undefined
      return wrap ? wrap(store) : store
    },
  }
})

const api: { current: WorkspaceApi | undefined } = { current: undefined }
function Page() {
  const workspace = useWorkspace()
  useEffect(() => {
    api.current = workspace
  })
  const title = useAppStore((s) => s.board?.title)
  const warnings = useAppStore((s) => s.warnings)
  return (
    <>
      <h1>{title ?? 'No board'}</h1>
      <p data-testid="state">{workspace.starting ? 'starting' : 'started'}</p>
      <ul>
        {warnings.map((warning) => (
          <li key={warning.message}>{warning.message}</li>
        ))}
      </ul>
    </>
  )
}
const start = (access?: FolderAccess) =>
  render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Page />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
const shows = (title: string) => screen.findByRole('heading', { name: title })
const started = () => waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('started'))
const save = (board: Board) =>
  withStore(async (store) => {
    await store.saveBoard(board)
    await store.setLastOpened({ mode: 'file', boardId: board.id })
  })
/** Every step of the start that still runs is done when the store can be opened and closed once more. */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i++) (await openStore()).close()
  })
}

describe('the board the page opens at start', () => {
  it('is the one that was open last', async () => {
    await save(refund)
    start()
    await shows(refund.title)
  })

  it('is not opened over a board the user opened while the page started', async () => {
    await save(refund)
    const { go, asked } = holdLastOpened()
    start()
    await waitFor(() => expect(asked).toHaveBeenCalled())
    act(() => api.current!.openText('shop.json', shopRaw))
    await shows(shop.title)
    go()
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent(shop.title)
  })

  it('is not opened over a folder with no board that the user opened while the page started', async () => {
    await save(refund)
    const { go, asked } = holdLastOpened()
    start(memoryFolderAccess(createMemoryFolder('empty')))
    await waitFor(() => expect(asked).toHaveBeenCalled())
    act(() => api.current!.openFolder())
    await waitFor(() => expect(api.current!.folder).toEqual({ name: 'empty', state: 'missing' }))
    go()
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent('No board')
    expect(api.current!.folder).toEqual({ name: 'empty', state: 'missing' })
  })

  it('is not asked for, and no folder either, once the page is gone', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'folder' }))
    const access = memoryFolderAccess(undefined, folderOf(refundRaw))
    const recall = vi.spyOn(access, 'recall')
    const { go, asked } = holdLastOpened()
    const { unmount } = start(access)
    await waitFor(() => expect(asked).toHaveBeenCalled())
    unmount()
    go()
    await settle()
    expect(recall).not.toHaveBeenCalled()
  })

  it('is not opened when the page goes while its folder is found', async () => {
    const folder = folderOf(refundRaw)
    const read = vi.spyOn(folder, 'read')
    let give = (_found: { folder: Folder }) => {}
    const launched = vi.fn(
      () =>
        new Promise<{ folder: Folder }>((resolve) => {
          give = resolve
        }),
    )
    const { unmount } = start({ ...memoryFolderAccess(undefined), launched })
    await waitFor(() => expect(launched).toHaveBeenCalled())
    unmount()
    give({ folder })
    await settle()
    expect(read).not.toHaveBeenCalled()
  })

  it('is said nothing about when this browser has lost it, though a board the user asks for is', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'file', boardId: 'lost' }))
    start()
    await started()
    await settle()
    expect(screen.queryByRole('listitem')).toBeNull()
    act(() => api.current!.openSaved('lost'))
    expect(await screen.findByRole('listitem')).toHaveTextContent('The board "lost" saved in this browser could not be read')
  })
})

describe('the folder that the command named', () => {
  it('opens before the board that was open last', async () => {
    await save(refund)
    start({ ...memoryFolderAccess(undefined), launched: async () => ({ folder: folderOf(shopRaw) }) })
    await shows(shop.title)
    expect(api.current!.folder).toEqual({ name: 'project', state: 'open' })
  })

  it('that has no board shows so', async () => {
    start({ ...memoryFolderAccess(undefined), launched: async () => ({ folder: createMemoryFolder('empty') }) })
    await waitFor(() => expect(api.current!.folder).toEqual({ name: 'empty', state: 'missing' }))
  })

  it('that was refused is said beside the board that opens instead', async () => {
    await save(refund)
    start({ ...memoryFolderAccess(undefined), launched: async () => ({ notice: 'Run anatomy again.' }) })
    await shows(refund.title)
    expect(await screen.findByRole('listitem')).toHaveTextContent('Run anatomy again.')
  })
})
