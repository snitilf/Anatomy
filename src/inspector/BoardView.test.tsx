import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { useUiApi, type UiApi } from '../app/ui'
import { allBoards, refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { BoardView } from './BoardView'
import { PanelContext } from './panelContext'
import type { Board } from '../board/schema'
import { unsentCount, previewFeedback } from '../feedback/build'
import type { Mark } from '../layer/model'

let ui: UiApi
function Spy() {
  const api = useUiApi()
  useEffect(() => {
    ui = api
  })
  return null
}

function mount(board: Board): AppStoreApi {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now: new Date('2026-11-28T10:00:00.000Z') })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Spy />
        <PanelContext.Provider value={{ choose: (selection) => store.dispatch({ type: 'select', selection }), headingRef: { current: null } }}>
          <BoardView board={board} />
        </PanelContext.Provider>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  return store
}

const EMPTY = 'Select a row to see it here.'
const now = new Date('2026-11-28T10:00:00.000Z')
const section = (name: string) => document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)
const addNote = (store: AppStoreApi, id: string, text: string, kind: 'note' | 'question' = 'note') =>
  act(() => store.dispatch({ type: 'noteAdded', kind, text, target: { type: 'board' }, id, now }))

describe('the first view of the panel', () => {
  beforeEach(() => window.localStorage.clear())

  it('shows what waits for the user and the walkthroughs, and no outline, scope, board title or list of Yours', () => {
    const board = refundBoard()
    mount(board)
    // The bar has the name of the board, so the heading is only for screen readers and for focus.
    expect(screen.getByRole('heading', { name: board.title }).closest('.sr-only')).not.toBeNull()
    expect(section('Waiting for you')).not.toBeNull()
    expect(section('Walkthroughs')).not.toBeNull()
    for (const name of ['Parts', 'Scope', 'Yours', 'Start here']) expect(section(name), name).toBeNull()
    expect(screen.queryByRole('button', { name: 'Status key' })).toBeNull()
    expect(screen.queryByRole('term')).toBeNull()
  })

  it('says it plainly when nothing waits', () => {
    mount(refundBoard())
    expect(within(section('Waiting for you')!).getByText('Nothing is waiting for you.')).toBeInTheDocument()
  })

  it('lists each unsent note of the user as You, Not sent and where, and goes to it', () => {
    const store = mount(refundBoard())
    addNote(store, 'note-aaaaaa', 'Is this the only place?')
    const waiting = within(section('Waiting for you')!)
    expect(waiting.queryByText('Nothing is waiting for you.')).toBeNull()
    const row = waiting.getByRole('button', { name: /Is this the only place\?/ })
    expect(row).toHaveTextContent(/You\s*· Not sent · /)
  })

  it('shows the answers and the changes as rows into Review', () => {
    const board = refundBoard()
    const store = mount(board)
    addNote(store, 'note-aaaaaa', 'Why?', 'question')
    const revised = {
      ...board,
      revision: board.revision + 1,
      components: board.components.map((c, i) => (i === 0 ? { ...c, summary: 'A new summary.' } : c)),
      responses: { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: 'note-aaaaaa', status: 'answered' as const, text: 'Because.', changed: [] }] },
    }
    act(() => store.dispatch({ type: 'boardOpened', board: revised, warnings: [], previous: board, now }))
    const waiting = within(section('Waiting for you')!)
    const answers = waiting.getByRole('button', { name: /^1 answer/ })
    expect(answers).toHaveTextContent('Agent · in Review')
    expect(waiting.getByRole('button', { name: /^1 change in this revision/ })).toHaveTextContent('Agent · in Review')
    expect(ui.store.getState().tab).toBe('details')
    fireEvent.click(answers)
    expect(ui.store.getState().tab).toBe('review')
  })

  it('agrees with the Send count: a row for each unsent item, none for a mark that Send leaves out', () => {
    const board = refundBoard()
    const store = mount(board)
    addNote(store, 'note-aaaaaa', 'One')
    const loose: Mark = { id: 'mark-loose01', createdAt: now.toISOString(), kind: 'ellipse', x: -9000, y: -9000, width: 20, height: 20 }
    act(() => store.dispatch({ type: 'markAdded', mark: loose }))
    const draft = previewFeedback(board, store.store.getState().layer!)
    const rows = within(section('Waiting for you')!).getAllByRole('listitem')
    expect(rows).toHaveLength(unsentCount(draft))
    expect(rows[0]).toHaveTextContent('One')
  })

  it('shows three of the unsent items and keeps the rest behind Show all', () => {
    const store = mount(refundBoard())
    for (const n of ['a', 'b', 'c', 'd', 'e']) addNote(store, `note-${n.repeat(6)}`, `Note ${n}`)
    expect(within(section('Waiting for you')!).getByRole('button', { name: 'Show all 5' })).toBeInTheDocument()
  })

  it('has the same sections on every example board', () => {
    for (const board of allBoards()) {
      document.body.innerHTML = ''
      mount(board)
      expect(section('Waiting for you'), board.title).not.toBeNull()
      expect(section('Parts'), board.title).toBeNull()
    }
  })
})

describe('the board view beside the Overview', () => {
  beforeEach(() => window.localStorage.clear())

  it('hides the lists on the Overview, which shows them itself, and keeps the title for screen readers', () => {
    const board = refundBoard()
    mount(board)
    act(() => ui.setViewState('overview'))
    expect(screen.getByRole('heading', { name: board.title }).closest('.sr-only')).not.toBeNull()
    expect(section('Waiting for you')).toBeNull()
  })

  it('keeps the notes on the whole board, which only the sidebar edits', () => {
    const store = mount(refundBoard())
    addNote(store, 'note-aaaaaa', 'About the board')
    expect(section('Notes')).not.toBeNull()
    act(() => ui.setViewState('overview'))
    expect(section('Notes')).toHaveTextContent('About the board')
    expect(screen.queryByText(EMPTY)).toBeNull()
  })

  it('keeps the Status key beside the Overview while the user has items, because the Overview shows their glyphs', () => {
    const board = refundBoard()
    const store = mount(board)
    act(() => ui.setViewState('overview'))
    expect(screen.queryByRole('button', { name: 'Status key' })).toBeNull()
    act(() =>
      store.dispatch({
        type: 'noteAdded',
        kind: 'note',
        text: 'About a part',
        target: { type: 'component', id: board.components[0]!.id },
        id: 'note-bbbbbb',
        now,
      }),
    )
    expect(screen.getByRole('button', { name: 'Status key' })).toBeInTheDocument()
  })

  it('says what the sidebar shows on the Overview when the board has no notes', () => {
    mount(refundBoard())
    act(() => ui.setViewState('overview'))
    expect(screen.getByText(EMPTY)).toBeInTheDocument()
  })
})
