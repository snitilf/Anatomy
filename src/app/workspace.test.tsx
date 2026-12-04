import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { createHash } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { parseBoard } from '../board/validate'
import { layoutStamp } from '../layer/fingerprint'
import { mergeLayers } from '../layer/merge'
import { makeExport, serializeExport } from '../layer/files'
import { emptyLayer, serializeLayer, type Layer } from '../layer/model'
import { StorageError } from '../workspace/db'
import {
  browserFolder,
  copyFile,
  FILES,
  parkedFile,
  versionOfText,
  type FileName,
  type DirectoryHandle,
  type FileVersion,
  type Folder,
  type FolderAccess,
  type SafetyCopy,
} from '../workspace/folder'
import type { BridgeEvents } from '../workspace/bridge'
import { createMemoryFolder, memoryFolderAccess, type MemoryFile } from '../workspace/memoryFolder'
import { folderKey, windowSaves } from '../workspace/saveLog'
import { agentFiles, agentReadme, README_MARK } from './agentReadme'
import { FIRST_BOARD_PROMPT } from './agentPrompts'
import { openBoardFile } from '../test/openFile'
import { AppStoreProvider } from './AppStoreProvider'
import { Shell } from './Shell'
import { AppStoreContext, createAppStore, useAppDispatch } from './store'
import { WorkspaceProvider } from './workspace'
import { useWorkspace } from './workspaceContext'
import { boardMenu } from '../test/boardMenu'

/** The folder access of a page that looks for its own, and what it hears of the server. */
const bridge = vi.hoisted(() => ({ access: undefined as FolderAccess | undefined, events: undefined as BridgeEvents | undefined }))
vi.mock(import('../workspace/folder'), async (original) => ({
  ...(await original()),
  detectFolderAccess: (_ask, _win, _doc, events) => {
    bridge.events = events
    return bridge.access
  },
}))

const refund = JSON.parse(refundRaw) as { title: string; components: { id: string; label: string }[] }
const panel = () => within(screen.getByTestId('inspector'))
const opened = async () => within(await screen.findByTestId('inspector')).findByRole('heading', { name: refund.title })

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  })
})

beforeEach(() => {
  bridge.access = undefined
  localStorage.clear()
  globalThis.indexedDB = new IDBFactory()
})

function repo(files: Record<string, string> = { [FILES.board]: refundRaw }) {
  let time = 1000
  const map = new Map<string, MemoryFile>(Object.entries(files).map(([name, text]) => [name, { text, lastModified: time }]))
  return createMemoryFolder('shop', map, { clock: () => ++time })
}

function app(access: ReturnType<typeof memoryFolderAccess>) {
  return render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Shell />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
}

/** A folder in memory as the browser hands it over, with these files and folders in it. */
function directory(name: string, files: Record<string, string> = {}, dirs: Record<string, DirectoryHandle> = {}): DirectoryHandle {
  const texts = new Map(Object.entries(files))
  const children = new Map(Object.entries(dirs))
  const missing = () => new DOMException('Missing', 'NotFoundError')
  return {
    kind: 'directory',
    name,
    async getDirectoryHandle(child, options) {
      let found = children.get(child)
      if (!found) {
        if (!options?.create) throw missing()
        found = directory(child)
        children.set(child, found)
      }
      return found
    },
    async getFileHandle(file, options) {
      if (!texts.has(file)) {
        if (!options?.create) throw missing()
        // As in the browser, opening a new file for a write creates it empty.
        texts.set(file, '')
      }
      return {
        getFile: async () => {
          const text = texts.get(file)
          if (text === undefined) throw missing()
          return new File([text], file, { lastModified: 1 })
        },
        createWritable: async () => {
          let text = ''
          return {
            write: async (data: string) => void (text += data),
            close: async () => void texts.set(file, text),
            abort: async () => undefined,
          }
        },
      }
    },
    async removeEntry(file) {
      if (!texts.delete(file)) throw missing()
    },
    async *keys() {
      yield* [...children.keys(), ...texts.keys()]
    },
    queryPermission: async () => 'granted',
    requestPermission: async () => 'granted',
  }
}

const layerOf = (folder: ReturnType<typeof repo>) => JSON.parse(folder.files.get(FILES.layer)?.text ?? 'null') as { notes: { text: string }[] } | null

async function addNote(text: string) {
  fireEvent.change(panel().getByRole('textbox', { name: 'Add a note' }), { target: { value: text } })
  fireEvent.click(panel().getByRole('button', { name: 'Add' }))
}

const MARKED = '<!-- Written by Anatomy, which replaces this file when the format changes. Delete this line to keep your own version. -->\n\n'

/** A promise that a test ends. */
function gated() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** Buttons that open what the menus open while a board is open: the folder the access picks next, and a saved board. */
function PickAgain() {
  const { openFolder, openSaved, openText, leave } = useWorkspace()
  const dispatch = useAppDispatch()
  return (
    <>
      <button onClick={openFolder}>Pick again</button>
      <button onClick={() => openSaved('other-board')}>Open saved</button>
      <button onClick={() => openText('example.json', otherBoard, 'example')}>Open example</button>
      <button onClick={() => leave(() => dispatch({ type: 'closed' }))}>Start screen</button>
    </>
  )
}

function appWithPicker(access: ReturnType<typeof memoryFolderAccess>) {
  return render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Shell />
        <PickAgain />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
}

/** The server of a folder stops when its layer is read. */
function stopsAtLayer(folder: Folder) {
  const working = folder.read.bind(folder)
  vi.spyOn(folder, 'read').mockImplementation((name) => {
    if (name === FILES.layer) return Promise.reject(new StorageError('stopped', 'Anatomy stopped.'))
    return working(name)
  })
}

const otherBoard = JSON.stringify({ ...JSON.parse(refundRaw), id: 'other-board', title: 'Another board' })

describe('folder mode with a file that is too large', () => {
  it('reports a board over the limit without reading it, and opens the board when a valid one is written', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const folder = repo({ [FILES.board]: 'x'.repeat(1_200_000) })
      const read = vi.spyOn(folder, 'read')
      app(memoryFolderAccess(folder))
      fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
      expect(await screen.findByText('The file is 1,200,000 bytes. The limit is 1,000,000 bytes.')).toBeInTheDocument()
      await expect(read.mock.results[0]!.value).rejects.toMatchObject({ name: 'FileTooLargeError' })
      // The folder is still watched: the next board the agent writes opens.
      await folder.write(FILES.board, refundRaw)
      await act(() => vi.advanceTimersByTimeAsync(6100))
      expect(await opened()).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the board of a folder whose layer is far over the limit, keeps that file, and stays unsaved', async () => {
    const folder = repo({ [FILES.board]: refundRaw, [FILES.layer]: 'x'.repeat(17_000_000) })
    const read = vi.spyOn(folder, 'read')
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    expect(await screen.findByText('Anatomy cannot read layer.json, so it will not replace it. Your changes stay on this page.')).toBeInTheDocument()
    await addNote('Only in this page')
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. Anatomy could not write to the folder.')
    await expect(read.mock.results.find((_, n) => read.mock.calls[n]![0] === FILES.layer)!.value).rejects.toMatchObject({ name: 'FileTooLargeError' })
    expect(folder.files.get(FILES.layer)?.text).toBe('x'.repeat(17_000_000))
    expect(asksToStay()).toBe(true)
    // Somebody takes the file away.
    folder.files.delete(FILES.layer)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(layerOf(folder)?.notes.map((n) => n.text)).toEqual(['Only in this page']))
  })

  it('does not write the open board layer into a folder that stops while its layer is read, and keeps that file', async () => {
    const first = repo()
    const kept = serializeLayer(emptyLayer('other-board'))
    const second = repo({ [FILES.board]: otherBoard, [FILES.layer]: kept })
    const access = memoryFolderAccess(first)
    appWithPicker(access)
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await addNote('Belongs to the first board')
    await waitFor(() => expect(layerOf(first)?.notes).toHaveLength(1), { timeout: 10_000 })
    stopsAtLayer(second)

    access.pick = async () => second
    fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
    expect(await screen.findByText(/could not read layer\.json in shop/)).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(second.files.get(FILES.layer)?.text).toBe(kept)
    expect([...second.files.keys()]).toEqual([FILES.board, FILES.layer])
  })

  it('keeps watching the open folder when the next folder cannot be opened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const first = repo()
      const second = repo({ [FILES.board]: otherBoard })
      stopsAtLayer(second)
      const access = memoryFolderAccess(first)
      appWithPicker(access)
      fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
      await opened()
      access.pick = async () => second
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      expect(await screen.findByText(/could not read layer\.json in shop/)).toBeInTheDocument()

      const next = JSON.parse(refundRaw) as { revision: number; components: { summary: string }[] }
      next.revision = 2
      next.components[0]!.summary = 'Says something new.'
      await first.write(FILES.board, JSON.stringify(next))
      await act(() => vi.advanceTimersByTimeAsync(6100))
      fireEvent.click(await panel().findByRole('tab', { name: /Review/ }))
      expect(await panel().findByRole('heading', { name: 'Changed in revision 2' })).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('never writes the first board layer into the folder it switches to while that layer is being read', async () => {
    const first = repo()
    const writes: string[] = []
    const second = createMemoryFolder(
      'second',
      new Map([
        [FILES.board, { text: otherBoard, lastModified: 1 }],
        [FILES.layer, { text: JSON.stringify({ format: 'anatomy-layer', version: 2, boardId: 'other-board', notes: [] }), lastModified: 1 }],
      ]),
      { onWrite: (files) => writes.push(files.get(FILES.layer)?.text ?? '') },
    )
    const slow = second.read.bind(second)
    second.read = async (name) => {
      if (name === FILES.layer) await new Promise((resolve) => setTimeout(resolve, 1200))
      return slow(name)
    }
    const access = memoryFolderAccess(first)
    appWithPicker(access)
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await addNote('Belongs to the first board')
    await waitFor(() => expect(layerOf(first)?.notes).toHaveLength(1), { timeout: 10_000 })

    access.pick = async () => second
    fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
    expect(await within(await screen.findByTestId('inspector')).findByRole('heading', { name: 'Another board' }, { timeout: 5000 })).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(writes.join('')).not.toContain('Belongs to the first board')
  })

  it('keeps a helper file over 2 MB without reading it, and still writes the others', async () => {
    const big = MARKED + 'x'.repeat(2_000_001)
    const folder = repo({ 'guide/ask.md': big })
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    const read = vi.spyOn(folder, 'read')
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Copy prompt' }))
    await waitFor(() => expect(folder.files.get(FILES.readme)?.text).toMatch(/^<!-- Written by Anatomy/))
    await waitFor(() => expect(folder.files.get('guide/honesty.md')?.text).toContain('## Honesty rules'))
    expect(folder.files.get('guide/ask.md')?.text).toBe(big)
    const askRead = read.mock.calls.findIndex(([name]) => name === 'guide/ask.md')
    expect(askRead).toBeGreaterThanOrEqual(0)
    await expect(read.mock.results[askRead]!.value).rejects.toMatchObject({ name: 'FileTooLargeError' })
  })
})

