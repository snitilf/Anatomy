import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createRef } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { clone, refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { BoardView } from './BoardView'
import { PanelContext } from './panelContext'
import { Review, ReviewFooter } from './Review'
import { ReviewButton } from './ReviewButton'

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
        <ReviewButton />
        <PanelContext.Provider value={{ choose: () => {}, headingRef: heading }}>
          <BoardView board={next} />
          <Review />
          <ReviewFooter />
        </PanelContext.Provider>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  return { store, heading }
}

describe('one round, one count', () => {
  beforeEach(() => window.localStorage.clear())

  it('reads the same in the bar, the Waiting rows, the head line of Review and the footer', () => {
    round()
    const bar = screen.getByRole('button', { name: /^Review/ })
    expect(bar).toHaveTextContent('5')
    expect(bar).toHaveAccessibleName('Review 5 (2 answers, 3 changes)')
    const waiting = within(document.querySelector<HTMLElement>('section[aria-label="Waiting for you"]')!)
    expect(waiting.getByRole('button', { name: /^2 answers/ })).toBeInTheDocument()
    expect(waiting.getByRole('button', { name: /^3 changes/ })).toBeInTheDocument()
    expect(screen.getAllByText('2 answers, 3 changes').length).toBeGreaterThan(0)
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
    expect(screen.getByRole('button', { name: /^Review/ })).toHaveAccessibleName('Review 2 (2 answers)')
    act(() => store.dispatch({ type: 'undo' }))
    expect(store.store.getState().changes).toBeDefined()
    expect(screen.getByRole('button', { name: 'Approve 3 changes' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Review/ })).toHaveAccessibleName('Review 5 (2 answers, 3 changes)')
  })
})
