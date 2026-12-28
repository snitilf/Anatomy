import 'fake-indexeddb/auto'
import { bridge } from '../test/folderBridge'
import { PickAgain } from '../test/PickAgain'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { mergeLayers } from '../layer/merge'
import { emptyLayer, type Layer } from '../layer/model'
import { serializeLayer } from '../layer/stored'
import { StorageError } from '../workspace/db'
import { FILES, parkedFile } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess } from '../test/memoryFolder'
import { openBoardText } from '../test/openText'
import { AppStoreProvider } from './AppStoreProvider'
import { Shell } from './Shell'
import { AppStoreContext, createAppStore } from './store'
import { WorkspaceProvider } from './workspace'
import { otherBoard } from '../test/otherBoard'
import {
  NOTHING,
  addNote,
  addThere,
  bad,
  copyOf,
  failing,
  gated,
  installDialogStubs,
  leaveAnyway,
  looked,
  mine,
  noteOf,
  notice,
  onPage,
  opened,
  page,
  panel,
  plus,
  put,
  question,
  repo,
  resetBrowserStorage,
  saved,
  stopLooking,
} from '../test/workspaceKit'

vi.mock(import('../workspace/folder'), async (original) => (await import('../test/folderBridge')).withBridge(await original()))

beforeAll(installDialogStubs)
beforeEach(resetBrowserStorage)