describe('agent files on open', () => {
  const openIt = async (folder: ReturnType<typeof repo>) => {
    const view = app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    expect(await opened()).toBeInTheDocument()
    return view
  }
  const helperWrites = (write: { mock: { calls: unknown[][] } }) => write.mock.calls.filter(([name]) => name !== FILES.layer)

  it('writes the files that are missing when a folder opens', async () => {
    const folder = repo()
    await openIt(folder)
    await waitFor(() => expect(folder.files.get(FILES.readme)?.text).toBe(agentReadme()))
    for (const file of agentFiles()) await waitFor(() => expect(folder.files.get(file.name)?.text).toBe(file.text))
    await waitFor(() => expect(folder.files.get(FILES.script)?.text).toMatch(/^\/\/ Written by Anatomy/))
  })

  it('refreshes a file with the marker, including one the user edited below it, and keeps one without', async () => {
    const edited = `${MARKED}# My notes under the marker\n`
    const mine = '# My own README\n'
    const folder = repo({
      [FILES.board]: refundRaw,
      [FILES.readme]: edited,
      'guide/honesty.md': `${MARKED}Old.\n`,
      'guide/ask.md': mine,
      [FILES.script]: 'console.log("mine")\n',
      [FILES.schema]: '{"title":"mine"}\n',
    })
    await openIt(folder)
    await waitFor(() => expect(folder.files.get(FILES.readme)?.text).toBe(agentReadme()))
    await waitFor(() => expect(folder.files.get('guide/honesty.md')?.text).toContain('## Honesty rules'))
    await waitFor(() => expect(folder.files.has('guide/writing.md')).toBe(true))
    expect(folder.files.get('guide/ask.md')?.text).toBe(mine)
    expect(folder.files.get(FILES.script)?.text).toBe('console.log("mine")\n')
    expect(folder.files.get(FILES.schema)?.text).toBe('{"title":"mine"}\n')
  })

  it('keeps a marked helper file over 2 MB without reading it, and still writes the others', async () => {
    const big = MARKED + 'x'.repeat(2_000_001)
    const folder = repo({ [FILES.board]: refundRaw, 'guide/ask.md': big })
    await openIt(folder)
    await waitFor(() => expect(folder.files.get(FILES.readme)?.text).toBe(agentReadme()))
    expect(folder.files.get('guide/ask.md')?.text).toBe(big)
  })

  it('writes after the click that grants permission', async () => {
    const folder = repo()
    folder.grant('prompt')
    const db = await import('../workspace/db').then((m) => m.openStore())
    await db.setLastOpened({ mode: 'folder' })
    db.close()
    const write = vi.spyOn(folder, 'write')
    app(memoryFolderAccess(undefined, folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen shop' }))
    expect(await opened()).toBeInTheDocument()
    await waitFor(() => expect(folder.files.get(FILES.readme)?.text).toBe(agentReadme()))
    expect(write).toHaveBeenCalled()
  })

  it('does not touch the folder while permission is still needed', async () => {
    const folder = repo()
    folder.grant('prompt')
    const db = await import('../workspace/db').then((m) => m.openStore())
    await db.setLastOpened({ mode: 'folder' })
    db.close()
    const write = vi.spyOn(folder, 'write')
    app(memoryFolderAccess(undefined, folder))
    await screen.findByRole('button', { name: 'Reopen shop' })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(write).not.toHaveBeenCalled()
    expect([...folder.files.keys()]).toEqual([FILES.board])
  })

  it('checks permission again before it writes, and writes nothing when it is no longer granted', async () => {
    const folder = repo()
    const write = vi.spyOn(folder, 'write')
    const read = vi.spyOn(folder, 'read')
    // The folder lets the open read the board, but the check inside the refresh finds that write permission is not granted.
    const asked = vi.spyOn(folder, 'permission').mockResolvedValue('prompt')
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    expect(await opened()).toBeInTheDocument()
    await waitFor(() => expect(asked).toHaveBeenCalledWith(false))
    // The refresh stops at the answer to that check, so what it would have written comes right after it.
    await asked.mock.results[0]!.value
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(read.mock.calls.some(([name]) => name === FILES.script)).toBe(false)
    // Opening a board with no saved layer saves its layer after a short pause. That is not an agent file, and it comes
    // whenever the pause ends, so only the agent files are counted.
    expect(helperWrites(write)).toEqual([])
  })

  it('keeps a README whose first line the user deleted, on open and on Copy prompt', async () => {
    const plain = agentReadme().slice(README_MARK.length).replace(/^\n+/, '')
    expect(plain.startsWith('# Anatomy')).toBe(true)
    const opened1 = repo({ [FILES.board]: refundRaw, [FILES.readme]: plain })
    const first = await openIt(opened1)
    await waitFor(() => expect(opened1.files.get(FILES.schema)).toBeDefined())
    await waitFor(() => expect(opened1.files.get(FILES.script)).toBeDefined())
    expect(opened1.files.get(FILES.readme)?.text).toBe(plain)
    first.unmount()

    const empty = repo({ [FILES.readme]: plain })
    app(memoryFolderAccess(empty))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Copy prompt' }))
    await waitFor(() => expect(empty.files.get(FILES.script)).toBeDefined())
    await waitFor(() => expect(empty.files.get(FILES.schema)).toBeDefined())
    expect(empty.files.get(FILES.readme)?.text).toBe(plain)
  })

  it('does not write a folder with no board, so opening a repository to look leaves it as it was', async () => {
    const folder = repo({})
    const write = vi.spyOn(folder, 'write')
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    // Copy prompt writes through the same code, so a refresh that ran would have written by the time it does.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    expect(write).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Copy prompt' }))
    await waitFor(() => expect(folder.files.get(FILES.script)).toBeDefined())
    expect(write.mock.calls.length).toBe(agentFiles().length + 1)
  })

  it('writes nothing when every file is current', async () => {
    const folder = repo()
    const first = await openIt(folder)
    await waitFor(() => expect(folder.files.get(FILES.script)).toBeDefined())
    for (const file of agentFiles()) await waitFor(() => expect(folder.files.get(file.name)?.text).toBe(file.text))
    first.unmount()
    const write = vi.spyOn(folder, 'write')
    const read = vi.spyOn(folder, 'read')
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    expect(await opened()).toBeInTheDocument()
    // The refresh has reached the last file it checks, so it had its chance to write.
    await waitFor(() => expect(read.mock.calls.some(([name]) => name === FILES.script)).toBe(true))
    await waitFor(() => expect(read.mock.calls.some(([name]) => name === FILES.schema)).toBe(true))
    expect(helperWrites(write)).toEqual([])
  })

  it('opens the board when a write fails', async () => {
    const folder = repo()
    // Only the agent files fail: a layer that cannot be saved is a different problem, and it says so.
    const write = vi
      .spyOn(folder, 'write')
      .mockImplementation((name) => (name === FILES.layer ? repo().write(name, '') : Promise.reject(new Error('disk full'))))
    const rejected = vi.fn()
    window.addEventListener('unhandledrejection', rejected)
    try {
      await openIt(folder)
      await waitFor(() => expect(write).toHaveBeenCalled())
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(rejected).not.toHaveBeenCalled()
      expect(screen.queryByRole('alert')).toBeNull()
    } finally {
      window.removeEventListener('unhandledrejection', rejected)
    }
  })

  it('opens the board when the layer cannot be written, and says that it could not be saved', async () => {
    const folder = repo()
    vi.spyOn(folder, 'write').mockRejectedValue(new Error('disk full'))
    await openIt(folder)
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved')
  })
})

describe('folder mode', () => {
  it('opens the board from the folder, saves the layer next to it, and opens it again after a reload', async () => {
    const folder = repo()
    const access = memoryFolderAccess(folder)
    const first = app(access)
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    expect(await opened()).toBeInTheDocument()
    // The layer is written as soon as the board opens, because it keeps the board the reader has seen.
    await waitFor(() => expect(layerOf(folder)?.notes).toEqual([]))

    await addNote('Kept in the repository')
    await waitFor(() => expect(layerOf(folder)?.notes.map((n) => n.text)).toEqual(['Kept in the repository']), { timeout: 10_000 })
    await waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
    // The name of the board says which folder it is in.
    expect(boardMenu()).toHaveAttribute('aria-description', 'From shop')
    first.unmount()

    app(access)
    expect(await opened()).toBeInTheDocument()
    expect(within(panel().getByRole('region', { name: 'Notes' })).getByText('Kept in the repository')).toBeInTheDocument()
  })

  it('asks for a click to reopen a remembered folder that needs permission again', async () => {
    const folder = repo()
    folder.grant('prompt')
    const access = memoryFolderAccess(undefined, folder)
    const db = await import('../workspace/db').then((m) => m.openStore())
    await db.setLastOpened({ mode: 'folder' })
    db.close()
    app(access)
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen shop' }))
    expect(await opened()).toBeInTheDocument()
  })

  it('says when the folder has no board, and opens the board as soon as the agent writes it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const folder = repo({})
      app(memoryFolderAccess(folder))
      fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
      expect(await screen.findByRole('heading', { name: 'shop has no board yet.' })).toBeInTheDocument()
      const main = within(screen.getByRole('main'))
      expect(main.getByText(/The map opens here/)).toHaveTextContent('Copy the prompt for your agent. The map opens here when it writes the board.')
      expect(main.getByRole('button', { name: 'How to make a board' })).toBeInTheDocument()
      // Copy prompt writes the format next to the board and copies the prompt that points the agent at it.
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
      fireEvent.click(main.getByRole('button', { name: 'Copy prompt' }))
      await waitFor(() => expect(folder.files.get(FILES.readme)?.text).toMatch(/^<!-- Written by Anatomy[^]*# Anatomy\n/))
      // The topics go next to it, in .anatomy/guide, with the JSON Schema.
      await waitFor(() => expect(folder.files.get('guide/ask.md')?.text).toMatch(/^<!-- Written by Anatomy[^]*## Ask before you write/))
      expect(JSON.parse(folder.files.get('board.schema.json')!.text)).toMatchObject({ title: 'Anatomy board, version 1' })
      // It also writes the anatomy tool that the README tells the agent to run.
      await waitFor(() => expect(folder.files.get(FILES.script)?.text).toMatch(/^\/\/ Written by Anatomy[^]*node:fs/))
      expect(writeText).toHaveBeenCalledWith('Read .anatomy/README.md, then write .anatomy/board.json that explains: ')
      await folder.write(FILES.board, refundRaw)
      await act(() => vi.advanceTimersByTimeAsync(4100))
      expect(await opened()).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps a topic file the user took over, and refreshes one Anatomy wrote before', async () => {
    const mine = '# My own way to ask\n'
    const older = '<!-- Written by Anatomy, which replaces this file when the format changes. Delete this line to keep your own version. -->\n\nOld.\n'
    const folder = repo({ 'guide/ask.md': mine, 'guide/honesty.md': older })
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Copy prompt' }))
    await waitFor(() => expect(folder.files.get('guide/honesty.md')?.text).toContain('## Honesty rules'))
    expect(folder.files.get('guide/ask.md')?.text).toBe(mine)
    // Nothing lands outside .anatomy: every name the app wrote is a file in it or in its guide folder.
    for (const name of folder.files.keys()) expect(name).toMatch(/^(?:guide\/)?[a-z0-9][a-z0-9.-]*$/i)
  })

  it('shows a new revision through the update review and keeps the notes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const folder = repo()
      app(memoryFolderAccess(folder))
      fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
      await opened()
      await addNote('Still mine')
      const next = JSON.parse(refundRaw) as { revision: number; components: { summary: string }[] }
      next.revision = 2
      next.components[0]!.summary = 'Says something new.'
      await folder.write(FILES.board, JSON.stringify(next))
      await act(() => vi.advanceTimersByTimeAsync(4100))
      fireEvent.click(await panel().findByRole('tab', { name: /Review/ }))
      expect(await panel().findByRole('heading', { name: 'Changed in revision 2' })).toBeInTheDocument()
      fireEvent.click(panel().getByRole('tab', { name: 'Details' }))
      expect(within(panel().getByRole('region', { name: 'Notes' })).getByText('Still mine')).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens a layer from a later version without the fields it does not know, and keeps the whole file as a copy', async () => {
    const at = '2026-01-01T00:00:00.000Z'
    const later = {
      format: 'anatomy-layer',
      schemaVersion: 2,
      boardId: JSON.parse(refundRaw).id,
      positions: {},
      sizes: {},
      links: [],
      marks: [],
      proposals: [],
      reconnects: [],
      archive: [],
      answers: [],
      notes: [
        {
          id: 'note-later01',
          kind: 'note',
          text: 'Written by a later version',
          target: { type: 'board' },
          targetFingerprint: 'x',
          createdAt: at,
          updatedAt: at,
        },
      ],
      somethingNew: { kept: true },
    }
    const text = JSON.stringify(later)
    const folder: Folder & { files: Map<string, MemoryFile> } = repo({ [FILES.board]: refundRaw, [FILES.layer]: text })
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    expect(within(panel().getByRole('region', { name: 'Notes' })).getByText('Written by a later version')).toBeInTheDocument()
    const copy = copyFile(await versionOfText(text))
    expect(folder.files.get(copy)?.text).toBe(text)
    expect(await screen.findByText(`Some saved work is from a newer version of Anatomy. It was kept as ${copy}.`)).toBeInTheDocument()
  })

  it('keeps a layer file that is no layer as a copy and starts a new one', async () => {
    const folder: Folder & { files: Map<string, MemoryFile> } = repo({ [FILES.board]: refundRaw, [FILES.layer]: '{ not json' })
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    const copy = copyFile(await versionOfText('{ not json'))
    expect(folder.files.get(copy)?.text).toBe('{ not json')
    expect(await screen.findByText(`layer.json could not be read, so it was kept as ${copy} and a new one starts.`)).toBeInTheDocument()
  })
})

/** The watched line, read as one line of text however its spans split it. */
const watchedLine = (text: string) => (_: string, el: Element | null) => el?.hasAttribute('data-watching') === true && el.textContent === text

describe('the watched file', () => {
  it('says which file it watches while the folder has no board, and in the sidebar once the board opens', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const folder = repo({})
      app(memoryFolderAccess(folder))
      fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
      await screen.findByRole('heading', { name: 'shop has no board yet.' })
      expect(within(screen.getByRole('main')).getByText(watchedLine('Watching shop/.anatomy/board.json'))).toBeInTheDocument()
      await folder.write(FILES.board, refundRaw)
      await act(() => vi.advanceTimersByTimeAsync(4100))
      expect(await opened()).toBeInTheDocument()
      expect(panel().getByText(watchedLine('Watching shop/.anatomy/board.json'))).toBeInTheDocument()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says nothing about watching a board that came from a file', async () => {
    app(memoryFolderAccess(repo()))
    act(() => {
      openBoardFile(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    expect(document.querySelector('[data-watching]')).toBeNull()
  })
})

describe('How to make a board with a folder open', () => {
  it('teaches the folder loop: the short prompt, no downloads, and the map opening here', async () => {
    const folder = repo({})
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'How to make a board' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'How to make a board', hidden: true }))
    // The same prompt as Copy prompt on the screen behind it.
    const field = dialog.getByRole('textbox', { name: 'Prompt for your agent', hidden: true })
    expect(field).toHaveValue(FIRST_BOARD_PROMPT)
    // The short prompt is one line, two in a narrow dialog: the field is that tall, not a well around it.
    expect(field).toHaveAttribute('rows', '2')
    expect(dialog.queryByRole('button', { name: /^Download/, hidden: true })).not.toBeInTheDocument()
    const steps = dialog.getAllByRole('listitem', { hidden: true }).map((li) => li.textContent ?? '')
    expect(steps).toHaveLength(3)
    expect(steps[1]).toBe('Give it to your agent in the shop folder.')
    expect(steps[2]).toMatch(/opens here/)
    expect(steps[2]).toContain('.anatomy/board.json')
    // Copying writes the guide the prompt points at, as Copy prompt does.
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    fireEvent.click(dialog.getByRole('button', { name: 'Copy prompt', hidden: true }))
    await waitFor(() => expect(folder.files.get(FILES.readme)?.text).toMatch(/^<!-- Written by Anatomy/))
  })
})

describe('the save line when browser storage fails at start', () => {
  it('names the problem and offers no Try again, because nothing was queued to write', async () => {
    vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
      throw new Error('storage broke')
    })
    app(memoryFolderAccess(repo()))
    act(() => {
      openBoardFile(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Not saved')
    expect(alert).toHaveTextContent('The browser could not save')
    expect(within(alert).getByRole('button', { name: 'Download a copy' })).toBeInTheDocument()
    expect(within(alert).queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('offers Try again after a write fails that a second try can fix', async () => {
    app(memoryFolderAccess(repo()))
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    act(() => {
      openBoardFile(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    put.mockRestore()
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

/** What a close or a reload asks the page. True when the page asks the browser to show its leave prompt. */
function asksToStay() {
  const event = new Event('beforeunload', { cancelable: true })
  act(() => void window.dispatchEvent(event))
  return event.defaultPrevented
}

describe('leaving with work that is not saved', () => {
  it('asks while a folder write has failed, and no longer once it is saved', async () => {
    const folder = repo()
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
    await waitFor(() => expect(asksToStay()).toBe(false))
    const write = vi.spyOn(folder, 'write').mockRejectedValue(new Error('disk full'))
    await addNote('Not on the disk yet')
    await screen.findByRole('alert')
    // Asking also tries the write once more, and that one fails too.
    write.mockClear()
    expect(asksToStay()).toBe(true)
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    const again = await screen.findByRole('button', { name: 'Try again' })
    write.mockRestore()
    fireEvent.click(again)
    await waitFor(() => expect(layerOf(folder)?.notes.map((n) => n.text)).toEqual(['Not on the disk yet']))
    await waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
    await waitFor(() => expect(asksToStay()).toBe(false))
  })

  it('writes what waits at once when the page is asked to leave', async () => {
    const folder = repo()
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
    const known = await versionOfText(folder.files.get(FILES.layer)!.text)
    const write = vi.spyOn(folder, 'write')
    await addNote('Written on the way out')
    write.mockClear()
    expect(asksToStay()).toBe(true)
    expect(write).toHaveBeenCalledWith(FILES.layer, expect.stringContaining('Written on the way out'), { ifVersion: known })
    await waitFor(() => expect(asksToStay()).toBe(false))
  })

  it('does not ask when storage failed at start and there is no work, and asks once there is', async () => {
    vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
      throw new Error('storage broke')
    })
    app(memoryFolderAccess(repo()))
    act(() => {
      openBoardFile(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    await screen.findByRole('alert')
    expect(asksToStay()).toBe(false)
    await addNote('Only in this page')
    await waitFor(() => expect(asksToStay()).toBe(true))
  })
})

describe('a layer file that somebody else writes', () => {
  const NOTHING = { ...emptyLayer((JSON.parse(refundRaw) as { id: string }).id) }
  const at = '2026-01-01T00:00:00.000Z'
  const noteOf = (text: string, id: string) =>
    ({ id, kind: 'note', text, target: { type: 'board' }, targetFingerprint: 'x', createdAt: at, updatedAt: at }) as const
  const mine = (folder: ReturnType<typeof repo>) => layerOf(folder)?.notes.map((n) => n.text)
  const onPage = (text: string) => within(panel().getByRole('region', { name: 'Notes' })).queryByText(text)
  const saved = () => waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
  const put = (folder: ReturnType<typeof repo>, name: FileName, text: string) => folder.files.set(name, { text, lastModified: 5 })
  const sha = (text: string) => createHash('sha256').update(text).digest('hex') as FileVersion
  /** Another window of this browser saves the layer in the folder. Like every save, it tells the windows of the folder. */
  const addThere = (folder: ReturnType<typeof repo>, change: (layer: Layer) => Layer) => {
    const before = folder.files.get(FILES.layer)!.text
    const text = serializeLayer(change(JSON.parse(before) as Layer))
    put(folder, FILES.layer, text)
    windowSaves.announce(folderKey(folder), sha(before), sha(text))
  }
  const plus = (text: string, id: string) => (layer: Layer) => ({ ...layer, notes: [...layer.notes, noteOf(text, id)] })
  const bad = '{ not json'
  const copyOf = async (text: string) => copyFile(await versionOfText(text))
  const notice = async () => screen.queryByText(`layer.json could not be read, so it was kept as ${await copyOf(bad)} and a new one starts.`)

  async function page(folder = repo()) {
    const store = createAppStore()
    const access = memoryFolderAccess(folder)
    render(
      <AppStoreContext.Provider value={store}>
        <WorkspaceProvider folderAccess={access}>
          <Shell />
          <PickAgain />
        </WorkspaceProvider>
      </AppStoreContext.Provider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await saved()
    return { folder, access, ...store }
  }

  const question = () => screen.queryByRole('dialog', { name: /without saving\?$/ })
  const answer = (name: string) => fireEvent.click(within(question()!).getByRole('button', { name }))
  /** Answers the question that comes up while the work cannot be saved. */
  const leaveAnyway = async () => {
    await waitFor(() => expect(question()).not.toBeNull(), { timeout: 3000 })
    answer('Leave without saving')
  }

  /** A folder with a saved layer, and a page whose next save of it fails until `heal`. */
  async function failing(on?: ReturnType<typeof repo>) {
    const opened = await page(on)
    const { folder } = opened
    const working = folder.write.bind(folder)
    const broken = new Set<string>([FILES.layer])
    folder.write = async (name, text, options) => {
      if (broken.has(name)) throw new Error('disk full')
      return working(name, text, options)
    }
    await addNote('Kept in the page')
    await screen.findByRole('alert')
    // The button is waited for. While a save runs in the background, such as the retry that an open makes before it asks, the notice
    // gives way to the state of the save and comes back with the answer of the disk.
    const tryAgain = async () => fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    const heal = async () => {
      const button = await screen.findByRole('button', { name: 'Try again' })
      broken.clear()
      fireEvent.click(button)
    }
    return { ...opened, working, broken, heal, tryAgain }
  }

  /** The page gets no answer when it looks whether the layer file changed, so only a save can read the file. */
  const stopLooking = (folder: ReturnType<typeof repo>) => {
    const stat = folder.stat.bind(folder)
    vi.spyOn(folder, 'stat').mockImplementation((name) => (name === FILES.layer ? new Promise(() => {}) : stat(name)))
  }

  it('shows the notes of another window after the save that met them', async () => {
    const { folder } = await page()
    addThere(folder, plus('From the other window', 'note-theirs'))
    await addNote('From this window')
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['From the other window', 'From this window']))
    await waitFor(() => expect(onPage('From the other window')).not.toBeNull())
    expect(onPage('From this window')).not.toBeNull()
    await saved()
    expect([...folder.files.keys()].filter((name) => name.startsWith('kept/copy.'))).toEqual([])
    // The next save has both, so it finds the version it knows.
    stopLooking(folder)
    const read = vi.spyOn(folder, 'read')
    await addNote('And one more')
    await waitFor(() => expect(mine(folder)).toHaveLength(3))
    expect(read.mock.calls.some(([name]) => name === FILES.layer)).toBe(false)
  })

  /** The window gains focus, so the page looks at the folder now, on timers that the test moves. */
  const looked = async (ms: number) => {
    fireEvent.focus(window)
    await act(() => vi.advanceTimersByTimeAsync(ms))
  }

  it('shows the notes of another window with no change of its own, and saves nothing for it', async () => {
    const { folder, store } = await page()
    const write = vi.spyOn(folder, 'write')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      addThere(folder, plus('From the other window', 'note-theirs'))
      await looked(300)
      expect(onPage('From the other window')).not.toBeNull()
      const layer = store.getState().layer
      await looked(60_000)
      expect(write).not.toHaveBeenCalled()
      expect(store.getState().layer).toBe(layer)
      expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  describe('when layer.json is deleted under the page', () => {
    const second = () => createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))

    /** A page with a saved note whose layer file then goes, as with `git clean -fdx` or `git stash -u`. */
    async function deleted() {
      const opened = await page()
      const { folder } = opened
      await addNote('Kept in the page')
      await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
      await saved()
      const write = vi.spyOn(folder, 'write')
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const text = folder.files.get(FILES.layer)!.text
      folder.files.delete(FILES.layer)
      await looked(300)
      await looked(300)
      return { ...opened, write, text }
    }

    it('says that the notes are not saved, and does not write the file again at once', async () => {
      try {
        const { write } = await deleted()
        await waitFor(() => expect(document.querySelector('[data-save-state="unsaved"]')).not.toBeNull())
        expect(document.querySelector('[data-save-state="unsaved"]')).toHaveTextContent('Not saved')
        await looked(60_000)
        expect(write).not.toHaveBeenCalled()
      } finally {
        vi.useRealTimers()
      }
    })

    it('saves the notes before another folder opens', async () => {
      try {
        const { folder, access } = await deleted()
        vi.useRealTimers()
        access.pick = async () => second()
        fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
        await panel().findByRole('heading', { name: 'Another board' })
        expect(mine(folder)).toEqual(['Kept in the page'])
      } finally {
        vi.useRealTimers()
      }
    })

    it('is saved again when the file comes back with the notes of the page', async () => {
      try {
        const { folder, write, text } = await deleted()
        await waitFor(() => expect(document.querySelector('[data-save-state="unsaved"]')).not.toBeNull())
        // `git stash pop` puts back the file that the stash took.
        put(folder, FILES.layer, text)
        await looked(300)
        await looked(300)
        await saved()
        expect(write).not.toHaveBeenCalled()
        expect(onPage('Kept in the page')).not.toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('shows the notes of another window in a folder where the page cannot write', async () => {
    const { folder } = await failing()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      addThere(folder, plus('From the other window', 'note-theirs'))
      await looked(300)
      await looked(300)
      expect(onPage('From the other window')).not.toBeNull()
      expect(onPage('Kept in the page')).not.toBeNull()
      // The page tries again with both, and still says that its own note is not saved.
      await looked(2000)
      expect(await screen.findByRole('alert')).toHaveTextContent('Not saved')
      expect(onPage('From the other window')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('loses nothing when another window writes while a save runs', async () => {
    const { folder } = await page()
    const gate = gated()
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementationOnce(async (name, text, options) => {
      await gate.promise
      return working(name, text, options)
    })
    await addNote('From this window')
    await waitFor(() => expect(write).toHaveBeenCalledTimes(1))
    const read = vi.spyOn(folder, 'read')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      addThere(folder, plus('From the other window', 'note-theirs'))
      await looked(10_000)
      // The save that runs meets the file itself.
      expect(read).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
    gate.resolve()
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['From the other window', 'From this window']))
    await waitFor(() => expect(onPage('From the other window')).not.toBeNull())
    expect(onPage('From this window')).not.toBeNull()
    await saved()
  })

  it('leaves a file that it cannot read, and one of another board, to the next save', async () => {
    const { folder, store } = await page()
    await addNote('Mine')
    await waitFor(() => expect(mine(folder)).toEqual(['Mine']))
    await saved()
    const layer = store.getState().layer
    const write = vi.spyOn(folder, 'write')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      for (const text of [bad, serializeLayer({ ...emptyLayer('another'), notes: [noteOf('not here', 'note-theirs')] })]) {
        put(folder, FILES.layer, text)
        await looked(10_000)
        expect(store.getState().layer).toBe(layer)
        expect(folder.files.get(FILES.layer)?.text).toBe(text)
      }
      expect(write).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the words in an open editor when the other window writes the same note', async () => {
    const { folder, store } = await page()
    await addNote('First words')
    await waitFor(() => expect(mine(folder)).toEqual(['First words']))
    await saved()
    fireEvent.click(within(panel().getByRole('region', { name: 'Notes' })).getByRole('button', { name: /^Edit/ }))
    const editor = () => panel().getByRole<HTMLTextAreaElement>('textbox', { name: 'Edit note' })
    const field = editor()
    field.focus()
    fireEvent.change(field, { target: { value: 'Half a thou' } })
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      addThere(folder, (layer) => ({ ...layer, notes: layer.notes.map((n) => ({ ...n, text: 'Their words', updatedAt: '2030-01-01T00:00:00.000Z' })) }))
      await looked(300)
      expect(store.getState().layer?.notes[0]?.text).toBe('Their words')
      expect(editor()).toBe(field)
      expect(document.activeElement).toBe(field)
      expect(field.value).toBe('Half a thou')
    } finally {
      vi.useRealTimers()
    }
    fireEvent.change(field, { target: { value: 'Half a thought' } })
    fireEvent.click(panel().getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mine(folder)).toEqual(['Half a thought']))
    const copies = [...folder.files].filter(([name]) => name.startsWith('kept/copy.'))
    expect(copies.map(([, file]) => (JSON.parse(file.text) as Layer).notes.map((n) => n.text))).toEqual([['Their words']])
  })

  it('never writes without what the save that runs merges, also when the page changed meanwhile', async () => {
    const { folder, store, dispatch } = await page()
    act(() => dispatch({ type: 'noteAdded', kind: 'note', text: 'v1', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }))
    await waitFor(() => expect(mine(folder)).toEqual(['v1']))
    await saved()
    addThere(folder, (layer) => ({ ...plus('theirs', 'note-theirs')(layer), notes: [noteOf('w', 'note-aaaaaa'), noteOf('theirs', 'note-theirs')] }))

    const gate = gated()
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
      if (name === FILES.layer && text.includes('theirs')) await gate.promise
      return working(name, text, options)
    })
    await addNote('mine')
    await waitFor(() => expect(write.mock.calls.filter(([name]) => name === FILES.layer)).toHaveLength(2))
    // The save waits in the write of the merged layer. The user changes the note that the other window changed too.
    act(() => dispatch({ type: 'noteEdited', id: 'note-aaaaaa', text: 'v2', now: new Date() }))
    gate.resolve()
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['mine', 'theirs', 'v2']))
    await saved()

    const calls = write.mock.calls.filter(([name]) => name === FILES.layer || name.startsWith('kept/')).slice(2)
    expect(calls).toHaveLength(2)
    // The version that this page replaced is a copy before the save that drops it, and that save has the rest of it.
    expect(calls[0]![0]).toMatch(/^kept\/copy\./)
    expect((JSON.parse(calls[0]![1]) as Layer).notes.map((n) => n.text).toSorted()).toEqual(['mine', 'theirs', 'w'])
    expect(calls[1]![0]).toBe(FILES.layer)
    expect(store.getState()).not.toHaveProperty('toKeep')
    expect(await screen.findByText(`Another window changed the same notes. Its version was kept as ${calls[0]![0]}.`)).toBeInTheDocument()
  })

  it('saves nothing while the copy it owes cannot be written, and both once it can', async () => {
    const { folder, store, dispatch } = await page()
    act(() => dispatch({ type: 'noteAdded', kind: 'note', text: 'v2', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }))
    await waitFor(() => expect(mine(folder)).toEqual(['v2']))
    const theirs: Layer = { ...NOTHING, notes: [noteOf('w', 'note-aaaaaa')] }
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation((name, text, options) => {
      if (name.startsWith('kept/')) return Promise.reject(new Error('disk full'))
      return working(name, text, options)
    })
    act(() => dispatch({ type: 'layerMerged', merge: mergeLayers, base: NOTHING, theirs }))
    await addNote('mine')
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. Anatomy could not write to the folder.')
    expect(mine(folder)).toEqual(['v2'])
    write.mockRestore()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(mine(folder)).toEqual(['v2', 'mine']))
    expect(folder.files.get(await copyOf(serializeLayer(theirs)))?.text).toBe(serializeLayer(theirs))
    expect(store.getState()).not.toHaveProperty('toKeep')
  })

  it('keeps both windows when the page opened another board while the save merged', async () => {
    const { folder } = await page()
    addThere(folder, plus('theirs', 'note-theirs'))
    const gate = gated()
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
      if (name === FILES.layer && text.includes('theirs')) await gate.promise
      return working(name, text, options)
    })
    await addNote('mine')
    await waitFor(() => expect(write.mock.calls.filter(([name]) => name === FILES.layer)).toHaveLength(2))
    await addNote('late')
    act(() => {
      openBoardFile(otherBoard, 'other.board.json')
    })
    await leaveAnyway()
    await panel().findByRole('heading', { name: 'Another board' })
    gate.resolve()
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['late', 'mine', 'theirs']))
  })

  it('keeps a copy of what the page that left could not hold', async () => {
    const { folder, dispatch } = await page()
    const add = (text: string) => ({ type: 'noteAdded', kind: 'note', text, target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }) as const
    act(() => dispatch(add('v1')))
    await waitFor(() => expect(mine(folder)).toEqual(['v1']))
    await saved()
    // The save meets the words of the other window, not the watcher.
    stopLooking(folder)
    addThere(folder, (layer) => ({ ...layer, notes: [noteOf('w', 'note-aaaaaa')] }))
    const gate = gated()
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
      if (name === FILES.layer && text.includes('"w"')) await gate.promise
      return working(name, text, options)
    })
    await addNote('mine')
    await waitFor(() => expect(write.mock.calls.filter(([name]) => name === FILES.layer)).toHaveLength(2))
    // The save that waits has the words of the other window, and the page that leaves has other ones.
    act(() => dispatch({ type: 'noteEdited', id: 'note-aaaaaa', text: 'v2', now: new Date() }))
    act(() => {
      openBoardFile(otherBoard, 'other.board.json')
    })
    await leaveAnyway()
    await panel().findByRole('heading', { name: 'Another board' })
    gate.resolve()
    await waitFor(() => expect(mine(folder)).toEqual(['v2', 'mine']))
    const copies = [...folder.files].filter(([name]) => name.startsWith('kept/copy.')).map(([, f]) => f.text)
    expect(copies).toHaveLength(1)
    expect(copies[0]).toContain('"w"')
    // The notice is about a board that is not open any more.
    await saved()
    expect(screen.queryByText(/Another window changed the same notes/)).toBeNull()
  })

  it('knows its own write that failed after it replaced the file', async () => {
    const { folder, dispatch } = await page()
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
      const done = await working(name, text, options)
      if (name === FILES.layer) throw new Error('no answer')
      return done
    })
    act(() => dispatch({ type: 'noteAdded', kind: 'note', text: 'v1', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }))
    await screen.findByRole('alert')
    write.mockRestore()
    act(() => dispatch({ type: 'noteEdited', id: 'note-aaaaaa', text: 'v2', now: new Date() }))
    await waitFor(() => expect(mine(folder)).toEqual(['v2']))
    expect([...folder.files.keys()].some((name) => name.startsWith('kept/'))).toBe(false)
  })

  it('is not named over a board that opened while the copy was written', async () => {
    const { folder, broken, tryAgain } = await failing()
    put(folder, FILES.layer, bad)
    broken.clear()
    const gate = gated()
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
      if (name.startsWith('kept/')) await gate.promise
      return working(name, text, options)
    })
    await tryAgain()
    await waitFor(() => expect(write.mock.calls.some(([name]) => name.startsWith('kept/'))).toBe(true))
    act(() => {
      openBoardFile(otherBoard, 'other.board.json')
    })
    await leaveAnyway()
    await panel().findByRole('heading', { name: 'Another board' })
    gate.resolve()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    await saved()
    expect(await notice()).toBeNull()
  })

  it('saves the notes of a parked file at once, with no change by the user', async () => {
    // A layer that a page saved has its places, so nothing but the parked notes is left to save.
    const first = await page()
    const placed = JSON.parse(first.folder.files.get(FILES.layer)!.text) as Layer
    cleanup()
    const { folder } = await page(
      repo({
        [FILES.board]: refundRaw,
        [FILES.layer]: serializeLayer({ ...placed, notes: [noteOf('live', 'note-waiting')] }),
        [parkedFile(NOTHING.boardId)]: serializeLayer({ ...placed, notes: [noteOf('parked', 'note-parked')] }),
      }),
    )
    expect(onPage('parked')).not.toBeNull()
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['live', 'parked']))
    await waitFor(() => expect(folder.files.has(parkedFile(NOTHING.boardId))).toBe(false))
  })

  it('is kept as a copy before the save that writes over it, and a notice says so once', async () => {
    const { folder, heal } = await failing()
    put(folder, FILES.layer, bad)
    await heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.get(await copyOf(bad))?.text).toBe(bad)
    await waitFor(async () => expect(await notice()).not.toBeNull())
    // The next save is an ordinary one: it does not look at the file first.
    await saved()
    stopLooking(folder)
    const read = vi.spyOn(folder, 'read')
    await addNote('And one more')
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page', 'And one more']))
    expect(read.mock.calls.some(([name]) => name === FILES.layer)).toBe(false)
  })

  it.each([
    ['did not change', () => {}],
    ['is gone', (folder: ReturnType<typeof repo>) => void folder.files.delete(FILES.layer)],
  ])('writes no copy when the file %s', async (_, change) => {
    const { folder, heal } = await failing()
    change(folder)
    await heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect([...folder.files.keys()].some((name) => name.startsWith('kept/'))).toBe(false)
    expect(await notice()).toBeNull()
  })

  it('leaves the file alone and stays unsaved while the copy cannot be written', async () => {
    const { folder, broken, heal, tryAgain } = await failing()
    put(folder, FILES.layer, bad)
    broken.delete(FILES.layer)
    broken.add(await copyOf(bad))
    await tryAgain()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Anatomy could not write to the folder.'))
    expect(folder.files.get(FILES.layer)?.text).toBe(bad)
    await heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.get(await copyOf(bad))?.text).toBe(bad)
  })

  /** A page whose next save keeps a copy and then waits in the write of the layer until `release`. */
  async function hanging() {
    const { folder, working, broken, tryAgain } = await failing()
    put(folder, FILES.layer, bad)
    broken.clear()
    const gate = gated()
    let layers = 0
    vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
      if (name === FILES.layer && ++layers === 2) await gate.promise
      return working(name, text, options)
    })
    await tryAgain()
    await waitFor(() => expect(layers).toBe(2))
    expect(folder.files.get(await copyOf(bad))?.text).toBe(bad)
    expect(folder.files.get(FILES.layer)?.text).toBe(bad)
    return { folder, release: gate.resolve }
  }

  it('is named by the notice while the save that follows the copy still waits', async () => {
    const { folder, release } = await hanging()
    await waitFor(async () => expect(await notice()).not.toBeNull())
    release()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
  })

  it('is not named over a board that opened while the save waited, and the warnings of that board stay', async () => {
    const { folder, release } = await hanging()
    const next = JSON.parse(otherBoard) as { components: { lesson?: string }[] }
    next.components[0]!.lesson = 'no-such-lesson'
    act(() => {
      openBoardFile(JSON.stringify(next), 'other.board.json')
    })
    await leaveAnyway()
    const warning = () => screen.queryByText(/names the lesson "no-such-lesson"/)
    await waitFor(() => expect(warning()).not.toBeNull())
    expect(await notice()).toBeNull()
    release()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    // The new board is saved after the write that waited, so everything that write says was said by now.
    await saved()
    expect(await notice()).toBeNull()
    expect(warning()).not.toBeNull()
  })

  it.each([
    ['folder', 'Not saved. Anatomy could not write to the folder.'],
    ['stopped', 'Not saved. Anatomy stopped. Start it again.'],
  ] as const)('a write that the folder refuses as "%s" says that in the alert', async (kind, message) => {
    const { folder, tryAgain } = await failing()
    vi.spyOn(folder, 'write').mockRejectedValue(new StorageError(kind, 'refused'))
    await tryAgain()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message))
  })

  it('says that another program keeps changing the file, and saves when it stops', async () => {
    const { folder, working, broken, tryAgain } = await failing()
    broken.clear()
    let n = 0
    const write = vi.spyOn(folder, 'write').mockImplementation((name, text, options) => {
      if (name === FILES.layer) addThere(folder, plus(`there ${++n}`, `note-there${n}`))
      return working(name, text, options)
    })
    await tryAgain()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Another program keeps changing layer.json.'))
    write.mockImplementation(working)
    await tryAgain()
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['Kept in the page', 'there 1', 'there 2', 'there 3']))
  })

  it('stays unsaved while the file cannot be read, and merges with it when it can', async () => {
    const { folder, broken, tryAgain } = await failing()
    addThere(folder, plus('theirs', 'note-theirs'))
    const there = folder.files.get(FILES.layer)?.text
    broken.clear()
    const read = vi.spyOn(folder, 'read').mockRejectedValue(new DOMException('no', 'NotReadableError'))
    await tryAgain()
    await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
    expect(await screen.findByText('Anatomy cannot read layer.json, so it will not replace it. Your changes stay on this page.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Anatomy could not write to the folder.'))
    expect(folder.files.get(FILES.layer)?.text).toBe(there)
    read.mockRestore()
    await tryAgain()
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['Kept in the page', 'theirs']))
    // The notice is not true any more.
    await waitFor(() => expect(screen.queryByText(/Anatomy cannot read layer.json/)).toBeNull())
  })

  it('shows every notice of an open, next to the warnings of the board', async () => {
    const board = JSON.parse(refundRaw) as { components: { lesson?: string }[] }
    board.components[0]!.lesson = 'no-such-lesson'
    const parked = serializeLayer({ ...NOTHING, notes: [noteOf('parked', 'note-aaaaaa')] })
    const live = JSON.stringify({ ...NOTHING, notes: [noteOf('live', 'note-aaaaaa')], somethingNew: 1 })
    await page(repo({ [FILES.board]: JSON.stringify(board), [FILES.layer]: live, [parkedFile(NOTHING.boardId)]: parked }))
    expect(screen.getByText(/names the lesson "no-such-lesson"/)).toBeInTheDocument()
    expect(screen.getByText(/Some saved work is from a newer version of Anatomy/)).toBeInTheDocument()
    expect(screen.getByText(/Another window changed the same notes/)).toBeInTheDocument()
  })

  it('a server that stops and comes back leaves the notice of a copy', async () => {
    const folder = repo({ [FILES.board]: refundRaw, [FILES.layer]: bad })
    bridge.access = memoryFolderAccess(folder)
    render(
      <AppStoreProvider>
        <WorkspaceProvider>
          <Shell />
        </WorkspaceProvider>
      </AppStoreProvider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    const stopped = () => screen.queryByText('Anatomy stopped. Start it again and keep this page open.')
    await waitFor(async () => expect(await notice()).not.toBeNull())
    act(() => bridge.events!.stopped())
    await waitFor(() => expect(stopped()).not.toBeNull())
    expect(await notice()).not.toBeNull()
    act(() => bridge.events!.back())
    await waitFor(() => expect(stopped()).toBeNull())
    expect(await notice()).not.toBeNull()
  })

  describe('when the agent writes another board', () => {
    const later = (raw: string, revision: number) => JSON.stringify({ ...(JSON.parse(raw) as object), revision })
    const look = () => act(() => vi.advanceTimersByTimeAsync(6100))

    it('keeps the notes of both boards, and they come back', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { folder } = await page()
        await addNote('On the first board')
        await waitFor(() => expect(mine(folder)).toEqual(['On the first board']))
        await folder.write(FILES.board, later(otherBoard, 2))
        await look()
        await panel().findByRole('heading', { name: 'Another board' })
        expect(screen.getByText('The notes of the board that was here before are kept. They come back when that board does.')).toBeInTheDocument()
        await addNote('On the second board')
        await waitFor(() => expect(mine(folder)).toEqual(['On the second board']))
        await folder.write(FILES.board, later(refundRaw, 3))
        await look()
        await opened()
        expect(onPage('On the first board')).not.toBeNull()
        expect(onPage('On the second board')).toBeNull()
        await folder.write(FILES.board, later(otherBoard, 4))
        await look()
        await panel().findByRole('heading', { name: 'Another board' })
        expect(onPage('On the second board')).not.toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    describe('after the layer of the other board, as a checkout writes them', () => {
      const theirLayer = serializeLayer({ ...emptyLayer('other-board'), notes: [noteOf('On the second board', 'note-bbbbbb')] })
      const parkedNotes = (folder: ReturnType<typeof repo>) =>
        (JSON.parse(folder.files.get(parkedFile(NOTHING.boardId))?.text ?? '{"notes":[]}') as Layer).notes.map((n) => n.text)

      const checkout = async (seesLayer: boolean) => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const { folder } = await page()
        await addNote('On the first board')
        await waitFor(() => expect(mine(folder)).toEqual(['On the first board']))
        await saved()
        // The page may not get to look at the layer before the board comes.
        if (!seesLayer) stopLooking(folder)
        put(folder, FILES.layer, theirLayer)
        await folder.write(FILES.board, later(otherBoard, 2))
        await look()
        await panel().findByRole('heading', { name: 'Another board' })
        return folder
      }

      it.each([
        ['after it saw the layer', true],
        ['before it looked at the layer', false],
      ])('parks the notes of the board that was open when the page opens the other board %s', async (_, seesLayer) => {
        try {
          const folder = await checkout(seesLayer)
          expect(onPage('On the second board')).not.toBeNull()
          expect(onPage('On the first board')).toBeNull()
          expect(parkedNotes(folder)).toEqual(['On the first board'])
          expect(mine(folder)).toEqual(['On the second board'])
          // The checkout back brings the notes of the first board back.
          put(folder, FILES.layer, folder.files.get(parkedFile(NOTHING.boardId))!.text)
          await folder.write(FILES.board, later(refundRaw, 3))
          await look()
          await opened()
          expect(onPage('On the first board')).not.toBeNull()
        } finally {
          vi.useRealTimers()
        }
      })
    })

    it('says that the notes are not saved when layer.json holds the layer of another board, and parks them before another folder opens', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { folder, access } = await page()
        await addNote('On the first board')
        await waitFor(() => expect(mine(folder)).toEqual(['On the first board']))
        await saved()
        put(folder, FILES.layer, serializeLayer({ ...emptyLayer('other-board'), notes: [noteOf('On the second board', 'note-bbbbbb')] }))
        await look()
        await waitFor(() => expect(document.querySelector('[data-save-state="unsaved"]')).not.toBeNull())
        vi.useRealTimers()
        access.pick = async () => createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
        fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
        await panel().findByRole('heading', { name: 'Another board' })
        const parked = JSON.parse(folder.files.get(parkedFile(NOTHING.boardId))?.text ?? '{"notes":[]}') as Layer
        expect(parked.notes.map((n) => n.text)).toEqual(['On the first board'])
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not open the board again when its own board is back before the notes could be saved', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { folder, heal, store } = await failing()
        await folder.write(FILES.board, later(otherBoard, 2))
        await look()
        await folder.write(FILES.board, refundRaw)
        await look()
        await heal()
        await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
        await saved()
        // A board that opens again has nothing to undo.
        expect(store.getState().history.past.length).toBeGreaterThan(0)
      } finally {
        vi.useRealTimers()
      }
    })

    it('stays with the notes that are not saved, and opens the other board once they are', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { folder, heal } = await failing()
        await folder.write(FILES.board, later(otherBoard, 2))
        await look()
        expect(onPage('Kept in the page')).not.toBeNull()
        await heal()
        await panel().findByRole('heading', { name: 'Another board' })
        const parked = folder.files.get(parkedFile(NOTHING.boardId))?.text ?? '{}'
        expect((JSON.parse(parked) as Layer).notes.map((n) => n.text)).toEqual(['Kept in the page'])
      } finally {
        vi.useRealTimers()
      }
    })

    it('asks nothing when a note that comes while the waiting board opens cannot be saved', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { folder, heal, broken } = await failing()
        await folder.write(FILES.board, later(otherBoard, 2))
        await look()
        const gate = gated()
        const working = folder.read.bind(folder)
        const read = vi.spyOn(folder, 'read').mockImplementation(async (name) => {
          const found = await working(name)
          if (name === FILES.board) await gate.promise
          return found
        })
        await heal()
        await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.board))
        broken.add(FILES.layer)
        await addNote('late')
        await screen.findByRole('alert')
        gate.resolve()
        await look()
        expect(question()).toBeNull()
        expect(onPage('late')).not.toBeNull()
        await heal()
        await panel().findByRole('heading', { name: 'Another board' })
        const parked = folder.files.get(parkedFile(NOTHING.boardId))?.text ?? '{}'
        expect((JSON.parse(parked) as Layer).notes.map((n) => n.text)).toEqual(['Kept in the page', 'late'])
      } finally {
        vi.useRealTimers()
      }
    })
  })

  describe('what the user adds while something else opens', () => {
    const other = () => createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
    const heading = () => panel().findByRole('heading', { name: 'Another board' }, { timeout: 5000 })

    it('is saved in its own folder when it comes while the next layer is read', async () => {
      const { folder, access } = await page()
      const second = other()
      const gate = gated()
      const working = second.read.bind(second)
      const read = vi.spyOn(second, 'read').mockImplementation(async (name) => {
        if (name === FILES.layer) await gate.promise
        return working(name)
      })
      access.pick = async () => second
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
      await addNote('late')
      gate.resolve()
      await heading()
      expect(mine(folder)).toEqual(['late'])
    })

    it('is saved when it comes while the late save runs', async () => {
      const { folder, access } = await page()
      const second = other()
      const [reading, writing] = [gated(), gated()]
      const working = second.read.bind(second)
      const read = vi.spyOn(second, 'read').mockImplementation(async (name) => {
        if (name === FILES.layer) await reading.promise
        return working(name)
      })
      const write = folder.write.bind(folder)
      const written = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
        if (name === FILES.layer) await writing.promise
        return write(name, text, options)
      })
      access.pick = async () => second
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
      await addNote('late')
      reading.resolve()
      await waitFor(() => expect(written).toHaveBeenCalled())
      await addNote('later')
      writing.resolve()
      await heading()
      expect(mine(folder)).toEqual(['late', 'later'])
    })

    it('is saved when it comes in the very last step, before the page has drawn it', async () => {
      const { folder, access, dispatch } = await page()
      const second = other()
      const working = second.read.bind(second)
      let added = false
      vi.spyOn(second, 'read').mockImplementation(async (name) => {
        const found = await working(name)
        if (name === parkedFile('other-board') && !added) {
          added = true
          dispatch({ type: 'noteAdded', kind: 'note', text: 'last', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() })
        }
        return found
      })
      access.pick = async () => second
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await heading()
      expect(mine(folder)).toEqual(['last'])
    })

    it('is saved when the folder that opens has no board', async () => {
      const { folder, access } = await page()
      const second = createMemoryFolder('second')
      const gate = gated()
      const read = vi.spyOn(second, 'read').mockImplementation(async () => {
        await gate.promise
        return undefined
      })
      access.pick = async () => second
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await waitFor(() => expect(read).toHaveBeenCalled())
      await addNote('late')
      gate.resolve()
      await screen.findByText(/has no board yet/)
      expect(mine(folder)).toEqual(['late'])
    })

    it('is saved when the agent wrote another board into the folder', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { folder } = await page()
        const gate = gated()
        const working = folder.read.bind(folder)
        const read = vi.spyOn(folder, 'read').mockImplementation(async (name) => {
          if (name === FILES.layer) await gate.promise
          return working(name)
        })
        await folder.write(FILES.board, otherBoard.replace('"revision":1', '"revision":2'))
        await act(() => vi.advanceTimersByTimeAsync(6100))
        await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
        await addNote('late')
        gate.resolve()
        await heading()
        const parked = JSON.parse(folder.files.get(parkedFile(NOTHING.boardId))!.text) as Layer
        expect(parked.notes.map((n) => n.text)).toEqual(['late'])
        // And the board that opened is the one that saves in layer.json.
        await addNote('on the second')
        await waitFor(() => expect(mine(folder)).toEqual(['on the second']))
      } finally {
        vi.useRealTimers()
      }
    })

    it('is on the page when it was saved while its own folder opens again', async () => {
      const { folder } = await page()
      const gate = gated()
      const working = folder.read.bind(folder)
      const read = vi.spyOn(folder, 'read').mockImplementation(async (name) => {
        const found = await working(name)
        if (name === FILES.layer) await gate.promise
        return found
      })
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
      await addNote('late')
      await waitFor(() => expect(mine(folder)).toEqual(['late']))
      await saved()
      gate.resolve()
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      await saved()
      expect(onPage('late')).not.toBeNull()
    })

    async function browserPage() {
      const store = createAppStore()
      render(
        <AppStoreContext.Provider value={store}>
          <WorkspaceProvider folderAccess={memoryFolderAccess(undefined)}>
            <Shell />
            <PickAgain />
          </WorkspaceProvider>
        </AppStoreContext.Provider>,
      )
      await waitFor(() => expect(document.querySelector('input[type="file"]')).not.toBeNull())
      act(() => openBoardFile(otherBoard, 'board.json'))
      await screen.findByTestId('inspector')
      await saved()
      return { store }
    }

    it('is on the page when its own board opens again from this browser', async () => {
      await browserPage()
      await addNote('late')
      fireEvent.click(screen.getByRole('button', { name: 'Open saved' }))
      await saved()
      expect(onPage('late')).not.toBeNull()
    })

    it('is on the page when it comes while its own board is read from this browser', async () => {
      const { store } = await browserPage()
      fireEvent.click(screen.getByRole('button', { name: 'Open saved' }))
      // The read of the board starts in these steps, and ends after them.
      for (let i = 0; i < 10; i++) await Promise.resolve()
      store.dispatch({ type: 'noteAdded', kind: 'note', text: 'late', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() })
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      await saved()
      expect(onPage('late')).not.toBeNull()
    })
  })

  describe('opening something else while the work is not saved', () => {
    /** A page that cannot save, and a board in this browser to open. */
    async function unsaved() {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      await store.saveBoard(JSON.parse(otherBoard) as Parameters<typeof store.saveBoard>[0])
      store.close()
      const failed = await failing()
      const second = createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
      return { ...failed, second }
    }
    const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
    // The inspector is not there for a moment while a board opens.
    const other = async () => within(await screen.findByTestId('inspector')).findByRole('heading', { name: 'Another board' })
    /** Whether the page says that the work is not saved from now on, even for a moment. */
    const notSaved = () => {
      let said = false
      const look = () => (said ||= screen.queryByRole('alert')?.textContent?.includes('Not saved') ?? false)
      const watch = new MutationObserver(look)
      watch.observe(document.body, { childList: true, subtree: true, characterData: true })
      return () => {
        look()
        watch.disconnect()
        return said
      }
    }
    const ways: [string, (o: Awaited<ReturnType<typeof unsaved>>) => void, () => Promise<unknown>][] = [
      ['a board file', () => act(() => openBoardFile(otherBoard, 'other.board.json')), other],
      [
        'another folder',
        ({ access, second }) => {
          access.pick = async () => second
          click('Pick again')
        },
        other,
      ],
      ['the same folder', () => click('Pick again'), opened],
      ['a board saved in this browser', () => click('Open saved'), other],
      ['an example', () => click('Open example'), other],
      ['the start screen', () => click('Start screen'), () => screen.findByRole('button', { name: 'Open folder' })],
    ]

    it.each(ways)('asks first for %s, and the user can stay', async (_, go) => {
      const there = await unsaved()
      go(there)
      await waitFor(() => expect(question()).not.toBeNull())
      expect(question()).toHaveAccessibleName(`Leave ${refund.title} without saving?`)
      answer('Stay')
      expect(question()).toBeNull()
      await opened()
      expect(onPage('Kept in the page')).not.toBeNull()
      expect(screen.getByRole('alert')).toHaveTextContent('Not saved')
      await there.heal()
      await waitFor(() => expect(mine(there.folder)).toEqual(['Kept in the page']))
      expect(onPage('Kept in the page')).not.toBeNull()
    })

    it.each(ways)('opens %s when the user goes on without saving, and does not say Not saved there', async (_, go, arrived) => {
      const there = await unsaved()
      go(there)
      await waitFor(() => expect(question()).not.toBeNull())
      answer('Leave without saving')
      await arrived()
      await waitFor(() => expect(screen.queryByText('Kept in the page')).toBeNull())
      there.broken.clear()
      await waitFor(() => expect(screen.queryByText(/^Not saved/)).toBeNull())
    })

    it.each(['file', 'browser'] as const)(
      'saves the notes of the %s for a board file that the user picked them for, when the save of the board that the user left fails',
      async (use) => {
        const board = JSON.parse(otherBoard) as Parameters<typeof makeExport>[0]
        const { openStore } = await import('../workspace/db')
        const store = await openStore()
        await store.saveBoard(board)
        await store.saveLayer({ ...emptyLayer(board.id), notes: [noteOf('In this browser', 'note-bbbbbb')] })
        store.close()
        const { folder, dispatch } = await page()
        const gate = gated()
        const write = vi.spyOn(folder, 'write').mockImplementation(async () => {
          await gate.promise
          throw new Error('disk full')
        })
        await addNote('late')
        await waitFor(() => expect(write).toHaveBeenCalledWith(FILES.layer, expect.anything(), expect.anything()))
        const file = { ...emptyLayer(board.id), notes: [noteOf('In the file', 'note-bbbbbb')] }
        act(() => openBoardFile(serializeExport(makeExport(board, file, new Date())), 'other.json'))
        await leaveAnyway()
        fireEvent.click(await screen.findByRole('button', { name: `Use ${use} notes and layout` }))
        await other()
        const text = use === 'file' ? 'In the file' : 'In this browser'
        act(() => dispatch({ type: 'noteEdited', id: 'note-bbbbbb', text: `${text}, changed`, now: new Date() }))
        // The save of the change is due while the one of the board that left still runs.
        await act(() => new Promise((resolve) => setTimeout(resolve, 500)))
        const said = notSaved()
        gate.resolve()
        await waitFor(() => expect(write.mock.settledResults).toContainEqual(expect.objectContaining({ type: 'rejected' })))
        await saved()
        expect(said()).toBe(false)
        const after = await openStore()
        expect(((await after.loadBoard(board.id))?.layer as Layer | undefined)?.notes.map((n) => n.text)).toEqual([`${text}, changed`])
        after.close()
      },
    )

    it.each(ways)('opens %s with no question when one more try saves', async (_, go, arrived) => {
      const there = await unsaved()
      there.broken.clear()
      go(there)
      await arrived()
      expect(question()).toBeNull()
      expect(mine(there.folder)).toEqual(['Kept in the page'])
    })

    it('opens it by itself when the save works while the question is there', async () => {
      const there = await unsaved()
      click('Open example')
      await waitFor(() => expect(question()).not.toBeNull())
      there.broken.clear()
      // The server is back, and the page saves what waits.
      act(() => void window.dispatchEvent(new Event('pagehide')))
      await other()
      expect(question()).toBeNull()
      expect(mine(there.folder)).toEqual(['Kept in the page'])
    })

    it('downloads a copy, and goes on only when the user says so', async () => {
      const there = await unsaved()
      const url = vi.fn(() => 'blob:copy')
      Object.assign(URL, { createObjectURL: url, revokeObjectURL: () => {} })
      click('Open example')
      await waitFor(() => expect(question()).not.toBeNull())
      answer('Download a copy')
      expect(url).toHaveBeenCalledTimes(1)
      expect(question()).not.toBeNull()
      expect(onPage('Kept in the page')).not.toBeNull()
      expect(there.store.getState().layer?.notes).toHaveLength(1)
    })

    it('asks when a save takes long, and nothing is lost when it ends', async () => {
      const { folder } = await page()
      const gate = gated()
      const working = folder.write.bind(folder)
      vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
        await gate.promise
        return working(name, text, options)
      })
      await addNote('slow')
      click('Open example')
      await waitFor(() => expect(question()).not.toBeNull(), { timeout: 3000 })
      gate.resolve()
      await other()
      expect(question()).toBeNull()
      expect(mine(folder)).toEqual(['slow'])
    })

    it('asks after an undo to what was saved, while a later save may be in the file', async () => {
      const { folder, dispatch } = await page()
      act(() => dispatch({ type: 'noteAdded', kind: 'note', text: 'back', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }))
      await waitFor(() => expect(mine(folder)).toEqual(['back']))
      await saved()
      const working = folder.write.bind(folder)
      let writes = 0
      folder.write = async (name, text, options) => {
        if (name === FILES.layer && ++writes > 1) throw new Error('disk full')
        const done = await working(name, text, options)
        if (name === FILES.layer) throw new Error('the answer is lost')
        return done
      }
      act(() => dispatch({ type: 'noteDeleted', id: 'note-aaaaaa' }))
      await screen.findByRole('alert')
      expect(mine(folder)).toEqual([])
      act(() => dispatch({ type: 'undo' }))
      expect(document.querySelector('[data-save-state="saved"]')).toBeNull()
      click('Open example')
      await waitFor(() => expect(question()).not.toBeNull())
    })

    it('keeps what the board that left still writes, when the next one is left too', async () => {
      const { folder } = await page()
      const gate = gated()
      const working = folder.write.bind(folder)
      const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
        await gate.promise
        return working(name, text, options)
      })
      await addNote('first')
      await waitFor(() => expect(write.mock.calls.filter(([name]) => name === FILES.layer)).toHaveLength(1))
      await addNote('late')
      click('Open example')
      await leaveAnyway()
      await other()
      await addNote('on the example')
      click('Start screen')
      await leaveAnyway()
      gate.resolve()
      await waitFor(() => expect(mine(folder)).toEqual(['first', 'late']))
    })

    it('says nothing on the next board when the save of the board that the user left fails, and never writes it', async () => {
      const { folder, access } = await page()
      const second = createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
      access.pick = async () => second
      click('Pick again')
      await other()
      await saved()
      access.pick = async () => folder
      click('Pick again')
      await opened()
      await saved()
      const gate = gated()
      const write = vi.spyOn(folder, 'write').mockImplementation(async () => {
        await gate.promise
        throw new Error('disk full')
      })
      await addNote('late')
      await waitFor(() => expect(write).toHaveBeenCalledWith(FILES.layer, expect.anything(), expect.anything()))
      // A folder that was open before needs no save when it opens again.
      access.pick = async () => second
      click('Pick again')
      await leaveAnyway()
      await other()
      gate.resolve()
      await waitFor(() => expect(write.mock.settledResults).toContainEqual(expect.objectContaining({ type: 'rejected' })))
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
      write.mockRestore()
      await addNote('on the next board')
      await waitFor(() => expect(mine(second)).toEqual(['on the next board']))
      await saved()
      expect(mine(folder)).toEqual([])
    })

    it('says nothing on the next board when the save that the user left fails while the page asks whether its folder is gone', async () => {
      const { folder, access } = await page()
      const second = createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
      // A folder that was open before needs no save when it opens again, so no save of it hides what the page says.
      access.pick = async () => second
      click('Pick again')
      await other()
      await saved()
      access.pick = async () => folder
      click('Pick again')
      await opened()
      await saved()
      const gate = gated()
      vi.spyOn(folder, 'write').mockRejectedValue(new Error('disk full'))
      const gone = vi.fn(async () => {
        await gate.promise
        return false
      })
      folder.gone = gone
      await addNote('late')
      await waitFor(() => expect(gone).toHaveBeenCalled())
      access.pick = async () => second
      click('Pick again')
      await leaveAnyway()
      await other()
      gate.resolve()
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    })

    it('asks again for what the user adds after the answer', async () => {
      const there = await unsaved()
      const gate = gated()
      const working = there.second.read.bind(there.second)
      const read = vi.spyOn(there.second, 'read').mockImplementation(async (name) => {
        if (name === FILES.layer) await gate.promise
        return working(name)
      })
      there.access.pick = async () => there.second
      click('Pick again')
      await leaveAnyway()
      await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
      await addNote('after the answer')
      gate.resolve()
      await waitFor(() => expect(question()).not.toBeNull())
      answer('Stay')
      expect(onPage('after the answer')).not.toBeNull()
    })

    it('saves an undo that comes back to what the question was about, after the save answered it', async () => {
      const there = await unsaved()
      const gate = gated()
      const working = there.second.read.bind(there.second)
      const read = vi.spyOn(there.second, 'read').mockImplementation(async (name) => {
        if (name === FILES.layer) await gate.promise
        return working(name)
      })
      there.access.pick = async () => there.second
      click('Pick again')
      await waitFor(() => expect(question()).not.toBeNull())
      there.broken.clear()
      act(() => void window.dispatchEvent(new Event('pagehide')))
      await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
      await addNote('taken back')
      await waitFor(() => expect(mine(there.folder)).toEqual(['Kept in the page', 'taken back']))
      await saved()
      act(() => there.dispatch({ type: 'undo' }))
      gate.resolve()
      await other()
      expect(mine(there.folder)).toEqual(['Kept in the page'])
    })

    it('asks again for what the user adds while the notes of a board file are read from this browser', async () => {
      const there = await unsaved()
      act(() => openBoardFile(otherBoard, 'other.board.json'))
      await leaveAnyway()
      // The read starts in these steps, and ends after them.
      for (let i = 0; i < 10; i++) await Promise.resolve()
      there.dispatch({ type: 'noteAdded', kind: 'note', text: 'after the answer', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() })
      await waitFor(() => expect(question()).not.toBeNull())
      answer('Stay')
      expect(onPage('after the answer')).not.toBeNull()
    })

    it('does not open a board file that another one has overtaken', async () => {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      await store.saveBoard(JSON.parse(otherBoard) as Parameters<typeof store.saveBoard>[0])
      store.close()
      await page()
      act(() => openBoardFile(otherBoard, 'other.board.json'))
      act(() => openBoardFile(refundRaw, 'board.json'))
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      await opened()
    })

    it('does not go on with an answer that another open has overtaken', async () => {
      const there = await unsaved()
      click('Start screen')
      await waitFor(() => expect(question()).not.toBeNull())
      there.access.pick = async () => there.second
      // The folder that the user picked last still saves.
      vi.spyOn(there.folder, 'write').mockImplementation(() => new Promise(() => {}))
      click('Pick again')
      answer('Leave without saving')
      await waitFor(() => expect(question()).not.toBeNull(), { timeout: 3000 })
      answer('Stay')
      await opened()
      expect(onPage('Kept in the page')).not.toBeNull()
    })

    it('tries the save of the board that the user left no more', async () => {
      const there = await unsaved()
      click('Open example')
      await waitFor(() => expect(question()).not.toBeNull())
      const write = vi.spyOn(there.folder, 'write')
      answer('Leave without saving')
      await other()
      await addNote('on the example')
      await saved()
      expect(write).not.toHaveBeenCalled()
    })

    it('stays when what overtook the leaving could not be opened', async () => {
      const { folder, access } = await page()
      const gate = gated()
      const working = folder.write.bind(folder)
      vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
        await gate.promise
        return working(name, text, options)
      })
      await addNote('slow')
      click('Start screen')
      const second = createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
      vi.spyOn(second, 'read').mockRejectedValue(new Error('no disk'))
      access.pick = async () => second
      click('Pick again')
      await act(() => new Promise((resolve) => setTimeout(resolve)))
      gate.resolve()
      await waitFor(() => expect(second.read).toHaveBeenCalled())
      await saved()
      await opened()
      expect(onPage('slow')).not.toBeNull()
    })

    it('writes the save that failed after its board left no more, when the next one is left too', async () => {
      const { folder } = await page()
      const gate = gated()
      const working = folder.write.bind(folder)
      let broken = true
      const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
        await gate.promise
        if (broken) throw new Error('disk full')
        return working(name, text, options)
      })
      await addNote('late')
      await waitFor(() => expect(write).toHaveBeenCalledWith(FILES.layer, expect.anything(), expect.anything()))
      click('Start screen')
      await leaveAnyway()
      // The failure is there once the page knows the version of the text that it could not write.
      const digest = vi.spyOn(crypto.subtle, 'digest')
      gate.resolve()
      await waitFor(() => expect(digest.mock.settledResults).toContainEqual(expect.objectContaining({ type: 'fulfilled' })))
      await act(() => new Promise((resolve) => setTimeout(resolve)))
      click('Start screen')
      broken = false
      click('Open example')
      await other()
      await addNote('on the example')
      await saved()
      expect(write).toHaveBeenCalledTimes(1)
      expect(mine(folder)).toEqual([])
    })

    it('still opens what waits for the save when the user stays', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const there = await unsaved()
        await there.folder.write(FILES.board, otherBoard.replace('"revision":1', '"revision":2'))
        await act(() => vi.advanceTimersByTimeAsync(6100))
        there.access.pick = async () => there.second
        click('Pick again')
        await waitFor(() => expect(question()).not.toBeNull())
        answer('Stay')
        await there.heal()
        await other()
        expect(question()).toBeNull()
      } finally {
        vi.useRealTimers()
      }
    })

    /** The agent writes another board while the question is there. */
    async function arrives({ folder }: { folder: ReturnType<typeof repo> }) {
      await folder.write(FILES.board, JSON.stringify({ ...JSON.parse(refundRaw), id: 'third-board', title: 'Third board', revision: 2 }))
      await act(() => vi.advanceTimersByTimeAsync(6100))
    }

    it.each(ways.filter(([name]) => name !== 'the same folder'))(
      'opens %s when the user goes on, although the agent wrote another board meanwhile',
      async (name, go, arrived) => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        try {
          const there = await unsaved()
          go(there)
          await waitFor(() => expect(question()).not.toBeNull())
          await arrives(there)
          answer('Leave without saving')
          await arrived()
          if (name === 'the start screen') return
          // The board of the agent was for the folder that the user left.
          await addNote('on the board that opened')
          await saved()
          await act(() => vi.advanceTimersByTimeAsync(6100))
          await saved()
          await other()
          expect(panel().queryByRole('heading', { name: 'Third board' })).toBeNull()
        } finally {
          vi.useRealTimers()
        }
      },
    )

    it('still asks about the click when the agent writes another board in the second before the question', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const { folder } = await page()
        const gate = gated()
        const working = folder.write.bind(folder)
        vi.spyOn(folder, 'write').mockImplementation(async (name, text, options) => {
          if (name === FILES.layer) await gate.promise
          return working(name, text, options)
        })
        await addNote('slow')
        click('Open example')
        await working(FILES.board, JSON.stringify({ ...JSON.parse(refundRaw), id: 'third-board', title: 'Third board', revision: 2 }))
        // The window gains focus, so the folder is looked at at once, and once more 250 ms later.
        act(() => void window.dispatchEvent(new Event('focus')))
        await act(() => vi.advanceTimersByTimeAsync(300))
        expect(question()).toBeNull()
        await leaveAnyway()
        await other()
        await act(() => vi.advanceTimersByTimeAsync(6100))
        expect(panel().queryByRole('heading', { name: 'Third board' })).toBeNull()
        gate.resolve()
      } finally {
        vi.useRealTimers()
      }
    })

    it('opens the board that the agent wrote while the question was there once the user stayed and the notes are saved', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const there = await unsaved()
        click('Open example')
        await waitFor(() => expect(question()).not.toBeNull())
        await arrives(there)
        answer('Stay')
        expect(onPage('Kept in the page')).not.toBeNull()
        await there.heal()
        await panel().findByRole('heading', { name: 'Third board' })
        const parked = there.folder.files.get(parkedFile(NOTHING.boardId))?.text ?? '{}'
        expect((JSON.parse(parked) as Layer).notes.map((n) => n.text)).toEqual(['Kept in the page'])
      } finally {
        vi.useRealTimers()
      }
    })

    it('ends when the save fails after the page is gone', async () => {
      const { folder } = await page()
      const gate = gated()
      let tries = 0
      vi.spyOn(folder, 'write').mockImplementation(async () => {
        // A page that tries for good would never let this test end.
        if (++tries > 20) return new Promise<never>(() => {})
        await gate.promise
        throw new Error('disk full')
      })
      await addNote('slow')
      click('Open example')
      await waitFor(() => expect(tries).toBe(1))
      cleanup()
      gate.resolve()
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
      expect(tries).toBeLessThan(5)
    })

    it('does not ask when the board file is the board that is open, because its notes stay', async () => {
      await unsaved()
      act(() => openBoardFile(refundRaw, 'again.board.json'))
      await saved()
      expect(question()).toBeNull()
      expect(onPage('Kept in the page')).not.toBeNull()
    })

    it('keeps the notes this browser holds for the board when its file opens over its folder', async () => {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      const board = JSON.parse(refundRaw) as Parameters<typeof store.saveBoard>[0]
      await store.saveBoard(board)
      await store.saveLayer({ ...NOTHING, notes: [noteOf('In this browser', 'note-bbbbbb')] })
      store.close()
      const { folder } = await page()
      await addNote('In the folder')
      await waitFor(() => expect(mine(folder)).toEqual(['In the folder']))
      act(() => openBoardFile(refundRaw, 'again.board.json'))
      await waitFor(() => expect(onPage('In this browser')).not.toBeNull())
      await saved()
      expect(question()).toBeNull()
      const after = await openStore()
      const kept = (await after.loadBoard(board.id))?.layer as Layer | undefined
      after.close()
      expect(kept?.notes.map((n) => n.text)).toEqual(['In this browser'])
      expect(mine(folder)).toEqual(['In the folder'])
    })

    it('asks before it leaves folder notes that cannot be saved for the notes this browser holds', async () => {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      await store.saveBoard(JSON.parse(refundRaw) as Parameters<typeof store.saveBoard>[0])
      await store.saveLayer({ ...NOTHING, notes: [noteOf('In this browser', 'note-bbbbbb')] })
      store.close()
      const there = await failing()
      act(() => openBoardFile(refundRaw, 'again.board.json'))
      await waitFor(() => expect(question()).not.toBeNull(), { timeout: 3000 })
      answer('Stay')
      expect(onPage('Kept in the page')).not.toBeNull()
      await there.heal()
      await waitFor(() => expect(mine(there.folder)).toEqual(['Kept in the page']))
    })

    it('brings the folder notes along when this browser holds the board with no notes of its own', async () => {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      await store.saveBoard(JSON.parse(refundRaw) as Parameters<typeof store.saveBoard>[0])
      await store.saveLayer(NOTHING)
      store.close()
      await unsaved()
      act(() => openBoardFile(refundRaw, 'again.board.json'))
      await saved()
      expect(question()).toBeNull()
      expect(onPage('Kept in the page')).not.toBeNull()
    })

    /** Another tab saves the board in this browser with a note, after this page listed the boards. */
    const savedElsewhere = async (layer: unknown = { ...NOTHING, notes: [noteOf('In this browser', 'note-bbbbbb')] }) => {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      await store.saveBoard(JSON.parse(refundRaw) as Parameters<typeof store.saveBoard>[0])
      await store.saveLayer(layer as Layer)
      store.close()
    }
    const keptHere = async () => {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      const kept = (await store.loadBoard(JSON.parse(refundRaw).id as string))?.layer
      store.close()
      return kept
    }

    it('keeps the notes that another tab saved in this browser after the page listed the boards, when the file opens over its folder', async () => {
      const { folder } = await page()
      await addNote('In the folder')
      await waitFor(() => expect(mine(folder)).toEqual(['In the folder']))
      await savedElsewhere()
      act(() => openBoardFile(refundRaw, 'again.board.json'))
      await waitFor(() => expect(onPage('In this browser')).not.toBeNull())
      await saved()
      expect(((await keptHere()) as Layer).notes.map((n) => n.text)).toEqual(['In this browser'])
      expect(mine(folder)).toEqual(['In the folder'])
    })

    it('keeps the notes that another tab saved in this browser after the page listed the boards, when the file of another board opens', async () => {
      await page()
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      const board = JSON.parse(otherBoard) as Parameters<typeof store.saveBoard>[0]
      await store.saveBoard(board)
      await store.saveLayer({ ...emptyLayer(board.id), notes: [noteOf('In this browser', 'note-bbbbbb')] })
      store.close()
      act(() => openBoardFile(otherBoard, 'other.board.json'))
      await other()
      await waitFor(() => expect(onPage('In this browser')).not.toBeNull())
    })

    it('does not open the file over its folder when this browser holds notes for the board that it cannot read', async () => {
      const { folder } = await page()
      await addNote('In the folder')
      await waitFor(() => expect(mine(folder)).toEqual(['In the folder']))
      const newer = { ...NOTHING, format: 'anatomy-layer-99', notes: [noteOf('From a newer Anatomy', 'note-bbbbbb')] }
      await savedElsewhere(newer)
      act(() => openBoardFile(refundRaw, 'again.board.json'))
      await screen.findByText(`The notes this browser keeps for "${refund.title}" could not be read, so the file was not opened.`)
      await saved()
      expect(onPage('In the folder')).not.toBeNull()
      expect(await keptHere()).toEqual(newer)
    })

    it('does not open the file over its folder when this browser cannot be read', async () => {
      const { folder } = await page()
      await addNote('In the folder')
      await waitFor(() => expect(mine(folder)).toEqual(['In the folder']))
      await savedElsewhere()
      const get = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(() => {
        throw new DOMException('The disk is not there.', 'UnknownError')
      })
      act(() => openBoardFile(refundRaw, 'again.board.json'))
      await screen.findByText(/^The notes this browser keeps for ".*" could not be read, so the file was not opened\./)
      get.mockRestore()
      await saved()
      expect(onPage('In the folder')).not.toBeNull()
      expect(((await keptHere()) as Layer).notes.map((n) => n.text)).toEqual(['In this browser'])
    })

    it.each(ways.filter(([name]) => name !== 'the same folder'))('saves the words typed in a note before %s opens', async (_, go, arrived) => {
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      await store.saveBoard(JSON.parse(otherBoard) as Parameters<typeof store.saveBoard>[0])
      store.close()
      const there = await page()
      const second = createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
      await addNote('first words')
      await waitFor(() => expect(mine(there.folder)).toEqual(['first words']))
      const notes = within(panel().getByRole('region', { name: 'Notes' }))
      fireEvent.click(notes.getByRole('button', { name: /^Edit/ }))
      fireEvent.change(panel().getByRole('textbox', { name: 'Edit note' }), { target: { value: 'typed words' } })
      go({ ...there, second } as Parameters<typeof go>[0])
      await arrived()
      expect(question()).toBeNull()
      expect(mine(there.folder)).toEqual(['typed words'])
    })

    it('does not ask when there is no work of the user', async () => {
      const folder = repo()
      const working = folder.write.bind(folder)
      folder.write = async (name, text, options) => {
        if (name === FILES.layer) throw new Error('disk full')
        return working(name, text, options)
      }
      appWithPicker(memoryFolderAccess(folder))
      fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
      await opened()
      await screen.findByRole('alert')
      click('Open example')
      await other()
      expect(question()).toBeNull()
    })

    it('asks when this browser cannot store anything', async () => {
      vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
        throw new DOMException('no', 'SecurityError')
      })
      appWithPicker(memoryFolderAccess(undefined))
      await waitFor(() => expect(document.querySelector('input[type="file"]')).not.toBeNull())
      act(() => openBoardFile(refundRaw, 'board.json'))
      await opened()
      click('Open example')
      await other()
      await addNote('Only here')
      act(() => openBoardFile(refundRaw, 'board.json'))
      await waitFor(() => expect(question()).not.toBeNull())
      answer('Stay')
      expect(onPage('Only here')).not.toBeNull()
      // The file of the board that is open asks nothing, because its notes stay.
      act(() => openBoardFile(otherBoard, 'board.json'))
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(question()).toBeNull()
      expect(onPage('Only here')).not.toBeNull()
    })
  })
})

