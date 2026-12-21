import 'fake-indexeddb/auto'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import type { Board } from '../board/schema'
import { FILES, withStore } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess } from '../test/memoryFolder'
import { AppStoreProvider } from './AppStoreProvider'
import { EXAMPLES } from './examples'
import { Shell } from './Shell'
import { WorkspaceProvider } from './workspace'
import { useWorkspace } from './workspaceContext'

// The browser may clear a store that it was not asked to keep. Anatomy asks once, when a board is kept in the browser.

const persist = vi.fn(async () => true)

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  sessionStorage.clear()
  persist.mockClear()
  Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true })
})
afterEach(() => {
  Reflect.deleteProperty(navigator, 'storage')
})

function OpenFile() {
  const { openText } = useWorkspace()
  return <button onClick={() => openText('refund.board.json', refundRaw)}>Open the file</button>
}

function page(access = memoryFolderAccess(undefined)) {
  render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Shell />
        <OpenFile />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
}

const REFUND = (JSON.parse(refundRaw) as Board).title

// The page with no board has headings of its own, so a board is shown only once its own title is there.
const boardShown = (title: string) => screen.findByRole('heading', { level: 2, name: title })

describe('asking the browser to keep the store', () => {
  it('happens when an example is kept in the browser, once', async () => {
    page()
    const [first] = EXAMPLES
    fireEvent.click(await within(screen.getByRole('main')).findByRole('button', { name: first!.title }))
    await boardShown(first!.title)
    expect(persist).toHaveBeenCalledOnce()
  })

  it('happens when a file is opened, once for any number of boards', async () => {
    page()
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    await boardShown(REFUND)
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    expect(persist).toHaveBeenCalledOnce()
  })

  it('happens in the click itself for a board that this browser has kept already, before anything waits', async () => {
    const board = JSON.parse(refundRaw) as Board
    await withStore((store) => store.saveBoard(board))
    page()
    // The page lists what the browser kept before it takes the file.
    await screen.findByRole('button', { name: `Open ${board.title}` })
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    expect(persist).toHaveBeenCalledOnce()
  })

  it('does not happen when a folder opens, because its work is in its files', async () => {
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: refundRaw, lastModified: 1 }]]))
    page(memoryFolderAccess(folder))
    await boardShown(REFUND)
    expect(persist).not.toHaveBeenCalled()
  })

  it('does not happen for a file that is not a board, and shows nothing either way', async () => {
    function Bad() {
      const { openText } = useWorkspace()
      return <button onClick={() => openText('x.json', '{')}>Open a bad file</button>
    }
    render(
      <AppStoreProvider>
        <WorkspaceProvider folderAccess={memoryFolderAccess(undefined)}>
          <Shell />
          <Bad />
        </WorkspaceProvider>
      </AppStoreProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open a bad file' }))
    await act(async () => {})
    expect(persist).not.toHaveBeenCalled()
  })

  it('is not needed from a browser that cannot be asked, and fails quietly when the answer fails', async () => {
    Reflect.deleteProperty(navigator, 'storage')
    page()
    fireEvent.click(screen.getByRole('button', { name: 'Open the file' }))
    await boardShown(REFUND)
    Object.defineProperty(navigator, 'storage', { value: { persist: () => Promise.reject(new Error('no')) }, configurable: true })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
