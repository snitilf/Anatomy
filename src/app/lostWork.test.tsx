import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseBoard } from '../board/validate'
import { emptyLayer, LAYER_LIMITS, type Layer, type Mark } from '../layer/model'
import { serializeLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import { placeCards } from '../layout/cards'
import { openStore } from '../workspace/db'
import { FILES, versionOfText, type FileVersion } from '../workspace/folder'
import { addNote, addThere, installDialogStubs, noteOf, page, panel, put, refund, repo, resetBrowserStorage, saved } from '../test/workspaceKit'
import { remember } from './lostWork'

vi.mock(import('../workspace/folder'), async (original) => (await import('../test/folderBridge')).withBridge(await original()))

beforeAll(installDialogStubs)
beforeEach(() => {
  resetBrowserStorage()
  sessionStorage.clear()
})

type Repo = ReturnType<typeof repo>

const parsed = parseBoard(JSON.stringify(refund))
if (!parsed.ok) throw new Error('The fixture board is not valid.')
const refundBoard = parsed.board

const drawing = (id: string, x: number): Extract<Mark, { kind: 'stroke' }> => ({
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

  /** The server keeps one safety copy, which holds `layer`. */
  const withCopy = (folder: Repo, layer: Layer) => {
    const copy = { id: 'a'.repeat(32), folder: '/shop', here: true, savedAt: new Date(), items: 1 }
    Object.assign(folder, { copies: { list: async () => [copy], read: async () => serializeLayer(layer) } })
  }
  const lines = () =>
    within(offer()!)
      .getAllByRole('listitem')
      .map((item) => item.textContent)

  it('leaves to the safety copy what that holds, and says nothing else, also after Dismiss', async () => {
    const folder = await closed()
    withCopy(folder, layerIn(folder))
    folder.files.delete(FILES.layer)
    await reopen(folder)
    expect(await offered()).toHaveTextContent('Found notes for this board from')
    expect(lines()).toHaveLength(1)
    dismiss()
    cleanup()
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('also says what the safety copy does not hold', async () => {
    const folder = await closed()
    withCopy(folder, { ...layerIn(folder), marks: [] })
    folder.files.delete(FILES.layer)
    await reopen(folder)
    await waitFor(() => expect(lines()).toHaveLength(2))
    expect(lines()[1]).toContain('2 drawings are missing')
    dismiss()
    cleanup()
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  it('still says it after the user dismissed a safety copy of other work', async () => {
    const folder = repo()
    put(folder, FILES.layer, serializeLayer(emptyLayer('refund-approval')))
    withCopy(folder, { ...emptyLayer('refund-approval'), notes: [noteOf('From before', 'note-before')] })
    const { dispatch } = await page(folder)
    await offered()
    dismiss()
    act(() => dispatch({ type: 'markAdded', mark: TWO[0]! }))
    await waitFor(() => expect(marksIn(folder)).toEqual(['mark-first1']))
    await settled()
    cleanup()
    edit(folder, without('mark-first1'))
    await reopen(folder)
    expect(await offered()).toHaveTextContent('1 drawing is missing')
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

  it('keeps quiet in this tab after Dismiss, and keeps the work for the next one', async () => {
    const folder = await closed()
    edit(folder, without('mark-first1'))
    await reopen(folder)
    await offered()
    dismiss()
    await settled()
    cleanup()
    await reopen(folder)
    expect(offer()).toBeNull()
    cleanup()
    sessionStorage.clear()
    await reopen(folder)
    await offered()
    take()
    await waitFor(() => expect(marksIn(folder)).toHaveLength(2))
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

  it('opens the board while the server has not answered, and says it when it has', async () => {
    const folder = await closed()
    edit(folder, without('mark-first1'))
    let answer = (_version: string | undefined) => {}
    const last = () => new Promise<string | undefined>((resolve) => (answer = resolve))
    Object.assign(folder, { copies: { list: async () => [], read: async () => undefined, last } })
    await reopen(folder)
    expect(offer()).toBeNull()
    await act(async () => answer(undefined))
    expect(await offered()).toHaveTextContent('1 drawing is missing')
  })

  it('writes no copy when the work is back by the time of the click', async () => {
    const folder = await closed((l) => ({ ...l, positions: { 'refund-request': { x: 40, y: 80 } } }))
    edit(folder, (l) => ({ ...l, positions: {} }))
    const { store } = await reopen(folder)
    await offered()
    // Another tab brought it back, and the card was moved there since.
    addThere(folder, (l) => ({ ...l, positions: { 'refund-request': { x: 160, y: 240 } } }))
    fireEvent.focus(window)
    await waitFor(() => expect(store.getState().layer?.positions['refund-request']).toEqual({ x: 160, y: 240 }), { timeout: 5000 })
    take()
    await settled()
    expect(offer()).toBeNull()
    expect(layerIn(folder).positions['refund-request']).toEqual({ x: 160, y: 240 })
    expect([...folder.files.keys()].filter((name) => name.startsWith('kept/copy.'))).toEqual([])
  })

  it('says nothing when another tab saves between the read of the file and the look at the record', async () => {
    const folder = await closed()
    const read = folder.read.bind(folder)
    let once = true
    vi.spyOn(folder, 'read').mockImplementation(async (name) => {
      const found = await read(name)
      if (name !== FILES.layer || !once) return found
      once = false
      const more = { ...layerIn(folder), marks: [...TWO, drawing('mark-third1', 200)] }
      put(folder, FILES.layer, serializeLayer(more))
      const store = await openStore()
      await remember(store, folder, refundBoard, more)
      store.close()
      return found
    })
    await reopen(folder)
    expect(offer()).toBeNull()
  })

  describe('a drawing comes back where its cards were', () => {
    const auto = placeCards(refundBoard, { positions: {}, sizes: {} })
    const card = auto['refund-request']!
    /** Where the card stood when the drawing was made over it, away from where the layout puts it. */
    const was = { ...card, x: card.x - 640, y: card.y - 320 }
    const over: Mark = {
      ...drawing('mark-onacard', was.x + 8),
      points: [
        { x: was.x + 8, y: was.y + 8 },
        { x: was.x + 48, y: was.y + 24 },
      ],
    }
    const onCard = (l: Layer): Layer => ({ ...l, marks: [over], placed: { ...auto, 'refund-request': was } })
    const back = (folder: Repo) => layerIn(folder).marks.find((m) => m.id === 'mark-onacard')

    it('puts the cards there when nothing places them', async () => {
      const folder = await closed(onCard)
      put(folder, FILES.layer, serializeLayer(emptyLayer('refund-approval')))
      await reopen(folder)
      await offered()
      take()
      await waitFor(() => expect(back(folder)).toEqual(over))
      expect(layerIn(folder).placed?.['refund-request']).toEqual(was)
    })

    it('moves with the card that the file places elsewhere, and leaves the card', async () => {
      const folder = await closed(onCard)
      edit(folder, (l) => ({ ...l, marks: [], placed: auto }))
      await reopen(folder)
      await offered()
      take()
      await waitFor(() =>
        expect(back(folder)).toMatchObject({
          points: [
            { x: card.x + 8, y: card.y + 8 },
            { x: card.x + 48, y: card.y + 24 },
          ],
        }),
      )
      expect(layerIn(folder).placed?.['refund-request']).toEqual(card)
    })

    it('moves with a card that the user moved since', async () => {
      const folder = await closed(onCard)
      put(folder, FILES.layer, serializeLayer(emptyLayer('refund-approval')))
      const { dispatch } = await reopen(folder)
      await offered()
      act(() => dispatch({ type: 'cardsMoved', positions: { 'refund-request': { x: card.x + 800, y: card.y } } }))
      take()
      await waitFor(() =>
        expect(back(folder)).toMatchObject({
          points: [
            { x: card.x + 808, y: card.y + 8 },
            { x: card.x + 848, y: card.y + 24 },
          ],
        }),
      )
      expect(layerIn(folder).positions['refund-request']).toEqual({ x: card.x + 800, y: card.y })
    })
  })

  it('keeps a copy, not a layer over its limit, when the work does not fit any more', async () => {
    const many = Array.from({ length: LAYER_LIMITS.marks }, (_, i) => drawing(`mark-many${1000 + i}`, i))
    const folder = await closed((l) => ({ ...l, marks: many }))
    edit(folder, without('mark-many1000'))
    const { dispatch } = await reopen(folder)
    await offered()
    act(() => dispatch({ type: 'markAdded', mark: drawing('mark-onemore1', 5) }))
    await waitFor(() => expect(marksIn(folder)).toContain('mark-onemore1'))
    take()
    await waitFor(() => expect(offer()).toHaveTextContent('Could not bring back all notes'))
    expect(marksIn(folder)).toHaveLength(LAYER_LIMITS.marks)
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
