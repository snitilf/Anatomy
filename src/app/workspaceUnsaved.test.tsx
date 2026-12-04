import 'fake-indexeddb/auto'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { otherBoard } from '../test/otherBoard'
import { openBoardFile } from '../test/openFile'
import { makeExport, serializeExport } from '../layer/files'
import { emptyLayer, type Layer } from '../layer/model'
import { FILES } from '../workspace/folder'
import {
  addNote,
  answer,
  click,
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
  })
})
