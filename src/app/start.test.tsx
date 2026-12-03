import 'fake-indexeddb/auto'
import { act, render, screen, waitFor } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import shopRaw from '../../e2e/fixtures/url-shortener.board.json?raw'
import type { Board } from '../board/schema'
import { folderAccess, takeTicket } from '../workspace/access'
import { makeExport, serializeExport } from '../layer/files'
import { emptyLayer } from '../layer/model'
import type { BridgeAccess } from '../workspace/bridge'
import type * as db from '../workspace/db'
import { openStore, type BoardStore } from '../workspace/db'
import { FILES, withStore, type Folder, type FolderAccess } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess } from '../workspace/memoryFolder'
import { AppStoreProvider } from './AppStoreProvider'
import { useAppDispatch, useAppStore } from './store'
import { WorkspaceProvider } from './workspace'
import { useWorkspace } from './workspaceContext'
import type { WorkspaceApi } from './workspaceContext'
import type { Action } from './state'

// What the page opens by itself at start, and what it must not open once the user was faster. `startSource` finds it
// (startup.test.ts), and the workspace opens it.

const refund = JSON.parse(refundRaw) as Board
const shop = JSON.parse(shopRaw) as Board
const folderOf = (raw: string) => createMemoryFolder('project', new Map([[FILES.board, { text: raw, lastModified: 1 }]]))

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  sessionStorage.clear()
})
afterEach(() => vi.restoreAllMocks())

/** A promise that the test settles. */
function held<T>() {
  let give = (_value: T) => {}
  const promise = new Promise<T>((resolve) => {
    give = resolve
  })
  return { promise, give }
}

/** The store that the next start opens. It reads what was open last, and gives it when the test lets it go. */
function holdLastOpened() {
  let go = () => {}
  const held = new Promise<void>((resolve) => {
    go = resolve
  })
  const asked = vi.fn()
  hold.current = (store) => ({
    ...store,
    async getLastOpened() {
      const last = await store.getLastOpened()
      asked()
      await held
      return last
    },
  })
  return { go, asked }
}
const hold = vi.hoisted(() => ({ current: undefined as ((store: BoardStore) => BoardStore) | undefined }))
vi.mock('../workspace/db', async (load) => {
  const real = await load<typeof db>()
  return {
    ...real,
    async openStore() {
      const store = await real.openStore()
      const wrap = hold.current
      hold.current = undefined
      return wrap ? wrap(store) : store
    },
  }
})

const api: { current: WorkspaceApi | undefined } = { current: undefined }
const send: { current: ((action: Action) => void) | undefined } = { current: undefined }
function Page() {
  const workspace = useWorkspace()
  const dispatch = useAppDispatch()
  useEffect(() => {
    api.current = workspace
    send.current = dispatch
  })
  const title = useAppStore((s) => s.board?.title)
  const warnings = useAppStore((s) => s.warnings)
  return (
    <>
      <h1>{title ?? 'No board'}</h1>
      <p data-testid="notes">{useAppStore((s) => s.layer?.notes.map((note) => note.text).join(', '))}</p>
      <p data-testid="state">{workspace.starting ? 'starting' : 'started'}</p>
      <ul>
        {warnings.map((warning) => (
          <li key={warning.message}>{warning.message}</li>
        ))}
      </ul>
    </>
  )
}
const start = (access?: FolderAccess) =>
  render(
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={access}>
        <Page />
      </WorkspaceProvider>
    </AppStoreProvider>,
  )
const shows = (title: string) => screen.findByRole('heading', { name: title })
const started = () => waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('started'))
const save = (board: Board) =>
  withStore(async (store) => {
    await store.saveBoard(board)
    await store.setLastOpened({ mode: 'file', boardId: board.id })
  })
/** Every step of the start that still runs is done when the store can be opened and closed once more. */
const settle = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i++) (await openStore()).close()
  })
}

