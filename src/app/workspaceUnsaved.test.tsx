import 'fake-indexeddb/auto'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { toast as sonner } from 'sonner'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { otherBoard } from '../test/otherBoard'
import type { makeExport } from '../layer/files'
import { emptyLayer, type Layer } from '../layer/model'
import { storedLayer } from '../layer/stored'
import { FILES } from '../workspace/folder'
import {
  addNote,
  answer,
  click,
  failing,
  gated,
  installDialogStubs,
  leaveAnyway,
  mine,
  notSaved,
  noteOf,
  onPage,
  opened,
  other,
  page,
  question,
  refund,
  resetBrowserStorage,
  saved,
  unsaved,
  ways,
} from '../test/workspaceKit'

vi.mock(import('../workspace/folder'), async (original) => (await import('../test/folderBridge')).withBridge(await original()))

beforeAll(installDialogStubs)
beforeEach(resetBrowserStorage)
afterEach(() => void sonner.dismiss())

describe('a layer file that somebody else writes', () => {
  describe('opening something else while the work is not saved', () => {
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
      answer('Leave')
      await arrived()
      await waitFor(() => expect(screen.queryByText('Kept in the page')).toBeNull())
      there.broken.clear()
      await waitFor(() => expect(screen.queryByText(/^Not saved/)).toBeNull())
    })

    it('saves the notes of a board saved in this browser, when the save of the board that the user left fails', async () => {
      const board = JSON.parse(otherBoard) as Parameters<typeof makeExport>[0]
      const { openStore } = await import('../workspace/db')
      const store = await openStore()
      await store.saveBoard(board)
      await store.saveLayer(storedLayer({ ...emptyLayer(board.id), notes: [noteOf('In this browser', 'note-bbbbbb')] }))
      store.close()
      const { folder, dispatch } = await page()
      const gate = gated()
      const write = vi.spyOn(folder, 'write').mockImplementation(async () => {
        await gate.promise
        throw new Error('disk full')
      })
      await addNote('late')
      await waitFor(() => expect(write).toHaveBeenCalledWith(FILES.layer, expect.anything(), expect.anything()))
      click('Open saved')
      await leaveAnyway()
      await other()
      const text = 'In this browser'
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
    })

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
      answer('Download')
      expect(url).toHaveBeenCalledTimes(1)
      expect(question()).not.toBeNull()
      expect(onPage('Kept in the page')).not.toBeNull()
      expect(there.store.getState().layer?.notes).toHaveLength(1)
    })
  })
})

describe('the message of Cmd+S after a save that failed', () => {
  const message = (words: RegExp) =>
    [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].find((el) => words.test(el.textContent ?? '')) ?? null
  const pressSave = () => fireEvent.keyDown(document.body, { key: 's', ctrlKey: true })
  const notSavedMessage = async () => {
    const there = await failing()
    await screen.findByRole('button', { name: 'Try again' })
    pressSave()
    await waitFor(() => expect(message(/Not saved/)).not.toBeNull())
    return there
  }

  it('stands while a new write waits, and goes once the save works', async () => {
    const { folder, broken, working } = await notSavedMessage()
    const gate = gated()
    broken.clear()
    folder.write = async (name, text, options) => {
      await gate.promise
      return working(name, text, options)
    }
    await addNote('a second one')
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull())
    pressSave()
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)))
    expect(message(/Not saved/)).not.toBeNull()
    expect(message(/saves every change/)).toBeNull()
    gate.resolve()
    await waitFor(() => expect(message(/Not saved/)).toBeNull())
  })

  it('gives way to Saved when a second press saves', async () => {
    const { broken } = await notSavedMessage()
    broken.clear()
    pressSave()
    await waitFor(() => expect(message(/^Saved$/)).not.toBeNull())
    expect(message(/Not saved/)).toBeNull()
  })
})
