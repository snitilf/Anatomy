import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect } from 'react'
import type { Board } from '../board/schema'
import { clone, refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import type { BoardProblem } from '../board/validate'
import { problemsForAgent } from './problemsText'
import { RevisionBanner } from './RevisionBanner'
import { AppStoreContext, createAppStore, type AppStoreApi } from './store'
import { useTabTitle } from './tabTitle'
import { toast } from './toast'
import { useUiApi, type UiApi } from './ui'

const now = new Date('2026-11-28T10:00:00.000Z')

function revised(board: Board): Board {
  const next = clone(board)
  next.revision += 1
  next.components[0]!.summary = 'A new summary.'
  next.components.push({ ...clone(next.components[1]!), id: 'brand-new', label: 'Brand new' })
  return next
}

const FILE = 'shop/.anatomy/board.json'
const required = (path: string): BoardProblem => ({ path, code: 'missing', message: 'is required' })
/** A board file that is no board, with a problem at each of these places. */
const broken = (...paths: string[]) => ({ type: 'boardProblem', problem: { kind: 'invalid', fileName: FILE, errors: paths.map(required) } }) as const

let ui: UiApi
function Spy() {
  const api = useUiApi()
  useEffect(() => {
    ui = api
  })
  return null
}

function mount(store: AppStoreApi) {
  return render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Spy />
        <RevisionBanner />
        <TabTitle />
      </Shellless>
    </AppStoreContext.Provider>,
  )
}

function TabTitle() {
  useTabTitle()
  return null
}

function arrived() {
  const store = createAppStore()
  const board = refundBoard()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  store.dispatch({ type: 'boardOpened', board: revised(board), warnings: [], previous: board, now })
  return store
}