describe('the board the page opens at start', () => {
  it('is the one that was open last', async () => {
    await save(refund)
    start()
    await shows(refund.title)
  })

  it('is not opened over a board the user opened while the page started', async () => {
    await save(refund)
    const { go, asked } = holdLastOpened()
    start()
    await waitFor(() => expect(asked).toHaveBeenCalled())
    act(() => api.current!.openText('shop.json', shopRaw))
    await shows(shop.title)
    go()
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent(shop.title)
  })

  it('is not opened over a folder with no board that the user opened while the page started', async () => {
    await save(refund)
    const { go, asked } = holdLastOpened()
    start(memoryFolderAccess(createMemoryFolder('empty')))
    await waitFor(() => expect(asked).toHaveBeenCalled())
    act(() => api.current!.openFolder())
    await waitFor(() => expect(api.current!.folder).toEqual({ name: 'empty', state: 'missing' }))
    go()
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent('No board')
    expect(api.current!.folder).toEqual({ name: 'empty', state: 'missing' })
  })

  it('is not asked for, and no folder either, once the page is gone', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'folder' }))
    const access = memoryFolderAccess(undefined, folderOf(refundRaw))
    const recall = vi.spyOn(access, 'recall')
    const { go, asked } = holdLastOpened()
    const { unmount } = start(access)
    await waitFor(() => expect(asked).toHaveBeenCalled())
    unmount()
    go()
    await settle()
    expect(recall).not.toHaveBeenCalled()
  })

  it('is not opened when the page goes while its folder is found', async () => {
    const folder = folderOf(refundRaw)
    const read = vi.spyOn(folder, 'read')
    let give = (_found: { folder: Folder }) => {}
    const launched = vi.fn(
      () =>
        new Promise<{ folder: Folder }>((resolve) => {
          give = resolve
        }),
    )
    const { unmount } = start({ ...memoryFolderAccess(undefined), launched })
    await waitFor(() => expect(launched).toHaveBeenCalled())
    unmount()
    give({ folder })
    await settle()
    expect(read).not.toHaveBeenCalled()
  })

  it('is said nothing about when this browser has lost it, though a board the user asks for is', async () => {
    await withStore((store) => store.setLastOpened({ mode: 'file', boardId: 'lost' }))
    start()
    await started()
    await settle()
    expect(screen.queryByRole('listitem')).toBeNull()
    act(() => api.current!.openSaved('lost'))
    expect(await screen.findByRole('listitem')).toHaveTextContent('The board "lost" saved in this browser could not be read')
  })
})

describe('the folder that the command named', () => {
  it('opens before the board that was open last', async () => {
    await save(refund)
    start({ ...memoryFolderAccess(undefined), launched: async () => ({ folder: folderOf(shopRaw) }) })
    await shows(shop.title)
    expect(api.current!.folder).toEqual({ name: 'project', state: 'open' })
  })

  it('that has no board shows so', async () => {
    start({ ...memoryFolderAccess(undefined), launched: async () => ({ folder: createMemoryFolder('empty') }) })
    await waitFor(() => expect(api.current!.folder).toEqual({ name: 'empty', state: 'missing' }))
  })

  it('that was refused is said beside the board that opens instead', async () => {
    await save(refund)
    start({ ...memoryFolderAccess(undefined), launched: async () => ({ notice: 'Run anatomy again.' }) })
    await shows(refund.title)
    expect(await screen.findByRole('listitem')).toHaveTextContent('Run anatomy again.')
  })

  it('opens when this browser does not allow local storage, and so does what is said about a ticket', async () => {
    vi.spyOn(globalThis.indexedDB, 'open').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError')
    })
    const launched = vi.fn(async () => (launched.mock.calls.length === 1 ? { notice: 'Run anatomy again.' } : { folder: folderOf(shopRaw) }))
    start({ ...memoryFolderAccess(undefined), launched })
    await shows(shop.title)
    expect(api.current!.unavailable).toBeDefined()
    expect(api.current!.folder).toEqual({ name: 'project', state: 'open' })
    expect(await screen.findByRole('listitem')).toHaveTextContent('Run anatomy again.')
  })

  it('is not asked for once the page is gone', async () => {
    const { promise, give } = held<void>()
    const asked = vi.fn()
    hold.current = (store) => ({
      ...store,
      async listBoards() {
        asked()
        await promise
        return []
      },
    })
    const launched = vi.fn(async () => undefined)
    const { unmount } = start({ ...memoryFolderAccess(undefined), launched })
    await waitFor(() => expect(asked).toHaveBeenCalled())
    unmount()
    give()
    await settle()
    expect(launched).not.toHaveBeenCalled()
  })

  it('that was refused is said after the reason why the folder that opens instead could not be read', async () => {
    const broken = createMemoryFolder('broken')
    vi.spyOn(broken, 'read').mockRejectedValue(new Error('no'))
    const launched = vi.fn(async () => (launched.mock.calls.length === 1 ? { notice: 'Run anatomy again.' } : { folder: broken }))
    start({ ...memoryFolderAccess(undefined), launched })
    await waitFor(() =>
      expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Anatomy could not read the folder broken.', 'Run anatomy again.']),
    )
  })
})

