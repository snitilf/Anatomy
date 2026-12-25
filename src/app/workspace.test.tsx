import 'fake-indexeddb/auto'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { parseBoard } from '../board/validate'
import { layoutStamp } from '../layer/fingerprint'
import { emptyLayer, type Layer } from '../layer/model'
import { serializeLayer } from '../layer/stored'
import { copyFile, FILES, versionOfText, type FileName, type Folder, type SafetyCopy } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess, type MemoryFile } from '../test/memoryFolder'
import { agentFiles, agentReadme, README_MARK } from './agentReadme'
import { FIRST_BOARD_PROMPT } from './agentPrompts'
import { problemsForAgent } from './problemsText'
import { openBoardText } from '../test/openText'
import { boardMenu } from '../test/boardMenu'
import { press } from '../test/press'
import { draftScope, readDrafts } from '../workspace/drafts'
import { otherBoard } from '../test/otherBoard'
import {
  MARKED,
  addNote,
  app,
  appWithPicker,
  asksToStay,
  gated,
  installDialogStubs,
  layerOf,
  onPage,
  opened,
  panel,
  refund,
  repo,
  resetBrowserStorage,
  stopsAtLayer,
} from '../test/workspaceKit'

vi.mock(import('../workspace/folder'), async (original) => (await import('../test/folderBridge')).withBridge(await original()))

beforeAll(installDialogStubs)
beforeEach(resetBrowserStorage)

describe('folder mode with a file that is too large', () => {
  it('reports a board over the limit without reading it, and opens the board when a valid one is written', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const folder = repo({ [FILES.board]: 'x'.repeat(1_200_000) })
    const read = vi.spyOn(folder, 'read')
    app(memoryFolderAccess(folder))
    expect(await screen.findByText('The file is 1,200,000 bytes. The limit is 1,000,000 bytes.')).toBeInTheDocument()
    await expect(read.mock.results[0]!.value).rejects.toMatchObject({ name: 'FileTooLargeError' })
    // The folder is still watched: the next board the agent writes opens.
    await folder.write(FILES.board, refundRaw)
    await act(() => vi.advanceTimersByTimeAsync(6100))
    expect(await opened()).toBeInTheDocument()
  })

  it('opens the board of a folder whose layer is far over the limit, keeps that file, and stays unsaved', async () => {
    const folder = repo({ [FILES.board]: refundRaw, [FILES.layer]: 'x'.repeat(17_000_000) })
    const read = vi.spyOn(folder, 'read')
    app(memoryFolderAccess(folder))
    await opened()
    expect(await screen.findByText('Could not read layer.json, so it is not replaced. Your changes stay on this page.')).toBeInTheDocument()
    await addNote('Only in this page')
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. Could not write to the folder.')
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
    await opened()
    await addNote('Belongs to the first board')
    await waitFor(() => expect(layerOf(first)?.notes).toHaveLength(1), { timeout: 10_000 })
    stopsAtLayer(second)

    access.next = second
    fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
    expect(await screen.findByText(/Could not read layer\.json in shop/)).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(second.files.get(FILES.layer)?.text).toBe(kept)
    expect([...second.files.keys()]).toEqual([FILES.board, FILES.layer])
  })

  it('keeps watching the open folder when the next folder cannot be opened', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const first = repo()
    const second = repo({ [FILES.board]: otherBoard })
    stopsAtLayer(second)
    const access = memoryFolderAccess(first)
    appWithPicker(access)
    await opened()
    access.next = second
    fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
    expect(await screen.findByText(/Could not read layer\.json in shop/)).toBeInTheDocument()

    const next = JSON.parse(refundRaw) as { revision: number; components: { summary: string }[] }
    next.revision = 2
    next.components[0]!.summary = 'Says something new.'
    await first.write(FILES.board, JSON.stringify(next))
    await act(() => vi.advanceTimersByTimeAsync(6100))
    fireEvent.click(await screen.findByRole('button', { name: /^Notes/, pressed: false }))
    expect(await panel().findByRole('heading', { name: 'Changes' })).toBeInTheDocument()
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
    await opened()
    await addNote('Belongs to the first board')
    await waitFor(() => expect(layerOf(first)?.notes).toHaveLength(1), { timeout: 10_000 })

    access.next = second
    fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
    expect(await within(await screen.findByTestId('inspector')).findByRole('heading', { name: 'Another board' }, { timeout: 5000 })).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(writes.join('')).not.toContain('Belongs to the first board')
  })

  it('keeps a helper file over 2 MB without reading it, and still writes the others', async () => {
    const big = MARKED + 'x'.repeat(2_000_001)
    const folder = repo({ 'guide/ask.md': big })
    app(memoryFolderAccess(folder))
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

  it('says when the folder has no board, and opens the board as soon as the agent writes it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const folder = repo({})
    app(memoryFolderAccess(folder))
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
  })

  it('keeps a topic file the user took over, and refreshes one Anatomy wrote before', async () => {
    const mine = '# My own way to ask\n'
    const older = '<!-- Written by Anatomy, which replaces this file when the format changes. Delete this line to keep your own version. -->\n\nOld.\n'
    const folder = repo({ 'guide/ask.md': mine, 'guide/honesty.md': older })
    app(memoryFolderAccess(folder))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } })
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Copy prompt' }))
    await waitFor(() => expect(folder.files.get('guide/honesty.md')?.text).toContain('## Honesty rules'))
    expect(folder.files.get('guide/ask.md')?.text).toBe(mine)
    // Nothing lands outside .anatomy: every name the app wrote is a file in it or in its guide folder.
    for (const name of folder.files.keys()) expect(name).toMatch(/^(?:guide\/)?[a-z0-9][a-z0-9.-]*$/i)
  })

  it('shows a new revision through the notes and keeps the notes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const folder = repo()
    app(memoryFolderAccess(folder))
    await opened()
    await addNote('Still mine')
    const next = JSON.parse(refundRaw) as { revision: number; components: { summary: string }[] }
    next.revision = 2
    next.components[0]!.summary = 'Says something new.'
    await folder.write(FILES.board, JSON.stringify(next))
    await act(() => vi.advanceTimersByTimeAsync(4100))
    fireEvent.click(await screen.findByRole('button', { name: /^Notes/, pressed: false }))
    expect(await panel().findByRole('heading', { name: 'Changes' })).toBeInTheDocument()
    fireEvent.click(panel().getByRole('button', { name: 'Close notes' }))
    expect(within(panel().getByRole('region', { name: 'Notes' })).getByText('Still mine')).toBeInTheDocument()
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
    await opened()
    expect(within(panel().getByRole('region', { name: 'Notes' })).getByText('Written by a later version')).toBeInTheDocument()
    const copy = copyFile(await versionOfText(text))
    expect(folder.files.get(copy)?.text).toBe(text)
    expect(await screen.findByText(`Some saved work is from a newer Anatomy. It is kept as ${copy}.`)).toBeInTheDocument()
  })

  it('keeps a layer file that is no layer as a copy and starts a new one', async () => {
    const folder: Folder & { files: Map<string, MemoryFile> } = repo({ [FILES.board]: refundRaw, [FILES.layer]: '{ not json' })
    app(memoryFolderAccess(folder))
    await opened()
    const copy = copyFile(await versionOfText('{ not json'))
    expect(folder.files.get(copy)?.text).toBe('{ not json')
    expect(await screen.findByText(`Could not read layer.json. It is kept as ${copy}.`)).toBeInTheDocument()
  })
})