describe('the revision banner', () => {
  beforeEach(() => {
    document.title = 'Anatomy'
  })
  afterEach(() => {
    document.title = 'Anatomy'
  })

  it('says what arrived, with a way to review it, and stays until the user acts', () => {
    const store = arrived()
    mount(store)
    const banner = screen.getByRole('status', { name: 'Revision update' })
    expect(banner).toHaveTextContent('2 changes')
    expect(within(banner).getByRole('button', { name: 'Open notes' })).toBeInTheDocument()
    expect(within(banner).getByRole('button', { name: 'Dismiss' })).toBeInTheDocument()
    act(() => {
      store.dispatch({ type: 'select', selection: { type: 'board' } })
    })
    expect(screen.getByRole('status', { name: 'Revision update' })).toBeInTheDocument()
  })

  it('opens the page of the notes on the map, and goes', () => {
    const store = arrived()
    mount(store)
    act(() => {
      ui.setTab('details')
      ui.setSidebarOpen(false)
      ui.setViewState('map')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Open notes' }))
    expect(ui.store.getState().tab).toBe('notes')
    expect(ui.store.getState().sidebar.open).toBe(true)
    expect(screen.queryByRole('status', { name: 'Revision update' })).not.toBeInTheDocument()
    // The changes themselves stay until they are marked seen.
    expect(store.store.getState().changes).toBeDefined()
  })

  it('goes with Dismiss and leaves the page of the notes as it was', () => {
    const store = arrived()
    mount(store)
    act(() => ui.setTab('details'))
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('status', { name: 'Revision update' })).not.toBeInTheDocument()
    expect(ui.store.getState().tab).toBe('details')
  })

  it('stays away from the Overview, which says the same in Needs you', () => {
    const store = arrived()
    mount(store)
    act(() => ui.setViewState('overview'))
    expect(screen.queryByRole('status', { name: 'Revision update' })).not.toBeInTheDocument()
    act(() => ui.setViewState('map'))
    expect(screen.getByRole('status', { name: 'Revision update' })).toBeInTheDocument()
  })

  it('goes when the page of the notes opens by hand, because the tab says the same', () => {
    const store = arrived()
    mount(store)
    act(() => {
      ui.setTab('details')
      ui.setSidebarOpen(true)
    })
    expect(screen.getByRole('status', { name: 'Revision update' })).toBeInTheDocument()
    act(() => ui.setTab('notes'))
    expect(screen.queryByRole('status', { name: 'Revision update' })).not.toBeInTheDocument()
    // The count in the title is the round, and the banner is not.
    expect(document.title).toBe('(2) Anatomy')
    // A newer revision that arrives while the tab is open does not repeat it either.
    const board = store.store.getState().board!
    act(() => store.dispatch({ type: 'boardOpened', board: revised(board), warnings: [], previous: board, now }))
    expect(screen.queryByRole('status', { name: 'Revision update' })).not.toBeInTheDocument()
  })

  it('stays when the page of the notes is selected but the sidebar is closed', () => {
    const store = arrived()
    mount(store)
    act(() => {
      ui.setSidebarOpen(false)
      ui.setTab('notes')
    })
    expect(screen.getByRole('status', { name: 'Revision update' })).toBeInTheDocument()
  })

  it('puts the count of the round in the title of the tab until the round is approved', () => {
    const store = arrived()
    mount(store)
    expect(document.title).toBe('(2) Anatomy')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(document.title).toBe('(2) Anatomy')
    act(() => store.dispatch({ type: 'roundApproved' }))
    expect(document.title).toBe('Anatomy')
  })

  it('says a file that could not be opened left the board as it was', () => {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
    mount(store)
    expect(screen.queryByRole('status', { name: 'Board file problem' })).not.toBeInTheDocument()
    act(() => store.dispatch(broken('components.0.label', 'goal', 'title')))
    const note = screen.getByRole('status', { name: 'Board file problem' })
    expect(note).toHaveTextContent('Not opened: board.json has 3 problems.')
    expect(note).toHaveTextContent('components.0.label: is required')
    act(() => store.dispatch(broken('goal')))
    expect(screen.getByRole('status', { name: 'Board file problem' })).toHaveTextContent('Not opened: board.json has 1 problem.')
    fireEvent.click(within(screen.getByRole('status', { name: 'Board file problem' })).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('status', { name: 'Board file problem' })).not.toBeInTheDocument()
  })

  it('leaves a file problem to the Overview page, which shows it in its own flow', () => {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
    mount(store)
    act(() => store.dispatch(broken('goal')))
    expect(screen.getByRole('status', { name: 'Board file problem' })).toBeInTheDocument()
    act(() => ui.setViewState('overview'))
    expect(screen.queryByRole('status', { name: 'Board file problem' })).not.toBeInTheDocument()
    act(() => ui.setViewState('map'))
    expect(screen.getByRole('status', { name: 'Board file problem' })).toBeInTheDocument()
  })

  it('says why a revision that did not rise was not opened', () => {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: { ...refundBoard(), revision: 4 }, warnings: [], now })
    mount(store)
    act(() => store.dispatch({ type: 'boardProblem', problem: { kind: 'not-rising', fileName: FILE, found: 4 } }))
    expect(screen.getByRole('status', { name: 'Board file problem' })).toHaveTextContent('Not opened: board.json changed, but is still revision 4.')
    act(() => store.dispatch({ type: 'boardProblem', problem: { kind: 'not-rising', fileName: FILE, found: 2 } }))
    expect(screen.getByRole('status', { name: 'Board file problem' })).toHaveTextContent('Not opened: board.json is revision 2, and revision 4 is open.')
  })

  function openBoard(revision = 1) {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: { ...refundBoard(), revision }, warnings: [], now })
    mount(store)
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    const said = vi.spyOn(toast, 'error').mockImplementation(() => 'id')
    return { store, writeText, said, copy: () => screen.queryByRole('button', { name: 'Copy for your agent' }) }
  }

  it('copies every problem for the agent, in the words of the notice of a board that never opened', async () => {
    const { store, writeText, said, copy } = openBoard()
    const many = [...Array.from({ length: 25 }, (_, i) => required(`components.${i}.label`)), { path: '', code: 'more-problems', message: '16 more.' } as const]
    act(() => store.dispatch({ type: 'boardProblem', problem: { kind: 'invalid', fileName: FILE, errors: many, omitted: 16 } }))
    expect(screen.getByRole('status', { name: 'Board file problem' })).toHaveTextContent('Not opened: board.json has 41 problems.')
    await act(async () => fireEvent.click(copy()!))
    expect(writeText).toHaveBeenCalledExactlyOnceWith(problemsForAgent({ fileName: FILE, errors: many, omitted: 16 }))
    expect(said).not.toHaveBeenCalled()
    // It stays, so the user can paste, and read it again.
    expect(copy()).toBeInTheDocument()
    writeText.mockRejectedValue(new Error('refused'))
    await act(async () => fireEvent.click(copy()!))
    expect(said).toHaveBeenCalledWith('Could not copy')
  })

  it('tells the agent how to raise a revision that stayed the same, and offers nothing for an older file', async () => {
    const { store, writeText, copy } = openBoard(4)
    act(() => store.dispatch({ type: 'boardProblem', problem: { kind: 'not-rising', fileName: FILE, found: 4 } }))
    await act(async () => fireEvent.click(copy()!))
    expect(writeText.mock.calls[0]![0]).toBe(
      [
        `Anatomy did not open ${FILE}. It changed, but its revision is still 4, and that revision is open.`,
        '',
        'Raise its revision with `node .anatomy/anatomy.mjs fmt --bump`, then open it again.',
      ].join('\n'),
    )
    act(() => store.dispatch({ type: 'boardProblem', problem: { kind: 'not-rising', fileName: FILE, found: 2 } }))
    expect(copy()).toBeNull()
  })
})
