import 'fake-indexeddb/auto'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { emptyLayer, type Layer } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { folderKey } from '../workspace/saveLog'
import { draftScope, readDrafts } from '../workspace/drafts'
import { FILES, parkedFile } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess } from '../test/memoryFolder'
import { openBoardText } from '../test/openText'
import { otherBoard } from '../test/otherBoard'
import {
  NOTHING,
  addNote,
  answer,
  appWithPicker,
  click,
  failing,
  gated,
  installDialogStubs,
  leaveAnyway,
  mine,
  noteOf,
  onPage,
  opened,
  other,
  page,
  panel,
  question,
  refund,
  repo,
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
      access.next = second
      click('Pick again')
      await other()
      await saved()
      access.next = folder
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
      access.next = second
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
      access.next = second
      click('Pick again')
      await other()
      await saved()
      access.next = folder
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
      access.next = second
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
      there.access.next = there.second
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
      there.access.next = there.second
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
      act(() => openBoardText(otherBoard, 'other.board.json'))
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
      act(() => openBoardText(otherBoard, 'other.board.json'))
      act(() => openBoardText(refundRaw, 'board.json'))
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      await opened()
    })

    it('does not go on with an answer that another open has overtaken', async () => {
      const there = await unsaved()
      click('Start screen')
      await waitFor(() => expect(question()).not.toBeNull())
      there.access.next = there.second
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
      access.next = second
      click('Pick again')
      await act(() => new Promise((resolve) => setTimeout(resolve)))
      gate.resolve()
      await waitFor(() => expect(second.read).toHaveBeenCalled())
      await saved()
      await opened()
      expect(onPage('slow')).not.toBeNull()
    })

    it('writes the save that failed after its board left no more, when the next one is left too', async () => {
      // The slow-save limit (1000 ms) passes when the test moves the clock, so a busy machine cannot make the question come late.
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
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
        await act(() => vi.advanceTimersByTimeAsync(1100))
        await leaveAnyway()
        // The failure is there once the page knows the version of the text that it could not write.
        const digest = vi.spyOn(crypto.subtle, 'digest')
        gate.resolve()
        await waitFor(() => expect(digest.mock.settledResults).toContainEqual(expect.objectContaining({ type: 'fulfilled' })))
        await act(() => vi.advanceTimersByTimeAsync(0))
        click('Start screen')
        broken = false
        click('Open example')
        await other()
        await addNote('on the example')
        await saved()
        expect(write).toHaveBeenCalledTimes(1)
        expect(mine(folder)).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    })

    it('still opens what waits for the save when the user stays', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        const there = await unsaved()
        await there.folder.write(FILES.board, otherBoard.replace('"revision":1', '"revision":2'))
        await act(() => vi.advanceTimersByTimeAsync(6100))
        there.access.next = there.second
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
      act(() => openBoardText(refundRaw, 'again.board.json'))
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
      act(() => openBoardText(refundRaw, 'again.board.json'))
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
      act(() => openBoardText(refundRaw, 'again.board.json'))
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
      act(() => openBoardText(refundRaw, 'again.board.json'))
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
      act(() => openBoardText(refundRaw, 'again.board.json'))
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
      act(() => openBoardText(otherBoard, 'other.board.json'))
      await other()
      await waitFor(() => expect(onPage('In this browser')).not.toBeNull())
    })

    it('does not open the file over its folder when this browser holds notes for the board that it cannot read', async () => {
      const { folder } = await page()
      await addNote('In the folder')
      await waitFor(() => expect(mine(folder)).toEqual(['In the folder']))
      const newer = { ...NOTHING, format: 'anatomy-layer-99', notes: [noteOf('From a newer Anatomy', 'note-bbbbbb')] }
      await savedElsewhere(newer)
      act(() => openBoardText(refundRaw, 'again.board.json'))
      await screen.findByText(
        `The notes this browser keeps for "${refund.title}" could not be read, so it was not opened. Download it under Recent to keep them.`,
      )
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
      act(() => openBoardText(refundRaw, 'again.board.json'))
      await screen.findByText(/^The notes this browser keeps for ".*" could not be read, so it was not opened\./)
      get.mockRestore()
      await saved()
      expect(onPage('In the folder')).not.toBeNull()
      expect(((await keptHere()) as Layer).notes.map((n) => n.text)).toEqual(['In this browser'])
    })

    it.each(ways.filter(([name]) => name !== 'the same folder'))(
      'keeps the words typed in a note as a draft of its folder before %s opens',
      async (_, go, arrived) => {
        const { openStore } = await import('../workspace/db')
        const store = await openStore()
        await store.saveBoard(JSON.parse(otherBoard) as Parameters<typeof store.saveBoard>[0])
        store.close()
        window.localStorage.clear()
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
        expect(mine(there.folder)).toEqual(['first words'])
        expect(readDrafts(draftScope(folderKey(there.folder), refundBoard().id)).map((d) => d.text)).toEqual(['typed words'])
      },
    )

    it('does not ask when there is no work of the user', async () => {
      const folder = repo()
      const working = folder.write.bind(folder)
      folder.write = async (name, text, options) => {
        if (name === FILES.layer) throw new Error('disk full')
        return working(name, text, options)
      }
      appWithPicker(memoryFolderAccess(folder))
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
      act(() => openBoardText(refundRaw, 'board.json'))
      await opened()
      click('Open example')
      await other()
      await addNote('Only here')
      act(() => openBoardText(refundRaw, 'board.json'))
      await waitFor(() => expect(question()).not.toBeNull())
      answer('Stay')
      expect(onPage('Only here')).not.toBeNull()
      // The file of the board that is open asks nothing, because its notes stay.
      act(() => openBoardText(otherBoard, 'board.json'))
      await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
      expect(question()).toBeNull()
      expect(onPage('Only here')).not.toBeNull()
    })
  })
})
