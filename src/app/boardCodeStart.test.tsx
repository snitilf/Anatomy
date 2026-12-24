import 'fake-indexeddb/auto'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openBoardNotes } from '../test/boardNotes'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'

// A start where the code that needs an open board has not loaded yet: the test setup loads it for every other test.
// Each test takes a fresh copy of the app, so nothing is loaded when it starts.

const SECOND = 'The second board'
const secondRaw = JSON.stringify({ ...(JSON.parse(refundRaw) as object), id: 'second-board', title: SECOND })

const persist = vi.fn(async () => true)

beforeEach(() => {
  vi.resetModules()
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  openBoardNotes()
  sessionStorage.clear()
  persist.mockClear()
  Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true })
})
afterEach(() => {
  Reflect.deleteProperty(navigator, 'storage')
  vi.doUnmock('./boardScript')
})

async function fresh() {
  const [{ AppStoreProvider }, { Shell }, { WorkspaceProvider }, { useWorkspace }, memory, kit, code] = await Promise.all([
    import('./AppStoreProvider'),
    import('./Shell'),
    import('./workspace'),
    import('./workspaceContext'),
    import('../test/memoryFolder'),
    import('../test/workspaceKit'),
    import('./boardCode'),
  ])
  function OpenFile() {
    const { openText } = useWorkspace()
    return (
      <>
        <button onClick={() => openText('refund.board.json', refundRaw)}>Open the file</button>
        <button onClick={() => openText('second.board.json', secondRaw)}>Open a second file</button>
      </>
    )
  }
  const page = (access: ReturnType<typeof memory.memoryFolderAccess>, more?: ReactNode) =>
    render(
      <AppStoreProvider>
        <WorkspaceProvider folderAccess={access}>
          <Shell />
          <OpenFile />
          {more}
        </WorkspaceProvider>
      </AppStoreProvider>,
    )
  return { page, memory, kit, code }
}

describe('a start before the board code has loaded', () => {
  it('opens the board of a folder, and the notes of its layer', async () => {
    const { page, memory, kit, code } = await fresh()
    const folder = kit.repo()
    kit.put(folder, 'layer.json', JSON.stringify({ ...kit.NOTHING, notes: [kit.noteOf('Kept from before', 'note-aaaaaa')] }))
    expect(code.loadedBoardCode()).toBeUndefined()
    page(memory.memoryFolderAccess(folder))
    await kit.opened()
    await waitFor(() => expect(kit.onPage('Kept from before')).not.toBeNull())
    expect(code.loadedBoardCode()).toBeDefined()
  })

  it('opens a file that is chosen before the code has loaded', async () => {
    const { page, memory, kit, code } = await fresh()
    page(memory.memoryFolderAccess(undefined))
    expect(code.loadedBoardCode()).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    await kit.opened()
    expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: kit.refund.title })).not.toBeNull()
  })

  it('shows and remembers the last of two boards that are opened before the code has loaded', async () => {
    const { page, memory, code } = await fresh()
    page(memory.memoryFolderAccess(undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open a second file' }))
    expect(code.loadedBoardCode()).toBeUndefined()
    const inspector = within(await screen.findByTestId('inspector'))
    expect(await inspector.findByRole('heading', { name: SECOND })).not.toBeNull()
    const { withStore } = await import('../workspace/folder')
    await waitFor(async () => expect(await withStore((store) => store.getLastOpened())).toEqual({ mode: 'file', boardId: 'second-board' }))
    expect(inspector.getByRole('heading', { name: SECOND })).not.toBeNull()
  })

  it('asks the browser to keep the store in the click itself, before the code has loaded', async () => {
    const { page, memory, code } = await fresh()
    page(memory.memoryFolderAccess(undefined))
    expect(code.loadedBoardCode()).toBeUndefined()
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    expect(persist).toHaveBeenCalledOnce()
  })

  it('says so when the code cannot load, and loads again at the next try', async () => {
    let attempts = 0
    vi.doMock('./boardScript', async (original) => {
      attempts += 1
      if (attempts === 1) throw new Error('offline')
      return original()
    })
    const { page, memory, kit } = await fresh()
    page(memory.memoryFolderAccess(undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    expect(await screen.findByText('Could not open the board. Try again.')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    await kit.opened()
    expect(attempts).toBe(2)
  })
})
