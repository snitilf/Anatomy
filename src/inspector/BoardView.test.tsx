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
import { buildFeedback, solveMap, unsentCount, previewFeedback } from '../feedback/build'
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

const EMPTY = 'Notes on the whole board show here.'
const now = new Date('2026-11-28T10:00:00.000Z')
const section = (name: string) => document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)
const addNote = (store: AppStoreApi, id: string, text: string, kind: 'note' | 'question' = 'note') =>
  act(() => store.dispatch({ type: 'noteAdded', kind, text, target: { type: 'board' }, id, now }))

const addPartNote = (store: AppStoreApi, id: string, text: string) =>
  act(() =>
    store.dispatch({
      type: 'noteAdded',
      kind: 'note',
      text,
      target: { type: 'component', id: store.store.getState().board!.components[0]!.id },
      id,
      now,
    }),
  )

describe('the first view of the panel', () => {
  beforeEach(() => window.localStorage.clear())

  it('shows the walkthroughs, and no outline, scope, board title or list of Yours', () => {
    const board = refundBoard()
    mount(board)
    // The bar has the name of the board, so the heading is only for screen readers and for focus.
    expect(screen.getByRole('heading', { name: board.title }).closest('.sr-only')).not.toBeNull()
    expect(section('Walkthroughs')).not.toBeNull()
    for (const name of ['Parts', 'Scope', 'Yours', 'Start here']) expect(section(name), name).toBeNull()
    expect(screen.queryByRole('button', { name: 'Status key' })).toBeNull()
    expect(screen.queryByRole('term')).toBeNull()
  })

  it('draws no Waiting section and no line about it when nothing waits', () => {
    mount(refundBoard())
    expect(section('Waiting for you')).toBeNull()
    expect(section('With the agent')).toBeNull()
    expect(screen.queryByText(/Nothing is waiting/)).toBeNull()
  })

  it('opens with the goal, in words that are on the page', () => {
    const board = refundBoard()
    mount(board)
    const goal = screen.getByText(board.goal)
    expect(goal.closest('.sr-only')).toBeNull()
    expect(goal.compareDocumentPosition(section('Walkthroughs')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('lists each unsent note of the user as You, Not sent and where, and goes to it', () => {
    const store = mount(refundBoard())
    addPartNote(store, 'note-aaaaaa', 'Is this the only place?')
    const waiting = within(section('Waiting for you')!)
    const row = waiting.getByRole('button', { name: /Is this the only place\?/ })
    expect(row).toHaveTextContent(/You\s*· Not sent · /)
  })

  it('lists what is sent and has no answer under With the agent, and takes it away once it is answered', () => {
    const board = refundBoard()
    const store = mount(board)
    addPartNote(store, 'note-cccccc', 'Why this part?')
    addNote(store, 'note-bbbbbb', 'About the board')
    const { sent: record } = buildFeedback(board, store.store.getState().layer!, { id: 'feedback-aaaaaa', now })
    act(() => store.dispatch({ type: 'feedbackSent', sent: record }))
    expect(section('Waiting for you')).toBeNull()
    const sent = within(section('With the agent')!)
    // The note on the whole board is in Notes under it, and not here too.
    const rows = sent.getAllByRole('listitem')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent(/Why this part\?You · Sent · /)
    expect(sent.getByRole('button', { name: /^With the agent/ })).toHaveTextContent('1')
    fireEvent.click(sent.getByRole('button', { name: /Why this part/ }))
    expect(store.store.getState().selection).toEqual({ type: 'component', id: board.components[0]!.id })
    const answered = {
      ...board,
      revision: board.revision + 1,
      responses: { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: 'note-cccccc', status: 'answered' as const, text: 'Because.', changed: [] }] },
    }
    act(() => store.dispatch({ type: 'boardOpened', board: answered, warnings: [], previous: board, now }))
    expect(section('With the agent')).toBeNull()
  })

  it('leaves a note on the whole board to Notes, which says it is not sent', () => {
    const store = mount(refundBoard())
    addNote(store, 'note-aaaaaa', 'About the board')
    expect(section('Waiting for you')).toBeNull()
    expect(section('Notes')).toHaveTextContent('Not sent')
  })

  it('shows all that Review holds as one row into Review', () => {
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
    const rows = within(within(section('Waiting for you')!).getByRole('list')).getAllByRole('button')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent('1 answer, 1 change')
    expect(rows[0]).toHaveTextContent('Agent · in Review')
    expect(ui.store.getState().tab).toBe('details')
    fireEvent.click(rows[0]!)
    expect(ui.store.getState().tab).toBe('review')
  })

  it('agrees with the Send count: a row for each unsent item, none for a mark that Send leaves out', () => {
    const board = refundBoard()
    const store = mount(board)
    addPartNote(store, 'note-aaaaaa', 'One')
    const loose: Mark = { id: 'mark-loose01', createdAt: now.toISOString(), kind: 'ellipse', x: -9000, y: -9000, width: 20, height: 20 }
    act(() => store.dispatch({ type: 'markAdded', mark: loose }))
    const draft = previewFeedback(board, store.store.getState().layer!)
    const rows = within(section('Waiting for you')!).getAllByRole('listitem')
    expect(rows).toHaveLength(unsentCount(draft))
    expect(rows[0]).toHaveTextContent('One')
  })

  it('says the kind of a drawing with no words once', () => {
    const board = refundBoard()
    const store = mount(board)
    const r = solveMap(board, store.store.getState().layer!).scene.rects[board.components[0]!.id]!
    const circle: Mark = {
      id: 'mark-circle01',
      createdAt: now.toISOString(),
      kind: 'ellipse',
      x: r.x - 8,
      y: r.y - 8,
      width: r.width + 16,
      height: r.height + 16,
    }
    act(() => store.dispatch({ type: 'markAdded', mark: circle }))
    const row = within(section('Waiting for you')!).getByRole('listitem')
    expect(row.textContent?.match(/Circle/g)).toHaveLength(1)
    expect(row).toHaveTextContent(/You\s*· Not sent$/)
  })

  it('shows three of the unsent items and keeps the rest behind Show all', () => {
    const store = mount(refundBoard())
    for (const n of ['a', 'b', 'c', 'd', 'e']) addPartNote(store, `note-${n.repeat(6)}`, `Note ${n}`)
    expect(within(section('Waiting for you')!).getByRole('button', { name: 'Show all 5' })).toBeInTheDocument()
  })

  it('has the same sections on every example board', () => {
    for (const board of allBoards()) {
      document.body.innerHTML = ''
      mount(board)
      expect(screen.getByText(board.goal), board.title).toBeInTheDocument()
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

describe('a walkthrough that plays', () => {
  beforeEach(() => window.localStorage.clear())

  it('says its step on its row, opens it, and hides Start until it closes', () => {
    const board = refundBoard()
    const [first, second] = board.scenarios
    const store = mount(board)
    const row = (title: string) => within(section('Walkthroughs')!).getByRole('button', { name: new RegExp(`^${title}`) })
    const start = (title: string) => within(section('Walkthroughs')!).queryByRole('button', { name: `Start ${title}` })
    act(() => store.dispatch({ type: 'walkthroughStarted', id: second!.id }))
    act(() => store.dispatch({ type: 'walkthroughMoved', index: 1 }))
    expect(row(second!.title)).toHaveTextContent(`Step 2 of ${second!.steps.length}`)
    expect(row(second!.title)).toHaveAttribute('aria-expanded', 'true')
    expect(start(second!.title)).toBeNull()
    expect(row(first!.title)).toHaveTextContent(`${first!.steps.length} steps`)
    // Another row still opens while it plays.
    fireEvent.click(row(first!.title))
    expect(row(first!.title)).toHaveAttribute('aria-expanded', 'true')
    expect(start(first!.title)).not.toBeNull()
    act(() => store.dispatch({ type: 'walkthroughStopped' }))
    expect(row(second!.title)).toHaveTextContent(`${second!.steps.length} steps`)
  })

  it('keeps the very Start button that was pressed, so closing can give the focus back to it', () => {
    const board = refundBoard()
    const [first, second] = board.scenarios
    const store = mount(board)
    const button = screen.getByRole('button', { name: `Start ${first!.title}` })
    act(() => store.dispatch({ type: 'walkthroughStarted', id: first!.id }))
    expect(button).not.toBeVisible()
    act(() => store.dispatch({ type: 'walkthroughStarted', id: second!.id }))
    act(() => store.dispatch({ type: 'walkthroughStopped' }))
    expect(screen.getByRole('button', { name: `Start ${first!.title}` })).toBe(button)
  })
})