describe('notes from a safety copy', () => {
  const boardId = (JSON.parse(refundRaw) as { id: string }).id
  const at = '2026-01-01T00:00:00.000Z'
  const noteOf = (text: string, id: string) =>
    ({ id, kind: 'note', text, target: { type: 'board' }, targetFingerprint: 'x', createdAt: at, updatedAt: at }) as const
  const withNotes = (...notes: ReturnType<typeof noteOf>[]): Layer => ({ ...emptyLayer(boardId), notes })
  const onPage = (text: string) => within(panel().getByRole('region', { name: 'Notes' })).queryByText(text)
  const saved = () => waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
  const mine = (folder: ReturnType<typeof repo>) => layerOf(folder)?.notes.map((n) => n.text)
  const here = { id: 'a'.repeat(32), folder: '/home/me/shop', here: true, savedAt: new Date('2026-01-02T10:00:00Z'), items: 1 }
  const there = { id: 'b'.repeat(32), folder: '/home/me/shop-main', here: false, savedAt: new Date('2026-01-03T10:00:00Z'), items: 1 }
  const C1 = `Notes for this board were found in Anatomy's safety copies, from ${here.savedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`
  const C2 = 'Notes for this board exist in another folder: /home/me/shop-main.'

  beforeEach(() => {
    sessionStorage.clear()
  })

  /** A folder of the bridge, whose server keeps these copies. */
  function withCopies(listed: SafetyCopy[], texts: Record<string, string>, files?: Record<string, string>) {
    const folder = repo(files)
    const copies = {
      list: vi.fn(async (_board: string) => listed),
      read: vi.fn(async (_board: string, id: string) => texts[id]),
    }
    return Object.assign(folder, { copies })
  }

  async function page(folder: ReturnType<typeof repo>) {
    const access = memoryFolderAccess(folder)
    const view = app(access)
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    return { access, view }
  }

  it('offers the notes of a copy of this folder, and brings them back into the layer with one click', async () => {
    const folder = withCopies([here], { [here.id]: serializeLayer(withNotes(noteOf('Kept by the server', 'note-kept01'))) })
    await page(folder)
    const notice = await screen.findByRole('status', { name: 'Notice' })
    expect(notice).toHaveTextContent(C1)
    expect(folder.copies.list).toHaveBeenCalledWith(boardId)
    fireEvent.click(within(notice).getByRole('button', { name: 'Bring them back' }))
    await waitFor(() => expect(onPage('Kept by the server')).not.toBeNull())
    await waitFor(() => expect(mine(folder)).toEqual(['Kept by the server']))
    await saved()
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })

  it('offers the notes of another folder when this one has none, and copies them here', async () => {
    const folder = withCopies([there], { [there.id]: serializeLayer(withNotes(noteOf('From the main checkout', 'note-main01'))) })
    await page(folder)
    const notice = await screen.findByRole('status', { name: 'Notice' })
    expect(notice).toHaveTextContent(C2)
    fireEvent.click(within(notice).getByRole('button', { name: 'Copy them here' }))
    await waitFor(() => expect(mine(folder)).toEqual(['From the main checkout']))
  })

  it('merges, so a note written while the offer waits stays next to the notes of the copy', async () => {
    const folder = withCopies([here], { [here.id]: serializeLayer(withNotes(noteOf('Kept by the server', 'note-kept01'))) })
    await page(folder)
    const notice = await screen.findByRole('status', { name: 'Notice' })
    await addNote('Written after the open')
    await waitFor(() => expect(mine(folder)).toEqual(['Written after the open']))
    fireEvent.click(within(notice).getByRole('button', { name: 'Bring them back' }))
    await waitFor(() => expect(mine(folder)?.sort()).toEqual(['Kept by the server', 'Written after the open']))
  })

  it('asks for no copies and offers none when the layer already holds work of the user', async () => {
    const layer = serializeLayer(withNotes(noteOf('Already here', 'note-here01')))
    const folder = withCopies(
      [here],
      { [here.id]: serializeLayer(withNotes(noteOf('Kept by the server', 'note-kept01'))) },
      {
        [FILES.board]: refundRaw,
        [FILES.layer]: layer,
      },
    )
    await page(folder)
    await saved()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(folder.copies.list).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })

  it('offers nothing when the user writes a note while the copies are read', async () => {
    const gate = gated()
    const folder = withCopies([here], {})
    folder.copies.read.mockImplementation(async () => {
      await gate.promise
      return serializeLayer(withNotes(noteOf('Kept by the server', 'note-kept01')))
    })
    await page(folder)
    await waitFor(() => expect(folder.copies.read).toHaveBeenCalled())
    await addNote('Written first')
    await act(async () => gate.resolve())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })

  it('does not offer a copy that is not valid for the board', async () => {
    const otherLayer = { ...withNotes(noteOf('Of another board', 'note-other1')), boardId: 'other-board' }
    const folder = withCopies([here], { [here.id]: serializeLayer(otherLayer) })
    await page(folder)
    await waitFor(() => expect(folder.copies.read).toHaveBeenCalled())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })

  it('keeps a dismissed offer away for this board and folder in this tab', async () => {
    const folder = withCopies([here], { [here.id]: serializeLayer(withNotes(noteOf('Kept by the server', 'note-kept01'))) })
    const { access, view } = await page(folder)
    const notice = await screen.findByRole('status', { name: 'Notice' })
    fireEvent.click(within(notice).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
    view.unmount()

    // The page opens the folder again, as after a reload.
    app(access)
    await opened()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
    expect(screen.queryByText('Kept by the server')).toBeNull()
  })

  it('offers again after a reload that left the offer standing', async () => {
    const folder = withCopies([here], { [here.id]: serializeLayer(withNotes(noteOf('Kept by the server', 'note-kept01'))) })
    const { access, view } = await page(folder)
    await screen.findByRole('status', { name: 'Notice' })
    view.unmount()
    app(access)
    await opened()
    expect(await screen.findByRole('status', { name: 'Notice' })).toHaveTextContent(C1)
  })

  it('brings back the places, the revision the reader last reviewed and the answers of the agent with the notes', async () => {
    // The copy was made on revision 1. Revision 2 has a new title and answers the note.
    const board = (text: string) => {
      const parsed = parseBoard(text)
      if (!parsed.ok) throw new Error('The fixture board is not valid.')
      return parsed.board
    }
    const before = board(refundRaw)
    const now = board(
      JSON.stringify({
        ...before,
        revision: 2,
        title: 'Refund approval, revision 2',
        responses: { respondsTo: 'feedback-1', items: [{ feedbackId: 'note-kept01', status: 'answered', text: 'It waits a day.' }] },
      }),
    )
    const part = before.components[0]!.id
    const copy: Layer = {
      ...withNotes(noteOf('Kept by the server', 'note-kept01')),
      positions: { [part]: { x: 1234, y: 567 } },
      placed: { [part]: { x: 1234, y: 567, width: 240, height: 120 } },
      laidOut: layoutStamp(now),
      reviewed: before,
    }
    const folder = withCopies([here], { [here.id]: serializeLayer(copy) }, { [FILES.board]: JSON.stringify(now) })
    const access = memoryFolderAccess(folder)
    app(access)
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await within(await screen.findByTestId('inspector')).findByRole('heading', { name: now.title })
    const notice = await screen.findByRole('status', { name: 'Notice' })
    fireEvent.click(within(notice).getByRole('button', { name: 'Bring them back' }))
    await waitFor(() => expect(mine(folder)).toEqual(['Kept by the server']))
    const written = JSON.parse(folder.files.get(FILES.layer)!.text) as Layer
    expect(written.positions[part]).toEqual({ x: 1234, y: 567 })
    expect(written.placed?.[part]).toEqual({ x: 1234, y: 567, width: 240, height: 120 })
    expect(written.reviewed?.revision).toBe(1)
    expect(written.answers).toEqual([{ id: 'note-kept01', response: { respondsTo: 'feedback-1', status: 'answered', text: 'It waits a day.', changed: [] } }])
  })

  it('keeps the copy in a file, and says so, when it cannot be merged into the open layer', async () => {
    const full = withNotes(...Array.from({ length: 500 }, (_, n) => noteOf(`Kept ${n}`, `note-kept${String(n).padStart(3, '0')}`)))
    const folder = withCopies([here], { [here.id]: serializeLayer(full) })
    await page(folder)
    const notice = await screen.findByRole('status', { name: 'Notice' })
    await addNote('Written after the open')
    await waitFor(() => expect(mine(folder)).toEqual(['Written after the open']))
    fireEvent.click(within(notice).getByRole('button', { name: 'Bring them back' }))
    const kept = await waitFor(() => {
      const found = [...folder.files.keys()].filter((name) => name.startsWith('kept/copy.'))
      expect(found).toHaveLength(1)
      return found[0]!
    })
    expect(await screen.findByText(`Not all notes from the safety copy could be brought back. The copy is kept as ${kept}.`)).toBeInTheDocument()
    expect(screen.queryByText(/Another window changed the same notes/)).toBeNull()
    expect((JSON.parse(folder.files.get(kept as FileName)!.text) as Layer).notes).toHaveLength(500)
    expect(mine(folder)).toEqual(['Written after the open'])
  })

  it('shows what changed since the revision the copy last reviewed, with no reload', async () => {
    // The copy was last reviewed at revision 1. Revision 2 adds a part.
    const parsed = parseBoard(refundRaw)
    if (!parsed.ok) throw new Error('The fixture board is not valid.')
    const before = parsed.board
    const added = { ...before.components[0]!, id: 'audit-log', label: 'Audit log' }
    const now = { ...before, revision: 2, components: [...before.components, added] }
    const copy: Layer = { ...withNotes(noteOf('Kept by the server', 'note-kept01')), reviewed: before }
    const folder = withCopies([here], { [here.id]: serializeLayer(copy) }, { [FILES.board]: JSON.stringify(now) })
    await page(folder)
    const notice = await screen.findByRole('status', { name: 'Notice' })
    expect(screen.queryByRole('status', { name: 'Revision update' })).toBeNull()
    fireEvent.click(within(notice).getByRole('button', { name: 'Bring them back' }))
    expect(await screen.findByRole('status', { name: 'Revision update' })).toHaveTextContent(/1 new part/)
    await waitFor(() => expect(mine(folder)).toEqual(['Kept by the server']))
    expect((JSON.parse(folder.files.get(FILES.layer)!.text) as Layer).reviewed?.revision).toBe(1)
  })

  it('asks for no copies when layer.json cannot be read, since nothing could be saved', async () => {
    const folder = withCopies(
      [here],
      { [here.id]: serializeLayer(withNotes(noteOf('Kept by the server', 'note-kept01'))) },
      {
        [FILES.board]: refundRaw,
        [FILES.layer]: 'x'.repeat(17_000_000),
      },
    )
    await page(folder)
    expect(await screen.findByText('Anatomy cannot read layer.json, so it will not replace it. Your changes stay on this page.')).toBeInTheDocument()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(folder.copies.list).not.toHaveBeenCalled()
    expect(screen.queryByText(C1)).toBeNull()
  })

  it('sends no request for a folder that the user picked in the browser', async () => {
    const fetching = vi.spyOn(globalThis, 'fetch')
    try {
      const folder = browserFolder(directory('shop', {}, { '.anatomy': directory('.anatomy', { [FILES.board]: refundRaw }) }))
      expect(folder.copies).toBeUndefined()
      app(memoryFolderAccess(folder))
      fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
      await opened()
      await addNote('Only in the folder')
      await saved()
      expect(fetching).not.toHaveBeenCalled()
      expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
    } finally {
      fetching.mockRestore()
    }
  })

  it('asks for nothing in a folder of the browser, which has no safety copies', async () => {
    const folder = repo()
    await page(folder)
    await saved()
    expect('copies' in folder).toBe(false)
    expect(screen.queryByRole('status', { name: 'Notice' })).toBeNull()
  })
})