/** A folder whose board is read when the test lets it go. */
function slowFolder(raw: string) {
  const folder = folderOf(raw)
  const { promise, give } = held<void>()
  const read = folder.read.bind(folder)
  const asked = vi.spyOn(folder, 'read').mockImplementation(async (...args) => {
    await promise
    return read(...args)
  })
  return { folder, asked, go: () => give() }
}

describe('what the user opened while the page still looks for its own', () => {
  const TICKET = '0123456789abcdef0123456789abcdef'
  /** A bridge whose ticket and whose folders the test answers. */
  function bridge(answers: Partial<Pick<BridgeAccess, 'claim' | 'open'>>, picked?: Folder): BridgeAccess {
    return {
      ...memoryFolderAccess(picked),
      claim: async () => '/code/launched',
      open: async () => folderOf(refundRaw),
      ping: async () => {},
      ...answers,
    }
  }
  const arrive = () => {
    window.history.replaceState(null, '', `/#open=${TICKET}`)
    takeTicket()
  }
  const inTab = (path: string) => sessionStorage.setItem('anatomy:tab-folder', JSON.stringify({ bridgePath: path }))
  const tab = () => sessionStorage.getItem('anatomy:tab-folder')

  /** Each one gives the access, `asked` (called once the page waits), and `go` (the answer that comes late). */
  const SOURCES: Record<
    string,
    (
      picked?: Folder,
    ) => { access: FolderAccess; asked: () => unknown; go: () => void } | Promise<{ access: FolderAccess; asked: () => unknown; go: () => void }>
  > = {
    'the board that was open last': async (picked) => {
      await save(refund)
      const { go, asked } = holdLastOpened()
      return { access: memoryFolderAccess(picked), asked: () => expect(asked).toHaveBeenCalled(), go }
    },
    'the folder that was open last': async (picked) => {
      await withStore((store) => store.setLastOpened({ mode: 'folder' }))
      const { promise, give } = held<Folder>()
      const recall = vi.fn(() => promise)
      return { access: { ...memoryFolderAccess(picked), recall }, asked: () => expect(recall).toHaveBeenCalled(), go: () => give(folderOf(refundRaw)) }
    },
    'the folder that was open last, which the browser must ask for': async (picked) => {
      await withStore((store) => store.setLastOpened({ mode: 'folder' }))
      const { promise, give } = held<Folder>()
      const recall = vi.fn(() => promise)
      return {
        access: { ...memoryFolderAccess(picked), recall },
        asked: () => expect(recall).toHaveBeenCalled(),
        go: () => give(createMemoryFolder('old', undefined, { permission: 'prompt' })),
      }
    },
    'a ticket that waits': (picked) => {
      arrive()
      const { promise, give } = held<string>()
      const claim = vi.fn(() => promise)
      return { access: folderAccess(bridge({ claim }, picked), undefined), asked: () => expect(claim).toHaveBeenCalled(), go: () => give('/code/launched') }
    },
    'the folder of a ticket': (picked) => {
      arrive()
      const { promise, give } = held<Folder>()
      const open = vi.fn(() => promise)
      return { access: folderAccess(bridge({ open }, picked), undefined), asked: () => expect(open).toHaveBeenCalled(), go: () => give(folderOf(refundRaw)) }
    },
    'the folder of the tab': (picked) => {
      inTab('/code/old')
      const { promise, give } = held<Folder>()
      const open = vi.fn(() => promise)
      return { access: folderAccess(bridge({ open }, picked), undefined), asked: () => expect(open).toHaveBeenCalled(), go: () => give(folderOf(refundRaw)) }
    },
    'a launched folder that is read': (picked) => {
      const { folder, asked, go } = slowFolder(refundRaw)
      return { access: { ...memoryFolderAccess(picked), launched: async () => ({ folder }) }, asked: () => expect(asked).toHaveBeenCalled(), go }
    },
  }

  it.each(Object.entries(SOURCES))('stays: %s does not replace a board file', async (_name, make) => {
    const { access, asked, go } = await make()
    start(access)
    await waitFor(asked)
    act(() => api.current!.openText('shop.json', shopRaw))
    await shows(shop.title)
    await act(async () => go())
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent(shop.title)
    expect(api.current!.folder).toBeUndefined()
    expect(screen.queryByRole('listitem')).toBeNull()
    // A reload shows what the page shows.
    expect(tab()).toBeNull()
  })

  it.each(Object.entries(SOURCES))('stays: %s does not replace a folder that is still opening', async (_name, make) => {
    const mine = slowFolder(shopRaw)
    const { access, asked, go } = await make(mine.folder)
    start(access)
    await waitFor(asked)
    act(() => api.current!.openFolder())
    await waitFor(() => expect(mine.asked).toHaveBeenCalled())
    await act(async () => go())
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent('No board')
    mine.go()
    await shows(shop.title)
    expect(api.current!.folder).toEqual({ name: 'project', state: 'open' })
  })

  it('stays with its notes that could not be saved, when a ticket opens late', async () => {
    const mine = folderOf(shopRaw)
    const { access, asked, go } = await SOURCES['a ticket that waits']!(mine)
    start(access)
    await waitFor(asked)
    act(() => api.current!.openFolder())
    await shows(shop.title)
    vi.spyOn(mine, 'write').mockRejectedValue(new Error('disk full'))
    act(() => send.current!({ type: 'noteAdded', kind: 'note', text: 'mine', target: { type: 'board' }, id: 'note-aaaaaa', now: new Date() }))
    await waitFor(() => expect(api.current!.save.kind).toBe('error'))
    await act(async () => go())
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent(shop.title)
    expect(screen.getByTestId('notes')).toHaveTextContent('mine')
    expect(api.current!.leaving).toBeUndefined()
  })

  it('stays, and what is said about the link is said beside what the page says already', async () => {
    const { promise, give } = held<{ notice: string }>()
    const answers = [promise, Promise.resolve(undefined)]
    const launched = vi.fn(() => answers.shift()!)
    start({ ...memoryFolderAccess(undefined), launched })
    await waitFor(() => expect(launched).toHaveBeenCalled())
    act(() => api.current!.openText('shop.json', shopRaw))
    await shows(shop.title)
    act(() => send.current!({ type: 'noticeShown', message: 'Read this first.' }))
    await act(async () => give({ notice: 'Run anatomy again.' }))
    await settle()
    expect(screen.getByRole('heading')).toHaveTextContent(shop.title)
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Read this first.', 'Run anatomy again.'])
  })
})

