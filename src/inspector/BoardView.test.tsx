import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { useUiApi, type UiApi } from '../app/ui'
import { allBoards, refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { BoardView } from './BoardView'
import { PanelContext } from './panelContext'
import type { Board } from '../board/schema'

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
    expect(screen.queryByRole('term')).toBeNull()
  })

  it('draws no Waiting section and no line about it when nothing waits', () => {
    mount(refundBoard())
    expect(section('Waiting for you')).toBeNull()
    expect(screen.queryByText(/Nothing is waiting/)).toBeNull()
  })

  it('opens with the goal, in words that are on the page', () => {
    const board = refundBoard()
    mount(board)
    const goal = screen.getByText(board.goal)
    expect(goal.closest('.sr-only')).toBeNull()
    expect(goal.compareDocumentPosition(section('Walkthroughs')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('has no second list of the notes: one on a part is on the page of that part, and on the page of the notes', () => {
    const store = mount(refundBoard())
    addPartNote(store, 'note-aaaaaa', 'Is this the only place?')
    expect(screen.queryByText('Is this the only place?')).toBeNull()
    expect(section('Waiting for you')).toBeNull()
  })

  it('leaves a note on the whole board to Notes, which is closed and says it is not sent', () => {
    const store = mount(refundBoard())
    addNote(store, 'note-aaaaaa', 'About the board')
    expect(section('Waiting for you')).toBeNull()
    const row = within(section('Notes')!).getByRole('button', { name: /^Notes/ })
    expect(row).toHaveAttribute('aria-expanded', 'false')
    expect(row).toHaveTextContent('Notes1 · 1 not sent')
    fireEvent.click(row)
    expect(row).toHaveTextContent(/^Notes1$/)
    expect(section('Notes')).toHaveTextContent('About the board')
  })

  it('shows what the agent sent as one row that leads to the page of the notes', () => {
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
    // The changes are of the round and not the agent's to be named by, so the row says what waits and nothing else.
    expect(rows[0]).toHaveTextContent(/^1 new answer, 1 change$/)
    expect(ui.store.getState().tab).toBe('details')
    fireEvent.click(rows[0]!)
    expect(ui.store.getState().tab).toBe('notes')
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

  it('says what the sidebar shows on the Overview when the board has no notes', () => {
    mount(refundBoard())
    act(() => ui.setViewState('overview'))
    expect(screen.getByText(EMPTY)).toBeInTheDocument()
  })
})

describe('a walkthrough that plays', () => {
  beforeEach(() => window.localStorage.clear())

  const row = (title: string) => within(section('Walkthroughs')!).getByRole('button', { name: new RegExp(`^${title}`) })
  const start = (title: string) => within(section('Walkthroughs')!).queryByRole('button', { name: `Start ${title}` })

  it('opens its row, which says the step in the place of Start, and stays open when it ends', () => {
    const board = refundBoard()
    const [first, second] = board.scenarios
    const store = mount(board)
    const steps = `${second!.steps.length} steps`
    act(() => store.dispatch({ type: 'walkthroughStarted', id: second!.id }))
    act(() => store.dispatch({ type: 'walkthroughMoved', index: 1 }))
    expect(row(second!.title)).toHaveAttribute('aria-expanded', 'true')
    expect(start(second!.title)).toBeNull()
    expect(screen.getByText(`Step 2 of ${second!.steps.length}`)).toBeVisible()
    // The words of the row stay as they are, so a long title never breaks in another place.
    expect(row(second!.title)).toHaveTextContent(steps)
    act(() => store.dispatch({ type: 'walkthroughStopped' }))
    expect(row(second!.title)).toHaveAttribute('aria-expanded', 'true')
    expect(row(first!.title)).toHaveAttribute('aria-expanded', 'false')
    expect(start(second!.title)).not.toBeNull()
    expect(screen.queryByText(/^Step \d/)).toBeNull()
  })

  it('leaves another row that is picked meanwhile open, and then says its step on its own row', () => {
    const board = refundBoard()
    const [first, second] = board.scenarios
    const store = mount(board)
    act(() => store.dispatch({ type: 'walkthroughStarted', id: second!.id }))
    fireEvent.click(row(first!.title))
    expect(row(first!.title)).toHaveAttribute('aria-expanded', 'true')
    expect(start(first!.title)).not.toBeNull()
    expect(row(second!.title)).toHaveTextContent(`Step 1 of ${second!.steps.length}`)
    act(() => store.dispatch({ type: 'walkthroughStopped' }))
    expect(row(first!.title)).toHaveAttribute('aria-expanded', 'true')
    expect(row(second!.title)).toHaveTextContent(`${second!.steps.length} steps`)
  })

  it('keeps the open row when a revision comes, and opens the first when its walkthrough is gone', () => {
    const board = refundBoard()
    const [first, second] = board.scenarios
    const store = mount(board)
    fireEvent.click(row(second!.title))
    act(() => store.dispatch({ type: 'boardOpened', board: { ...board, revision: board.revision + 1 }, warnings: [], previous: board, now }))
    expect(row(second!.title)).toHaveAttribute('aria-expanded', 'true')
    act(() => store.dispatch({ type: 'walkthroughPicked', id: 'walk-that-is-gone' }))
    expect(row(first!.title)).toHaveAttribute('aria-expanded', 'true')
  })

  it('keeps the very Start button that was pressed, so closing can give the focus back to it', () => {
    const board = refundBoard()
    const [first] = board.scenarios
    const store = mount(board)
    const button = screen.getByRole('button', { name: `Start ${first!.title}` })
    act(() => store.dispatch({ type: 'walkthroughStarted', id: first!.id }))
    expect(button).not.toBeVisible()
    act(() => store.dispatch({ type: 'walkthroughStopped' }))
    expect(screen.getByRole('button', { name: `Start ${first!.title}` })).toBe(button)
  })
})