/** The watched line, read as one line of text however its spans split it. */
const watchedLine = (text: string) => (_: string, el: Element | null) => el?.hasAttribute('data-watching') === true && el.textContent === text

describe('a board file with problems', () => {
  const next = (change: (board: { revision: number; goal?: string; title?: string }) => void) => {
    const board = JSON.parse(refundRaw) as { revision: number; goal?: string; title?: string }
    change(board)
    return JSON.stringify(board)
  }
  const looked = () => act(() => vi.advanceTimersByTimeAsync(4100))

  it('says on the page what is wrong with the first board, and with each file after it, until one opens', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const folder = repo({})
    app(memoryFolderAccess(folder))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    await folder.write(
      FILES.board,
      next((b) => {
        delete b.goal
        delete b.title
      }),
    )
    await looked()
    const heading = await screen.findByRole('heading', { name: 'The board of shop cannot be read.' })
    const said = screen.getByRole('alert')
    expect(said).toHaveTextContent('2 problems')
    // What is wrong, then the problems, then the rest, in the page itself.
    const examples = screen.getByRole('region', { name: 'Examples' })
    expect(heading.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(said.compareDocumentPosition(examples) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(document.querySelector('[data-notices]')).not.toContainElement(said)

    await folder.write(
      FILES.board,
      next((b) => delete b.goal),
    )
    await looked()
    expect(screen.getByRole('alert')).toHaveTextContent('1 problem')
    await folder.write(FILES.board, refundRaw)
    await looked()
    expect(await opened()).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('offers every problem of a file that breaks while its board is open, and leaves that board and its notes alone', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const folder = repo()
    app(memoryFolderAccess(folder))
    await opened()
    await addNote('Still mine')
    await waitFor(() => expect(layerOf(folder)?.notes).toHaveLength(1), { timeout: 10_000 })
    const layer = folder.files.get(FILES.layer)!.text
    const text = next((b) => {
      b.revision = 2
      delete b.goal
      delete b.title
    })
    await folder.write(FILES.board, text)
    await looked()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    fireEvent.click(within(screen.getByRole('status', { name: 'Board file problem' })).getByRole('button', { name: 'Copy for your agent' }))
    const parsed = parseBoard(text)
    if (parsed.ok) throw new Error('the board is broken')
    expect(parsed.errors).toHaveLength(2)
    expect(writeText).toHaveBeenCalledWith(problemsForAgent({ fileName: 'shop/.anatomy/board.json', errors: parsed.errors, folder: 'shop' }))
    expect(await opened()).toBeInTheDocument()
    expect(onPage('Still mine')).toBeInTheDocument()
    expect(folder.files.get(FILES.layer)!.text).toBe(layer)
  })
})

describe('the watched file', () => {
  it('says which file it watches while the folder has no board, and names only the folder by the title once the board opens', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const folder = repo({})
    app(memoryFolderAccess(folder))
    await screen.findByRole('heading', { name: 'shop has no board yet.' })
    expect(within(screen.getByRole('main')).getByText(watchedLine('Watching shop/.anatomy/board.json'))).toBeInTheDocument()
    await folder.write(FILES.board, refundRaw)
    await act(() => vi.advanceTimersByTimeAsync(4100))
    expect(await opened()).toBeInTheDocument()
    expect(panel().queryByText(/^Watching /)).toBeNull()
    expect(boardMenu()).toHaveAttribute('aria-description', 'From shop')
  })

  it('says nothing about watching a board that is in no folder', async () => {
    appWithPicker(memoryFolderAccess(undefined))
    act(() => {
      openBoardText(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    expect(document.querySelector('[data-watching]')).toBeNull()
  })
})

describe('How to make a board with a folder open', () => {
  it('teaches the folder loop: the short prompt, no downloads, and the map opening here', async () => {
    const folder = repo({})
    app(memoryFolderAccess(folder))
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
    appWithPicker(memoryFolderAccess(undefined))
    act(() => {
      openBoardText(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Not saved')
    expect(alert).toHaveTextContent('The browser could not save')
    expect(within(alert).getByRole('button', { name: 'Download' })).toBeInTheDocument()
    expect(within(alert).queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('offers Try again after a write fails that a second try can fix', async () => {
    appWithPicker(memoryFolderAccess(undefined))
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })
    act(() => {
      openBoardText(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    const alert = await screen.findByRole('alert')
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    put.mockRestore()
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('leaving with work that is not saved', () => {
  it('asks while a folder write has failed, and no longer once it is saved', async () => {
    const folder = repo()
    app(memoryFolderAccess(folder))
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
    appWithPicker(memoryFolderAccess(undefined))
    act(() => {
      openBoardText(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    await screen.findByRole('alert')
    expect(asksToStay()).toBe(false)
    await addNote('Only in this page')
    await waitFor(() => expect(asksToStay()).toBe(true))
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
  const C1 = `Found notes for this board from ${here.savedAt.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`
  const C2 = 'Found notes for this board in another folder: /home/me/shop-main.'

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
    expect(await screen.findByText(`Could not bring back all notes. The copy is kept as ${kept}.`)).toBeInTheDocument()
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
    expect(await screen.findByRole('status', { name: 'Revision update' })).toHaveTextContent(/1 change/)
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
    expect(await screen.findByText('Could not read layer.json, so it is not replaced. Your changes stay on this page.')).toBeInTheDocument()
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(folder.copies.list).not.toHaveBeenCalled()
    expect(screen.queryByText(C1)).toBeNull()
  })
})

describe('deleting a board', () => {
  it('keeps its drafts when the delete fails', async () => {
    appWithPicker(memoryFolderAccess(undefined))
    act(() => {
      openBoardText(refundRaw, 'refund-approval.board.json')
    })
    expect(await opened()).toBeInTheDocument()
    fireEvent.change(panel().getByRole('textbox', { name: 'Add a note' }), { target: { value: 'half a thought' } })
    const words = () => readDrafts(draftScope(undefined, 'refund-approval')).map((d) => d.text)
    vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => {
      throw new DOMException('broke', 'UnknownError')
    })
    press(boardMenu())
    fireEvent.click(await screen.findByRole('button', { name: 'Home' }))
    fireEvent.click(await screen.findByRole('button', { name: `Delete ${refund.title}` }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/^Could not delete the board\./)).toBeInTheDocument()
    expect(words()).toEqual(['half a thought'])
  })
})
