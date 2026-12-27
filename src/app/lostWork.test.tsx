import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLayer, type Layer, type Mark } from '../layer/model'
import { serializeLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import { FILES, versionOfText, type FileVersion } from '../workspace/folder'
import { addNote, addThere, installDialogStubs, noteOf, page, panel, put, repo, resetBrowserStorage, saved } from '../test/workspaceKit'

vi.mock(import('../workspace/folder'), async (original) => (await import('../test/folderBridge')).withBridge(await original()))

beforeAll(installDialogStubs)
beforeEach(resetBrowserStorage)

type Repo = ReturnType<typeof repo>

const drawing = (id: string, x: number): Mark => ({
  id,
  kind: 'stroke',
  points: [
    { x, y: 10 },
    { x: x + 40, y: 30 },
  ],
  createdAt: '2026-01-01T00:00:00.000Z',
})

const layerIn = (folder: Repo): Layer => {
  const read = readLayer(JSON.parse(folder.files.get(FILES.layer)!.text))
  if (!read.ok) throw new Error('The layer file does not read.')
  return read.layer
}
const marksIn = (folder: Repo) => layerIn(folder).marks.map((m) => m.id)
/** Another program writes the file while the app is closed. */
const edit = (folder: Repo, change: (layer: Layer) => Layer) => put(folder, FILES.layer, serializeLayer(change(layerIn(folder))))
const without = (id: string) => (layer: Layer) => ({ ...layer, marks: layer.marks.filter((m) => m.id !== id) })

const TWO = [drawing('mark-first1', 10), drawing('mark-second', 100)]
const offer = () => screen.queryByRole('status', { name: 'Notice' })
const offered = () => screen.findByRole('status', { name: 'Notice' })
const take = () => fireEvent.click(within(offer()!).getByRole('button', { name: /^Bring/ }))
const dismiss = () => fireEvent.click(within(offer()!).getByRole('button', { name: 'Dismiss' }))
/** The open has ended, so what it has to say is said. */
const settled = async () => {
  await saved()
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
}

/** A folder whose layer holds two drawings and a note, as this browser saw it last. The page is closed again. */
async function closed(change: (layer: Layer) => Layer = (l) => l) {
  const folder = repo()
  const layer = change({ ...emptyLayer('refund-approval'), marks: [...TWO], notes: [noteOf('Ask about this', 'note-asking')] })
  put(folder, FILES.layer, serializeLayer(layer))
  await page(folder)
  await settled()
  cleanup()
  return folder
}

async function reopen(folder: Repo) {
  const opened = await page(folder)
  await settled()
  return opened
}

describe('work that is missing from layer.json when a board opens', () => {
  it('says so, puts nothing back unasked, and brings it back when asked', async () => {
    const folder = await closed()
    edit(folder, without('mark-first1'))
    const text = folder.files.get(FILES.layer)!.text

    const { store } = await reopen(folder)
    expect(await offered()).toHaveTextContent('1 drawing is missing since you last had this board open.')
    expect(store.getState().layer?.marks.map((m) => m.id)).toEqual(['mark-second'])
    expect(folder.files.get(FILES.layer)!.text).toBe(text)

    take()
    await waitFor(() => expect(marksIn(folder).toSorted()).toEqual(['mark-first1', 'mark-second']))
    expect(offer()).toBeNull()
    cleanup()
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('keeps what the file holds when it brings the rest back', async () => {
    const folder = await closed()
    edit(folder, (l) => ({ ...without('mark-first1')(l), notes: [{ ...l.notes[0]!, text: 'Other words' }] }))
    await reopen(folder)
    await offered()
    await addNote('Added before the answer')
    take()
    await waitFor(() => expect(marksIn(folder)).toHaveLength(2))
    expect(layerIn(folder).notes.map((n) => n.text)).toEqual(['Other words', 'Added before the answer'])
  })

  it('counts each kind, and brings back where the cards were', async () => {
    const folder = await closed((l) => ({ ...l, positions: { 'refund-request': { x: 40, y: 80 }, 'no-such-card': { x: 1, y: 1 } } }))
    put(folder, FILES.layer, serializeLayer(emptyLayer('refund-approval')))
    await reopen(folder)
    expect(await offered()).toHaveTextContent('2 drawings, 1 note, and 1 card place are missing since you last had this board open.')
    take()
    await waitFor(() => expect(layerIn(folder).positions['refund-request']).toEqual({ x: 40, y: 80 }))
    expect(marksIn(folder)).toHaveLength(2)
    expect(layerIn(folder).notes).toHaveLength(1)
  })

  it('leaves a board with no work to the safety copy, and says nothing else, also after Dismiss', async () => {
    const folder = await closed()
    const text = folder.files.get(FILES.layer)!.text
    folder.files.delete(FILES.layer)
    const copy = { id: 'a'.repeat(32), folder: '/shop', here: true, savedAt: new Date(), items: 3 }
    Object.assign(folder, { copies: { list: async () => [copy], read: async () => text } })
    await reopen(folder)
    expect(await offered()).toHaveTextContent('Found notes for this board from')
    expect(within(offer()!).getAllByRole('listitem')).toHaveLength(1)
    dismiss()
    cleanup()
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('offers it again until the user answers, also after the page saved without it', async () => {
    const folder = await closed()
    edit(folder, without('mark-first1'))
    await reopen(folder)
    await offered()
    await addNote('Saved while the offer waits')
    await waitFor(() => expect(layerIn(folder).notes).toHaveLength(2))
    await settled()
    cleanup()
    await reopen(folder)
    expect(await offered()).toHaveTextContent('1 drawing is missing')
  })

  it('does not ask again after Dismiss', async () => {
    const folder = await closed()
    edit(folder, without('mark-first1'))
    await reopen(folder)
    await offered()
    dismiss()
    await settled()
    cleanup()
    sessionStorage.clear()
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('says nothing of what the user deleted here', async () => {
    const folder = await closed()
    const { dispatch } = await reopen(folder)
    act(() => dispatch({ type: 'markDeleted', id: 'mark-first1' }))
    await waitFor(() => expect(marksIn(folder)).toEqual(['mark-second']))
    await settled()
    cleanup()
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('says nothing when the file holds the last save that the server kept, as after a save of another browser', async () => {
    const folder = await closed()
    edit(folder, (l) => ({ ...l, marks: [], notes: [] }))
    const last = await versionOfText(folder.files.get(FILES.layer)!.text)
    Object.assign(folder, { copies: { list: async () => [], read: async () => undefined, last: async (): Promise<FileVersion> => last } })
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('says nothing when the file holds new work, which another computer wrote', async () => {
    const folder = await closed()
    edit(folder, (l) => ({ ...without('mark-first1')(l), marks: [drawing('mark-faraway', 200)] }))
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('still says it when an old file comes back with a note that the user deleted', async () => {
    const folder = await closed()
    const old = folder.files.get(FILES.layer)!.text
    const { dispatch } = await reopen(folder)
    act(() => dispatch({ type: 'noteDeleted', id: 'note-asking' }))
    await waitFor(() => expect(layerIn(folder).notes).toHaveLength(0))
    await addNote('Written since')
    await waitFor(() => expect(layerIn(folder).notes).toHaveLength(1))
    await settled()
    cleanup()
    put(folder, FILES.layer, old)
    await reopen(folder)
    expect(await offered()).toHaveTextContent('1 note is missing')
    expect(panel().queryByText('Written since')).toBeNull()
  })

  it('remembers what another window added while the board was open', async () => {
    const folder = await closed()
    const { store } = await reopen(folder)
    addThere(folder, (l) => ({ ...l, marks: [...l.marks, drawing('mark-third1', 200)] }))
    fireEvent.focus(window)
    await waitFor(() => expect(store.getState().layer?.marks).toHaveLength(3), { timeout: 5000 })
    cleanup()
    edit(folder, without('mark-third1'))
    await reopen(folder)
    expect(await offered()).toHaveTextContent('1 drawing is missing')
  })

  it('does not say again what it said while the board was open', async () => {
    const folder = await closed()
    await reopen(folder)
    edit(folder, without('mark-first1'))
    fireEvent.focus(window)
    await waitFor(() => expect(screen.getByRole('status', { name: 'Notice' })).toHaveTextContent('Your earlier notes are kept'), { timeout: 5000 })
    await settled()
    cleanup()
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('opens the board and says nothing where the browser blocks storage', async () => {
    const folder = await closed()
    edit(folder, without('mark-first1'))
    vi.stubGlobal('indexedDB', undefined)
    try {
      await page(folder)
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(screen.queryByText(/missing since/)).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
