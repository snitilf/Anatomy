import 'fake-indexeddb/auto'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { emptyLayer, serializeLayer } from '../layer/model'
import { StorageError } from '../workspace/db'
import { FILES, type Folder } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess, type MemoryFile } from '../workspace/memoryFolder'
import { agentFiles, agentReadme, README_MARK } from './agentReadme'
import { FIRST_BOARD_PROMPT } from './agentPrompts'
import { openBoardFile } from '../test/openFile'
import { AppStoreProvider } from './AppStoreProvider'
import { Shell } from './Shell'
import { WorkspaceProvider } from './workspace'
import { useWorkspace } from './workspaceContext'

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

const layerOf = (folder: ReturnType<typeof repo>) => JSON.parse(folder.files.get(FILES.layer)?.text ?? 'null') as { notes: { text: string }[] } | null

async function addNote(text: string) {
  fireEvent.change(panel().getByRole('textbox', { name: 'Add a note' }), { target: { value: text } })
  fireEvent.click(panel().getByRole('button', { name: 'Add' }))
}

const MARKED = '<!-- Written by Anatomy, which replaces this file when the format changes. Delete this line to keep your own version. -->\n\n'

/** A button that opens the folder the access picks next, as the open menu does while a board is open. */
function PickAgain() {
  const { openFolder } = useWorkspace()
  return <button onClick={openFolder}>Pick again</button>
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

  it('does not write the open board layer into a folder whose layer is far over the limit, and keeps that file', async () => {
    const first = repo()
    const second = repo({ [FILES.board]: otherBoard, [FILES.layer]: 'x'.repeat(17_000_000) })
    const access = memoryFolderAccess(first)
    appWithPicker(access)
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await addNote('Belongs to the first board')
    await waitFor(() => expect(layerOf(first)?.notes).toHaveLength(1), { timeout: 10_000 })
    const read = vi.spyOn(second, 'read')

    access.pick = async () => second
    fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
    expect(await screen.findByText(/could not read layer\.json in shop/)).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    await expect(read.mock.results.find((_, n) => read.mock.calls[n]![0] === FILES.layer)!.value).rejects.toMatchObject({ name: 'FileTooLargeError' })
    expect(second.files.get(FILES.layer)?.text).toBe('x'.repeat(17_000_000))
    expect(second.files.has(FILES.layerBackup)).toBe(false)
  })

  it('keeps watching the open folder when the next folder cannot be opened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      const first = repo()
      const second = repo({ [FILES.board]: otherBoard, [FILES.layer]: 'x'.repeat(17_000_000) })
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
    // The crumb names the folder.
    expect(within(screen.getByRole('banner')).getByRole('button', { name: 'shop' })).toBeInTheDocument()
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

  it('opens a layer from a later version without the fields it does not know, and keeps the whole file as a backup once', async () => {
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
    expect(folder.files.get(FILES.layerBackup)?.text).toBe(text)
    expect(await screen.findByText(/newer version of Anatomy was kept in layer\.backup\.json/)).toBeInTheDocument()
  })

  it('keeps a layer file it cannot read as a backup and starts a new one', async () => {
    const folder: Folder & { files: Map<string, MemoryFile> } = repo({ [FILES.board]: refundRaw, [FILES.layer]: '{ not json' })
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    expect(folder.files.get(FILES.layerBackup)?.text).toBe('{ not json')
    expect(await screen.findByText(/kept as layer.backup.json/)).toBeInTheDocument()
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
    expect(asksToStay()).toBe(false)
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
    expect(asksToStay()).toBe(false)
  })

  it('writes what waits at once when the page is asked to leave', async () => {
    const folder = repo()
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())
    const write = vi.spyOn(folder, 'write')
    await addNote('Written on the way out')
    write.mockClear()
    expect(asksToStay()).toBe(true)
    expect(write).toHaveBeenCalledWith(FILES.layer, expect.stringContaining('Written on the way out'))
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

describe('a layer file that changed while the page could not save', () => {
  const mine = (folder: ReturnType<typeof repo>) => layerOf(folder)?.notes.map((n) => n.text)
  const notice = () => screen.queryByText('layer.json changed on disk. The other version is in layer.backup.json.')
  const saved = () => waitFor(() => expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull())

  /** A folder with a saved layer, and a page whose next save of it fails until `heal`. */
  async function failing() {
    const folder = repo()
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await saved()
    const working = folder.write.bind(folder)
    const broken = new Set<string>([FILES.layer])
    folder.write = async (name, text) => {
      if (broken.has(name)) throw new Error('disk full')
      return working(name, text)
    }
    await addNote('Kept in the page')
    await screen.findByRole('alert')
    const tryAgain = () => fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    const heal = () => {
      broken.clear()
      tryAgain()
    }
    return { folder, working, broken, heal, tryAgain }
  }

  it('is kept as a backup before the save that writes over it, and a notice says so once', async () => {
    const { folder, working, heal } = await failing()
    const other = JSON.stringify({ written: 'by another tab' })
    await working(FILES.layer, other)
    heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.get(FILES.layerBackup)?.text).toBe(other)
    await waitFor(() => expect(notice()).not.toBeNull())
    // The next save is an ordinary one: it does not look at the file first.
    await saved()
    const read = vi.spyOn(folder, 'read')
    await addNote('And one more')
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page', 'And one more']))
    expect(read.mock.calls.some(([name]) => name === FILES.layer)).toBe(false)
    expect(folder.files.get(FILES.layerBackup)?.text).toBe(other)
  })

  it('writes no backup when the file did not change', async () => {
    const { folder, heal } = await failing()
    heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.has(FILES.layerBackup)).toBe(false)
    expect(notice()).toBeNull()
  })

  it('writes no backup when the file is gone', async () => {
    const { folder, heal } = await failing()
    folder.files.delete(FILES.layer)
    heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.has(FILES.layerBackup)).toBe(false)
    expect(notice()).toBeNull()
  })

  it('leaves the file alone and stays unsaved while the backup cannot be written', async () => {
    const { folder, working, broken, heal, tryAgain } = await failing()
    const other = JSON.stringify({ written: 'by another tab' })
    await working(FILES.layer, other)
    broken.delete(FILES.layer)
    broken.add(FILES.layerBackup)
    tryAgain()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Not saved. Anatomy could not write to the folder.')
    expect(folder.files.get(FILES.layer)?.text).toBe(other)
    heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.get(FILES.layerBackup)?.text).toBe(other)
  })

  it('is named by the notice when the backup was written and the save failed again, and is not kept twice', async () => {
    const { folder, working, tryAgain, heal } = await failing()
    const other = JSON.stringify({ written: 'by another tab' })
    await working(FILES.layer, other)
    tryAgain()
    await waitFor(() => expect(notice()).not.toBeNull())
    expect(folder.files.get(FILES.layerBackup)?.text).toBe(other)
    expect(folder.files.get(FILES.layer)?.text).toBe(other)
    expect(document.querySelector('[data-save-state="saved"]')).toBeNull()
    folder.files.delete(FILES.layerBackup)
    heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.has(FILES.layerBackup)).toBe(false)
  })

  /** A page whose next save keeps a backup and then waits in the write of the layer until `release`. */
  async function hanging() {
    const { folder, working, broken, tryAgain } = await failing()
    const other = JSON.stringify({ written: 'by another tab' })
    await working(FILES.layer, other)
    broken.clear()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, text) => {
      if (name === FILES.layer) await gate
      return working(name, text)
    })
    tryAgain()
    await waitFor(() => expect(write).toHaveBeenCalledWith(FILES.layer, expect.stringContaining('Kept in the page')))
    expect(folder.files.get(FILES.layerBackup)?.text).toBe(other)
    expect(folder.files.get(FILES.layer)?.text).toBe(other)
    return { folder, release }
  }

  it('is named by the notice while the save that follows the backup still waits', async () => {
    const { folder, release } = await hanging()
    await waitFor(() => expect(notice()).not.toBeNull())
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
    const warning = () => screen.queryByText(/names the lesson "no-such-lesson"/)
    await waitFor(() => expect(warning()).not.toBeNull())
    expect(notice()).toBeNull()
    release()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    // The new board is saved after the write that waited, so everything that write says was said by now.
    await saved()
    expect(notice()).toBeNull()
    expect(warning()).not.toBeNull()
  })

  it.each([
    ['folder', 'Not saved. Anatomy could not write to the folder.'],
    ['stopped', 'Not saved. Anatomy stopped. Start it again.'],
  ] as const)('a write that the folder refuses as "%s" says that in the alert', async (kind, message) => {
    const { folder, tryAgain } = await failing()
    vi.spyOn(folder, 'write').mockRejectedValue(new StorageError(kind, 'refused'))
    tryAgain()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(message))
  })

  it('is the file it opened when the first save fails, so the next save writes no backup', async () => {
    const before = serializeLayer(emptyLayer((JSON.parse(refundRaw) as { id: string }).id))
    const folder = repo({ [FILES.board]: refundRaw, [FILES.layer]: before })
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation((name, text) => {
      if (name === FILES.layer) return Promise.reject(new Error('disk full'))
      return working(name, text)
    })
    app(memoryFolderAccess(folder))
    fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
    await opened()
    await addNote('Kept in the page')
    await screen.findByRole('alert')
    expect(folder.files.get(FILES.layer)?.text).toBe(before)
    write.mockImplementation(working)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    await saved()
    expect(folder.files.has(FILES.layerBackup)).toBe(false)
    expect(notice()).toBeNull()
  })

  it('stays unsaved while the file cannot be read', async () => {
    const { folder, working, broken, tryAgain } = await failing()
    const other = JSON.stringify({ written: 'by another tab' })
    await working(FILES.layer, other)
    broken.clear()
    const read = vi.spyOn(folder, 'read').mockRejectedValue(new DOMException('no', 'NotReadableError'))
    tryAgain()
    await waitFor(() => expect(read).toHaveBeenCalledWith(FILES.layer))
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. Anatomy could not write to the folder.')
    expect(folder.files.get(FILES.layer)?.text).toBe(other)
    read.mockRestore()
    tryAgain()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.get(FILES.layerBackup)?.text).toBe(other)
  })
})
