import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import App from '../App'
import type { Board } from '../board/schema'
import { emptyLayer } from '../layer/model'
import { storedLayer } from '../layer/stored'
import { openStore } from '../workspace/db'
import { EXAMPLES } from './examples'
import { must } from '../util/must.ts'
import { boardMenu } from '../test/boardMenu'
import { press } from '../test/press'
import { installDialogStubs } from '../test/workspaceKit'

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

beforeAll(installDialogStubs)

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
  await screen.findByRole('heading', { name: 'See your project as a map.' })
  await waitFor(() => expect(document.body.textContent).toMatch(/run npx @snitilf\/anatomy in/i))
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
  await store.saveLayer(storedLayer(layer))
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

/** The downloaded file of a kept board. */
const downloaded = async () => {
  await waitFor(() => expect(downloads).toHaveLength(1))
  return JSON.parse(await text(must(downloads.pop()))) as { board: unknown; layer: unknown }
}

const button = (name: string) => screen.findByRole('button', { name })

/** The home page of a board that is open, by the menu of its title. */
async function goHome() {
  press(boardMenu())
  fireEvent.click(await button('Home'))
  await button(must(EXAMPLES[0]).title)
}

// The menu of the title lists no board that this browser keeps. These two tests hold that each one is reached another way.
it('reaches a board that only this browser keeps, and the notes on an example, from the home page', async () => {
  const example = must(EXAMPLES[1])
  const kept = JSON.parse(await example.load()) as Board
  const store = await openStore()
  await store.saveBoard(refund)
  await store.saveLayer(storedLayer({ ...emptyLayer(refund.id), notes: [note] }))
  await store.saveBoard(kept)
  await store.saveLayer(storedLayer({ ...emptyLayer(kept.id), notes: [{ ...note, text: 'Kept on the example' }] }))
  store.close()

  render(<App />)
  expect(await button(`Download ${refund.title}`)).toBeInTheDocument()
  expect(await button(`Delete ${refund.title}`)).toBeInTheDocument()
  const notes = async () => within(await screen.findByRole('region', { name: 'Notes' })).getByRole('button', { name: /^Notes/ })
  fireEvent.click(await button(`Open ${refund.title}`))
  if ((await notes()).getAttribute('aria-expanded') === 'false') fireEvent.click(await notes())
  expect(await screen.findByText(note.text)).toBeInTheDocument()
  await goHome()
  fireEvent.click(await button(example.title))
  expect(await screen.findByText('Kept on the example')).toBeInTheDocument()
})

it('reaches the notes on an example that cannot be read: to save them, and to delete them so that the example opens again', async () => {
  const example = must(EXAMPLES[1])
  const board = JSON.parse(await example.load()) as Board
  const unreadLayer = { format: 'anatomy-layer', schemaVersion: 99, boardId: board.id, notes: [{ text: 'Still mine' }] }
  const store = await openStore()
  await store.saveBoard(board)
  await store.saveLayer(unreadLayer as never)
  store.close()

  render(<App />)
  fireEvent.click(await button(example.title))
  // The line that says so has the way to save them.
  const said = (await screen.findByText(`Could not read your notes on "${board.title}", so it was not opened.`)).closest('[role]')!
  fireEvent.click(within(said as HTMLElement).getByRole('button', { name: 'Download' }))
  expect((await downloaded()).layer).toEqual(unreadLayer)
  // The home page lists the board from then on.
  fireEvent.click(await button(`Download ${board.title}`))
  expect((await downloaded()).layer).toEqual(unreadLayer)
  fireEvent.click(await button(`Delete ${board.title}`))
  fireEvent.click(within(await screen.findByRole('dialog', { name: `Delete ${board.title}?` })).getByRole('button', { name: 'Delete' }))
  await waitFor(async () => expect((await stored()).boards).toEqual([]))
  fireEvent.click(await button(example.title))
  expect(await screen.findByTestId('inspector')).toBeInTheDocument()
})

it('opens no example over notes of a board that this browser keeps and cannot read', async () => {
  const example = must(EXAMPLES[0])
  const kept = { ...(JSON.parse(await example.load()) as Board), schemaVersion: 999 }
  const layer = { ...emptyLayer(example.boardId), notes: [note] }
  const store = await openStore()
  await store.saveBoard(kept as never)
  await store.saveLayer(storedLayer(layer))
  store.close()

  render(<App />)
  fireEvent.click(await screen.findByRole('button', { name: example.title }))
  await waitFor(() => expect(document.body.textContent).toContain('so it was not opened'))
  const again = await openStore()
  const after = await again.loadBoard(example.boardId)
  again.close()
  expect(after?.layer).toEqual(layer)
  expect(after?.board).toEqual(kept)
})