describe('a board that is in no folder', () => {
  /** A page whose tab has a folder open. */
  async function inFolder() {
    const access = { ...memoryFolderAccess(undefined), launched: async () => ({ folder: folderOf(refundRaw) }), leave: vi.fn() }
    const remember = vi.spyOn(access, 'remember')
    await save({ ...refund, id: 'stored', title: 'The stored board' })
    start(access)
    await shows(refund.title)
    expect(access.leave).not.toHaveBeenCalled()
    remember.mockClear()
    return {
      left() {
        expect(access.leave).toHaveBeenCalledOnce()
        expect(remember).not.toHaveBeenCalled()
      },
      leave: access.leave,
    }
  }

  it.each(['file', 'example'] as const)('that is opened from a text (%s) takes the tab out of its folder, and only the tab', async (from) => {
    const { left } = await inFolder()
    act(() => api.current!.openText('shop.json', shopRaw, from))
    await shows(shop.title)
    left()
  })

  it('that this browser has saved takes the tab out of its folder, and only the tab', async () => {
    const { left } = await inFolder()
    act(() => api.current!.openSaved('stored'))
    await shows('The stored board')
    left()
  })

  it('that brings other notes takes the tab out of its folder when the user picked them', async () => {
    const { left, leave } = await inFolder()
    const layer = {
      ...emptyLayer('stored'),
      notes: [
        {
          id: 'note-aaaaaa',
          kind: 'note' as const,
          text: 'mine',
          target: { type: 'board' as const },
          targetFingerprint: '0'.repeat(8),
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    }
    const stored = { ...refund, id: 'stored', title: 'The stored board' }
    await withStore((store) => store.saveLayer(layer))
    const theirs = { ...layer, notes: [{ ...layer.notes[0]!, text: 'theirs' }] }
    act(() => api.current!.openText('stored.json', serializeExport(makeExport(stored, theirs, new Date()))))
    await waitFor(() => expect(api.current!.choice).toBeDefined())
    expect(leave).not.toHaveBeenCalled()
    act(() => api.current!.resolveChoice('file'))
    await shows('The stored board')
    expect(screen.getByTestId('notes')).toHaveTextContent('theirs')
    left()
  })

  it('that cannot be opened leaves the tab in its folder', async () => {
    const { leave } = await inFolder()
    act(() => api.current!.openText('broken.json', '{'))
    act(() => api.current!.openSaved('lost'))
    await screen.findByRole('listitem')
    expect(leave).not.toHaveBeenCalled()
  })

  it('that opens by itself at start leaves the tab its folder, which waits for a server that does not answer', async () => {
    await save(refund)
    const leave = vi.fn()
    start({ ...memoryFolderAccess(undefined), launched: async () => undefined, leave })
    await shows(refund.title)
    await settle()
    expect(leave).not.toHaveBeenCalled()
  })
})
