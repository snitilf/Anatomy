import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import App from '../App'
import type { Board } from '../board/schema'
import { emptyLayer } from '../layer/model'
import { openStore } from '../workspace/db'
import { EXAMPLES } from './examples'
import { must } from '../util/must.ts'

// The command `anatomy` is the one way to open a project. What an earlier version kept in this browser stays, and can be saved as a file.

const refund = JSON.parse(refundRaw) as Board
const note = {
  id: 'note-aaaaaaaaaaaa',
  kind: 'note',
  text: 'Kept in this browser only',
  target: { type: 'board' },
  targetFingerprint: 'x',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as const

let downloads: Blob[] = []

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  downloads = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    downloads.push(blob as Blob)
    return 'blob:download'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const text = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(reader.error)
    reader.readAsText(blob)
  })

const stored = async () => {
  const store = await openStore()
  const all = { folder: await store.getFolder(), recent: await store.getRecentFolders(), boards: await store.listBoards() }
  store.close()
  return all
}

it('starts a browser that remembers a picked folder on the start page, which says to run anatomy, and keeps what it stored', async () => {
  // A browser with a folder picker, which an earlier version used: a handle is stored, and a folder was the last thing open.
  vi.stubGlobal('showDirectoryPicker', vi.fn())
  const handle = { kind: 'directory', name: 'shop' }
  const store = await openStore()
  await store.rememberRecentFolder(handle)
  await store.setFolder(handle)
  await store.setLastOpened({ mode: 'folder' })
  store.close()

  render(<App />)
  await screen.findByRole('heading', { name: 'Open a project folder to see its anatomy.' })
  await waitFor(() => expect(document.body.textContent).toMatch(/run anatomy in/i))
  expect(screen.queryByRole('button', { name: /open folder|reopen|open another folder|open file/i })).not.toBeInTheDocument()
  expect(document.querySelector('input[type="file"]')).toBeNull()
  const after = await stored()
  expect(after.folder).toEqual(handle)
  expect(after.recent).toEqual([handle])
})

it('saves any board that this browser keeps as a file, as it is stored, also one that no longer reads', async () => {
  const layer = { ...emptyLayer(refund.id), notes: [note] }
  const broken = { ...refund, id: 'broken-notes', title: 'A board with notes that do not read' }
  const unread = { format: 'anatomy-layer', schemaVersion: 99, boardId: broken.id, notes: [{ text: 'Still mine' }] }
  const store = await openStore()
  await store.saveBoard(refund)
  await store.saveLayer(layer)
  await store.saveBoard(broken)
  await store.saveLayer(unread as never)
  store.close()

  render(<App />)
  for (const [title, board, notes] of [
    [refund.title, refund, layer],
    [broken.title, broken, unread],
  ] as const) {
    fireEvent.click(await screen.findByRole('button', { name: `Download ${title}` }))
    await waitFor(() => expect(downloads).toHaveLength(1))
    const file = JSON.parse(await text(must(downloads.pop()))) as { format: string; board: unknown; layer: unknown }
    expect(file.format).toBe('anatomy-export')
    expect(file.board).toEqual(board)
    expect(file.layer).toEqual(notes)
  }
  expect((await stored()).boards.map((b) => b.id).sort()).toEqual([broken.id, refund.id].sort())
  // Downloading removed nothing: the row is still there.
  expect(within(document.body).getByRole('button', { name: `Delete ${broken.title}` })).toBeInTheDocument()
})

it('opens no example over notes of a board that this browser keeps and cannot read', async () => {
  const example = must(EXAMPLES[0])
  const kept = { ...(JSON.parse(await example.load()) as Board), schemaVersion: 999 }
  const layer = { ...emptyLayer(example.boardId), notes: [note] }
  const store = await openStore()
  await store.saveBoard(kept as never)
  await store.saveLayer(layer)
  store.close()

  render(<App />)
  // Its own title, not the row under Recent.
  fireEvent.click(await screen.findByRole('button', { name: example.title }))
  await waitFor(() => expect(document.body.textContent).toContain('so it was not opened'))
  const again = await openStore()
  const after = await again.loadBoard(example.boardId)
  again.close()
  expect(after?.layer).toEqual(layer)
  expect(after?.board).toEqual(kept)
})
