import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { clone, refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { BoardView } from './BoardView'
import { PanelContext } from './panelContext'
import { NotesButton } from './NotesButton'
import { NotesPage } from './NotesPage'
import { SendFoot } from '../app/SendFoot'

const now = new Date('2026-11-28T10:00:00.000Z')

/** A board with 2 answers to the notes of the user and 3 changed parts, as the second revision of the refund board. */
function round(): {
  store: AppStoreApi
  heading: React.RefObject<HTMLHeadingElement | null>
} {
  const board = refundBoard()
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  for (const id of ['note-aaaaaa', 'note-bbbbbb'])
    store.dispatch({
      type: 'noteAdded',
      kind: 'question',
      text: `Why ${id}?`,
      target: { type: 'board' },
      id,
      now,
    })
  store.dispatch({
    type: 'feedbackSent',
    sent: {
      feedbackId: 'feedback-aaaaaa',
      baseRevision: 1,
      at: now.toISOString(),
      items: [
        { id: 'note-aaaaaa', fingerprint: 'a' },
        { id: 'note-bbbbbb', fingerprint: 'b' },
      ],
    },
  })
  const next = clone(board)
  next.revision += 1
  for (const c of next.components.slice(0, 3)) c.summary = `${c.summary} Changed.`
  next.responses = {
    respondsTo: 'feedback-aaaaaa',
    items: ['note-aaaaaa', 'note-bbbbbb'].map((feedbackId) => ({
      feedbackId,
      status: 'answered' as const,
      text: 'Because.',
      changed: [],
    })),
  }
  store.dispatch({
    type: 'boardOpened',
    board: next,
    warnings: [],
    previous: board,
    now,
  })
  const heading = createRef<HTMLHeadingElement>()
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <NotesButton />
        <PanelContext.Provider value={{ choose: () => {}, headingRef: heading }}>
          <BoardView board={next} />
          <NotesPage />
          <SendFoot />
        </PanelContext.Provider>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  return { store, heading }
}

const section = (name: string) => document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)

describe('one round, one count', () => {
  beforeEach(() => window.localStorage.clear())

  it('reads the same in the bar, the row of the board page, and the sections and the Approve of the notes', () => {
    round()
    // The bar counts what is to decide. A change is not a note, so it is on the page and not in the number.
    expect(screen.getByRole('button', { name: /^Notes \d/ })).toHaveAccessibleName('Notes 2 (2 new answers)')
    const waiting = within(section('Waiting for you')!)
    expect(waiting.getByRole('button', { name: /^2 new answers, 3 changes/ })).toBeInTheDocument()
    expect(within(section('New answers')!).getByRole('button', { name: /^New answers/ })).toHaveTextContent('2')
    expect(within(section('Changes')!).getByRole('button', { name: /^Changes/ })).toHaveTextContent('3')
    expect(screen.getByRole('button', { name: 'Approve 3 changes' })).toBeInTheDocument()
  })

  it('approves at once with one press, moves the focus to the title, and undo brings the round back', () => {
    const { store, heading } = round()
    const approve = screen.getByRole('button', { name: 'Approve 3 changes' })
    const steps = store.store.getState().history.past.length
    fireEvent.click(approve)
    fireEvent.click(approve)
    expect(store.store.getState().history.past).toHaveLength(steps + 1)
    expect(store.store.getState().changes).toBeUndefined()
    expect(document.activeElement).toBe(heading.current)
    expect(screen.queryByRole('button', { name: /^Approve( \d+ changes?)?$/ })).toBeNull()
    expect(section('Changes')).toBeNull()
    act(() => store.dispatch({ type: 'undo' }))
    expect(store.store.getState().changes).toBeDefined()
    expect(screen.getByRole('button', { name: 'Approve 3 changes' })).toBeInTheDocument()
    expect(section('Changes')).not.toBeNull()
  })
})