describe('a layer file that somebody else writes', () => {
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

  it('shows the notes of another window with no change of its own, and saves nothing for it', async () => {
    const { folder, store } = await page()
    const write = vi.spyOn(folder, 'write')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    addThere(folder, plus('From the other window', 'note-theirs'))
    await looked(300)
    expect(onPage('From the other window')).not.toBeNull()
    const layer = store.getState().layer
    await looked(60_000)
    expect(write).not.toHaveBeenCalled()
    expect(store.getState().layer).toBe(layer)
    expect(document.querySelector('[data-save-state="saved"]')).not.toBeNull()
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
      const { write } = await deleted()
      await waitFor(() => expect(document.querySelector('[data-save-state="unsaved"]')).not.toBeNull())
      expect(document.querySelector('[data-save-state="unsaved"]')).toHaveTextContent('Not saved')
      await looked(60_000)
      expect(write).not.toHaveBeenCalled()
    })

    it('saves the notes before another folder opens', async () => {
      const { folder, access } = await deleted()
      vi.useRealTimers()
      access.next = second()
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await panel().findByRole('heading', { name: 'Another board' })
      expect(mine(folder)).toEqual(['Kept in the page'])
    })

    it('is saved again when the file comes back with the notes of the page', async () => {
      const { folder, write, text } = await deleted()
      await waitFor(() => expect(document.querySelector('[data-save-state="unsaved"]')).not.toBeNull())
      // `git stash pop` puts back the file that the stash took.
      put(folder, FILES.layer, text)
      await looked(300)
      await looked(300)
      await saved()
      expect(write).not.toHaveBeenCalled()
      expect(onPage('Kept in the page')).not.toBeNull()
    })
  })

  it('shows the notes of another window in a folder where the page cannot write', async () => {
    const { folder } = await failing()
    vi.useFakeTimers({ shouldAdvanceTime: true })
    addThere(folder, plus('From the other window', 'note-theirs'))
    await looked(300)
    await looked(300)
    expect(onPage('From the other window')).not.toBeNull()
    expect(onPage('Kept in the page')).not.toBeNull()
    // The page tries again with both, and still says that its own note is not saved.
    await looked(2000)
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved')
    expect(onPage('From the other window')).not.toBeNull()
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
    for (const text of [bad, serializeLayer({ ...emptyLayer('another'), notes: [noteOf('not here', 'note-theirs')] })]) {
      put(folder, FILES.layer, text)
      await looked(10_000)
      expect(store.getState().layer).toBe(layer)
      expect(folder.files.get(FILES.layer)?.text).toBe(text)
    }
    expect(write).not.toHaveBeenCalled()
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
    // Only the save reads what the other window wrote. A page that had shown it would replace words that the user saw, with no copy.
    stopLooking(folder)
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
    expect(await screen.findByText(`Another window changed the same notes. Its version is kept as ${calls[0]![0]}.`)).toBeInTheDocument()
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
    expect(await screen.findByRole('alert')).toHaveTextContent('Not saved. Could not write to the folder.')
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
      openBoardText(otherBoard, 'other.board.json')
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
      openBoardText(otherBoard, 'other.board.json')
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
      openBoardText(otherBoard, 'other.board.json')
    })
    await leaveAnyway()
    await panel().findByRole('heading', { name: 'Another board' })
    gate.resolve()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    await saved()
    expect(await notice()).toBeNull()
  })

  /** This browser holds the other board, so it opens with a saved version of itself. */
  async function holdOtherBoard() {
    const { openStore } = await import('../workspace/db')
    const store = await openStore()
    await store.saveBoard(JSON.parse(otherBoard) as Parameters<typeof store.saveBoard>[0])
    store.close()
  }
  const openOther = async () => {
    act(() => openBoardText(otherBoard, 'other.board.json'))
    await panel().findByRole('heading', { name: 'Another board' })
  }

  it('takes its notice with it when a board that this browser holds opens', async () => {
    await holdOtherBoard()
    await page(repo({ [FILES.board]: refundRaw, [FILES.layer]: bad }))
    await waitFor(async () => expect(await notice()).not.toBeNull())
    await openOther()
    expect(await notice()).toBeNull()
  })

  it.each([
    ['holds', holdOtherBoard],
    ['does not hold', async () => {}],
  ])('names a copy that the save on the way out made over the next board, which this browser %s', async (_, hold) => {
    await hold()
    const { folder, dispatch } = await page()
    stopLooking(folder)
    put(folder, FILES.layer, bad)
    act(() => dispatch({ type: 'noteAdded', kind: 'note', text: 'on the way out', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }))
    await openOther()
    expect(mine(folder)).toEqual(['on the way out'])
    expect(await notice()).not.toBeNull()
    // It could be read over this board, so it goes with it.
    act(() => openBoardText(refundRaw, 'refund.board.json'))
    await opened()
    expect(await notice()).toBeNull()
  })

  const pickFolder = (access: Awaited<ReturnType<typeof page>>['access'], files: Record<string, string>) => {
    access.next = createMemoryFolder('second', new Map(Object.entries(files).map(([name, text]) => [name, { text, lastModified: 1 }])))
    fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
  }

  it.each([
    ['the user goes home', () => fireEvent.click(screen.getByRole('button', { name: 'Start screen' }))],
    ['a folder with no board opens', (access: Parameters<typeof pickFolder>[0]) => pickFolder(access, {})],
    ['a folder with a broken board opens', (access: Parameters<typeof pickFolder>[0]) => pickFolder(access, { [FILES.board]: '{' })],
  ])('names a copy that the save on the way out made once on the start screen, when %s', async (_, leave) => {
    const { folder, access, dispatch } = await page()
    stopLooking(folder)
    put(folder, FILES.layer, bad)
    act(() => dispatch({ type: 'noteAdded', kind: 'note', text: 'on the way out', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }))
    leave(access)
    await waitFor(() => expect(document.querySelector('main[data-empty]')).not.toBeNull())
    expect(mine(folder)).toEqual(['on the way out'])
    expect(await notice()).not.toBeNull()
    act(() => openBoardText(refundRaw, 'refund.board.json'))
    await opened()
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
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Could not write to the folder.'))
    expect(folder.files.get(FILES.layer)?.text).toBe(bad)
    await heal()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    expect(folder.files.get(await copyOf(bad))?.text).toBe(bad)
  })

  /** A page whose next save keeps a copy and then waits in the write of the layer until `release`. */
  async function hanging() {
    const { folder, dispatch, working, broken, tryAgain } = await failing()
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
    return { folder, dispatch, release: gate.resolve }
  }

  it('is named by the notice while the save that follows the copy still waits', async () => {
    const { folder, release } = await hanging()
    await waitFor(async () => expect(await notice()).not.toBeNull())
    release()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
  })

  it('is not named over a board that opened while the save waited, and the notice of that board stays', async () => {
    const { folder, dispatch, release } = await hanging()
    act(() => {
      openBoardText(otherBoard, 'other.board.json')
    })
    await leaveAnyway()
    await panel().findByRole('heading', { name: 'Another board' })
    act(() => dispatch({ type: 'noticeShown', message: 'Said of this board.', also: true }))
    const ofTheBoard = () => screen.queryByText('Said of this board.')
    expect(ofTheBoard()).not.toBeNull()
    expect(await notice()).toBeNull()
    release()
    await waitFor(() => expect(mine(folder)).toEqual(['Kept in the page']))
    // The new board is saved after the write that waited, so everything that write says was said by now.
    await saved()
    expect(await notice()).toBeNull()
    expect(ofTheBoard()).not.toBeNull()
  })

  it.each([
    ['folder', 'Not saved. Could not write to the folder.'],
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
    expect(await screen.findByText('Could not read layer.json, so it is not replaced. Your changes stay on this page.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Not saved. Could not write to the folder.'))
    expect(folder.files.get(FILES.layer)?.text).toBe(there)
    read.mockRestore()
    await tryAgain()
    await waitFor(() => expect(mine(folder)?.toSorted()).toEqual(['Kept in the page', 'theirs']))
    // The notice is not true any more.
    await waitFor(() => expect(screen.queryByText(/Could not read layer.json/)).toBeNull())
  })

  it('shows every notice of an open', async () => {
    const parked = serializeLayer({ ...NOTHING, notes: [noteOf('parked', 'note-aaaaaa')] })
    const live = JSON.stringify({ ...NOTHING, notes: [noteOf('live', 'note-aaaaaa')], somethingNew: 1 })
    await page(repo({ [FILES.board]: refundRaw, [FILES.layer]: live, [parkedFile(NOTHING.boardId)]: parked }))
    expect(screen.getByText(/Some saved work is from a newer Anatomy/)).toBeInTheDocument()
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
      const { folder } = await page()
      await addNote('On the first board')
      await waitFor(() => expect(mine(folder)).toEqual(['On the first board']))
      await folder.write(FILES.board, later(otherBoard, 2))
      await look()
      await panel().findByRole('heading', { name: 'Another board' })
      expect(screen.getByText('Your notes on the earlier board are kept, and return with it.')).toBeInTheDocument()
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
      })
    })

    it('says that the notes are not saved when layer.json holds the layer of another board, and parks them before another folder opens', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { folder, access } = await page()
      await addNote('On the first board')
      await waitFor(() => expect(mine(folder)).toEqual(['On the first board']))
      await saved()
      put(folder, FILES.layer, serializeLayer({ ...emptyLayer('other-board'), notes: [noteOf('On the second board', 'note-bbbbbb')] }))
      await look()
      await waitFor(() => expect(document.querySelector('[data-save-state="unsaved"]')).not.toBeNull())
      vi.useRealTimers()
      access.next = createMemoryFolder('second', new Map([[FILES.board, { text: otherBoard, lastModified: 1 }]]))
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await panel().findByRole('heading', { name: 'Another board' })
      const parked = JSON.parse(folder.files.get(parkedFile(NOTHING.boardId))?.text ?? '{"notes":[]}') as Layer
      expect(parked.notes.map((n) => n.text)).toEqual(['On the first board'])
    })

    it('does not open the board again when its own board is back before the notes could be saved', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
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
    })

    it('stays with the notes that are not saved, and opens the other board once they are', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { folder, heal } = await failing()
      await folder.write(FILES.board, later(otherBoard, 2))
      await look()
      expect(onPage('Kept in the page')).not.toBeNull()
      await heal()
      await panel().findByRole('heading', { name: 'Another board' })
      const parked = folder.files.get(parkedFile(NOTHING.boardId))?.text ?? '{}'
      expect((JSON.parse(parked) as Layer).notes.map((n) => n.text)).toEqual(['Kept in the page'])
    })

    it('names the copy that the save made over the board that was waiting for it', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      const { folder, heal } = await failing()
      stopLooking(folder)
      put(folder, FILES.layer, bad)
      await folder.write(FILES.board, later(otherBoard, 2))
      await look()
      await heal()
      await panel().findByRole('heading', { name: 'Another board' })
      expect(await notice()).not.toBeNull()
    })

    it('asks nothing when a note that comes while the waiting board opens cannot be saved', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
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
      access.next = second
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
      access.next = second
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
      access.next = second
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
      access.next = second
      fireEvent.click(screen.getByRole('button', { name: 'Pick again' }))
      await waitFor(() => expect(read).toHaveBeenCalled())
      await addNote('late')
      gate.resolve()
      await screen.findByText(/has no board yet/)
      expect(mine(folder)).toEqual(['late'])
    })

    it('is saved when the agent wrote another board into the folder', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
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
      await screen.findByRole('heading', { name: 'See your project as a map.' })
      act(() => openBoardText(otherBoard, 'board.json'))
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
})
