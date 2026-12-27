import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import { buildFeedback } from '../feedback/build'
import { arrowAt, boxesOf } from '../layer/arrow'
import type { Mark } from '../layer/model'
import { placeCards } from '../layout/cards'
import { clone, refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { Composer } from './notes'
import { PanelContext } from './panelContext'
import { PartView } from './PartView'
import { NotesButton } from './NotesButton'
import { NotesPage } from './NotesPage'
import { Sidebar } from './Sidebar'

const now = new Date('2026-11-28T10:00:00.000Z')
const panel = { choose: () => {}, headingRef: { current: null } }
const section = (name: string) => document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)

/** A drawing with no words and two questions, sent, and a revision that answers two of them and adopts the third, with a changed part if asked. */
function answered(changed = false) {
  const board = refundBoard()
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  const circle: Mark = { id: 'mark-circle1', createdAt: now.toISOString(), kind: 'ellipse', x: 0, y: 0, width: 20, height: 20 }
  store.dispatch({ type: 'markAdded', mark: circle })
  for (const id of ['note-aaaaaa', 'note-bbbbbb'])
    store.dispatch({ type: 'noteAdded', kind: 'question', text: `Why ${id}?`, target: { type: 'board' }, id, now })
  const ids = [circle.id, 'note-aaaaaa', 'note-bbbbbb']
  store.dispatch({ type: 'feedbackSent', sent: buildFeedback(board, store.store.getState().layer!, { id: 'feedback-aaaaaa', now }).sent })
  const next = clone(board)
  next.revision += 1
  if (changed) next.components[0]!.summary += ' Changed.'
  next.responses = {
    respondsTo: 'feedback-aaaaaa',
    items: ids.map((feedbackId) => ({
      feedbackId,
      status: feedbackId === 'note-bbbbbb' ? ('adopted' as const) : ('answered' as const),
      text: 'Because.',
      changed: feedbackId === 'note-bbbbbb' ? [board.components[0]!.id] : [],
    })),
  }
  store.dispatch({ type: 'boardOpened', board: next, warnings: [], previous: board, now })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <PanelContext.Provider value={panel}>
          <NotesPage />
        </PanelContext.Provider>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  return store
}

beforeEach(() => window.localStorage.clear())

describe('an answer that waits', () => {
  it('is settled with buttons, and says nothing about whose turn it is', () => {
    answered()
    const answers = within(section('New answers')!)
    expect(answers.queryByText('Your turn')).toBeNull()
    for (const name of ['Keep', 'Dismiss', 'Reply']) {
      const button = answers.getAllByRole('button', { name })[0]!
      expect(button.className).toMatch(/button/)
      expect(button.className).not.toMatch(/link|textAction/)
    }
    expect(answers.getAllByRole('button', { name: 'Keep' })[0]!.className).not.toMatch(/quiet/)
    expect(answers.getAllByRole('button', { name: 'Reply' })[0]!.className).toMatch(/quiet/)
  })

  it('does not name a drawing with no words twice, and still names its actions by it', () => {
    answered()
    const card = within(section('New answers')!)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.startsWith('Circle'))!
    expect(within(card).getAllByText('Circle')).toHaveLength(1)
    expect(within(card).queryByText('You')).toBeNull()
    expect(within(card).getByRole('button', { name: 'Keep' })).toHaveAccessibleDescription('Circle')
  })
})

describe('an answer about a part that changed since the note', () => {
  it('asks about the note under the words of the note, and about the answer under the answer', () => {
    const board = refundBoard()
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board, warnings: [], now })
    store.dispatch({ type: 'noteAdded', kind: 'note', text: 'Say why.', target: { type: 'component', id: board.components[0]!.id }, id: 'note-aaaaaa', now })
    store.dispatch({ type: 'feedbackSent', sent: buildFeedback(board, store.store.getState().layer!, { id: 'feedback-aaaaaa', now }).sent })
    const next = clone(board)
    next.revision += 1
    next.components[0]!.summary += ' Changed.'
    next.responses = { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: 'note-aaaaaa', status: 'answered', text: 'Because.', changed: [] }] }
    store.dispatch({ type: 'boardOpened', board: next, warnings: [], previous: board, now })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <PanelContext.Provider value={panel}>
            <NotesPage />
          </PanelContext.Provider>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    const said = section('New answers')!.querySelector('li')!.textContent
    const order = ['Say why.', 'changed: summary', 'Still true', 'Edit', 'Because.', 'Keep', 'Dismiss', 'Reply'].map((words) => said.indexOf(words))
    expect(order).toEqual(order.toSorted((a, b) => a - b))
    expect(Math.min(...order)).toBeGreaterThan(-1)
  })
})

describe('what the agent took over', () => {
  it('is with the answers, after those that wait, with a way back and nothing to decide', () => {
    answered(true)
    const answers = section('New answers')!
    expect(within(answers).getByRole('button', { name: /^New answers/ })).toHaveTextContent('3')
    const cards = within(answers).getAllByRole('listitem')
    expect(cards).toHaveLength(3)
    expect(cards[2]).toHaveTextContent('Why note-bbbbbb?')
    expect(within(cards[2]!).getByRole('button', { name: 'Restore question' })).toBeInTheDocument()
    expect(within(cards[2]!).queryByRole('button', { name: 'Keep' })).toBeNull()
  })

  it('stays in view under Done once the revision is approved', () => {
    answered(true)
    fireEvent.click(screen.getByRole('button', { name: 'Approve 1 change' }))
    expect(within(section('New answers')!).getAllByRole('listitem')).toHaveLength(2)
    expect(within(section('Done')!).getByText('Why note-bbbbbb?')).toBeVisible()
    expect(within(section('Done')!).getByRole('button', { name: 'Restore question' })).toBeVisible()
  })

  it('is under Done from the start when the revision changed nothing, so it is never behind a closed fold unseen', () => {
    answered()
    expect(within(section('Done')!).getByText('Why note-bbbbbb?')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull()
  })
})

describe('an answer that was kept', () => {
  it('is with the older ones, closed, with its answer', () => {
    answered()
    for (let i = 0; i < 2; i++) fireEvent.click(within(section('New answers')!).getAllByRole('button', { name: 'Keep' })[0]!)
    expect(section('New answers')).toBeNull()
    const older = within(section('Older')!).getByRole('button', { name: /^Older/ })
    expect(older).toHaveTextContent('2')
    expect(older).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(older)
    expect(within(section('Older')!).getByText('Why note-aaaaaa?')).toBeVisible()
    expect(within(section('Older')!).getAllByText('Because.')).toHaveLength(2)
  })
})

describe('an answer that was dismissed', () => {
  it('can be deleted from the older ones, and one undo brings it back with its answer', () => {
    const store = answered()
    const card = within(section('New answers')!)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.includes('Why note-aaaaaa?'))!
    fireEvent.click(within(card).getByRole('button', { name: 'Dismiss' }))
    fireEvent.click(within(section('Older')!).getByRole('button', { name: /^Older/ }))
    const older = () => within(section('Older')!)
    expect(older().getByRole('button', { name: 'Restore question' })).toBeVisible()
    fireEvent.click(older().getByRole('button', { name: 'Delete' }))
    expect(screen.queryByText('Why note-aaaaaa?')).toBeNull()
    act(() => store.dispatch({ type: 'undo' }))
    expect(older().getByText('Why note-aaaaaa?')).toBeVisible()
    expect(older().getByText('Because.')).toBeVisible()
  })
})

describe('a note that was sent and then deleted', () => {
  it('is said under Not sent, because the next send takes it back', () => {
    const store = createAppStore()
    const board = refundBoard()
    store.dispatch({ type: 'boardOpened', board, warnings: [], now })
    store.dispatch({ type: 'noteAdded', kind: 'note', text: 'One', target: { type: 'board' }, id: 'note-aaaaaa', now })
    store.dispatch({ type: 'feedbackSent', sent: buildFeedback(board, store.store.getState().layer!, { id: 'feedback-aaaaaa', now }).sent })
    store.dispatch({ type: 'noteDeleted', id: 'note-aaaaaa' })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <PanelContext.Provider value={panel}>
            <NotesPage />
          </PanelContext.Provider>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    expect(section('Not sent')).toHaveTextContent('1 deleted since the last send.')
  })
})

describe('what the agent changed', () => {
  it('leads to a line that has other ends now, and says both routes', () => {
    const board = refundBoard()
    const next = clone(board)
    next.revision += 1
    const line = next.relationships[0]!
    const names = (id: string) => board.components.find((c) => c.id === id)!.label
    const was = `${names(line.from)} to ${names(line.to)}`
    line.to = board.components.find((c) => c.id !== line.from && c.id !== line.to)!.id
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board, warnings: [], now })
    store.dispatch({ type: 'boardOpened', board: next, warnings: [], previous: board, now })
    const choose = vi.fn()
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <PanelContext.Provider value={{ ...panel, choose }}>
            <NotesPage />
          </PanelContext.Provider>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    const row = within(section('Changes')!).getByRole('button', { name: new RegExp(`now.*${names(line.to)}`) })
    expect(within(row).getByText(was).tagName).toBe('S')
    fireEvent.click(row)
    expect(choose).toHaveBeenCalledWith({ type: 'relationship', id: line.id })
  })
})

describe('the button of the notes while a note is written', () => {
  it('is there before the first note, and stays as it is until the note is added', () => {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <NotesButton />
          <PanelContext.Provider value={panel}>
            <Composer target={{ type: 'board' }} />
          </PanelContext.Provider>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    const bar = () => screen.getByRole('button', { name: /^Notes/ })
    expect(bar()).toHaveAccessibleName('Notes')
    const field = screen.getByRole('textbox', { name: 'Add a note' })
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'half a note' } })
    expect(bar()).toHaveAccessibleName('Notes')
    fireEvent.click(screen.getByRole('button', { name: /^Add/ }))
    expect(bar()).toHaveAccessibleName('Notes 1 (1 not sent)')
  })
})

describe('the line that says which group a part is in', () => {
  it('keeps the word In whole beside the name', () => {
    const board = refundBoard()
    const part = board.components.find((c) => c.group !== undefined)!
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board, warnings: [], now })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <PanelContext.Provider value={panel}>
            <PartView board={board} component={part} />
          </PanelContext.Provider>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    expect(screen.getByText('In', { selector: 'span' }).className).toMatch(/inWord/)
  })
})

describe('an arrow on the page of the notes', () => {
  it('is not sent when it joins two parts, and not finished when an end is free, with the words for what it needs', () => {
    const board = refundBoard()
    const [a, b] = [board.components[0]!, board.components[1]!]
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board, warnings: [], now })
    const { layer } = store.store.getState()
    const boxes = boxesOf(board, placeCards(board, layer!))
    const middle = (id: string) => ({ x: boxes.component[id]!.x + 20, y: boxes.component[id]!.y + 20 })
    const arrow = (id: string, to: { x: number; y: number }): Mark => ({
      id,
      createdAt: now.toISOString(),
      kind: 'arrow',
      ...arrowAt(middle(a.id), to, boxes, 12),
    })
    store.dispatch({ type: 'markAdded', mark: arrow('mark-joined', middle(b.id)) })
    store.dispatch({ type: 'markAdded', mark: arrow('mark-free01', { x: -9000, y: -9000 }) })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <PanelContext.Provider value={panel}>
            <NotesPage />
          </PanelContext.Provider>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    const unsent = within(section('Not sent')!)
    expect(unsent.getByRole('button', { name: `${a.label} to ${b.label}` })).toBeInTheDocument()
    expect(unsent.queryByRole('button', { name: 'Add a note to send' })).toBeNull()
    const unfinished = within(section('Not finished')!)
    expect(unfinished.getByRole('button', { name: `Arrow from ${a.label}` })).toBeInTheDocument()
    expect(unfinished.getByText('Point it at a part')).toBeInTheDocument()
  })
})

/** A sent circle that the agent answered with a question, in the sidebar. `edit` changes it after the send, so it stays on the map. */
function askedBack(edit = false) {
  const board = refundBoard()
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  const circle: Mark = { id: 'mark-circle1', createdAt: now.toISOString(), kind: 'ellipse', x: 0, y: 0, width: 4000, height: 4000, note: 'Two jobs?' }
  store.dispatch({ type: 'markAdded', mark: circle })
  store.dispatch({ type: 'feedbackSent', sent: buildFeedback(board, store.store.getState().layer!, { id: 'feedback-aaaaaa', now }).sent })
  if (edit) store.dispatch({ type: 'markChanged', id: circle.id, mark: { ...circle, note: 'Three jobs?' } })
  const next = clone(board)
  next.revision += 1
  next.responses = { respondsTo: 'feedback-aaaaaa', items: [{ feedbackId: circle.id, status: 'answered', text: 'Which two?', changed: [] }] }
  store.dispatch({ type: 'boardOpened', board: next, warnings: [], previous: board, now })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <NotesButton />
        <Sidebar />
      </Shellless>
    </AppStoreContext.Provider>,
  )
  fireEvent.click(screen.getByRole('button', { name: /^Notes/ }))
  return { store, next, marks: () => store.store.getState().layer!.marks.map((m) => m.id) }
}

describe('a drawing that the agent answered with a question', () => {
  it('is replied to from the notes, among the new answers and under Older', async () => {
    for (const older of [false, true]) {
      const { store, next, marks } = askedBack()
      if (older) {
        act(() => store.dispatch({ type: 'boardOpened', board: { ...next, revision: next.revision + 1, responses: undefined }, warnings: [], now }))
        fireEvent.click(await screen.findByRole('button', { name: /^Older/ }))
      }
      expect(marks()).toEqual([])
      fireEvent.click(await screen.findByRole('button', { name: 'Reply' }))
      expect(marks()).toEqual(['mark-circle1'])
      await waitFor(() => expect(screen.getByRole('textbox', { name: 'Note' })).toHaveFocus())
      cleanup()
      window.localStorage.clear()
    }
  })

  it('stays when it changed after the send, and can be dismissed and then deleted', async () => {
    const { store, marks } = askedBack(true)
    expect(marks()).toEqual(['mark-circle1'])
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
    expect(marks()).toEqual([])
    fireEvent.click(await screen.findByRole('button', { name: /^Older/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }))
    expect(store.store.getState().layer!.archive).toEqual([])
  })
})
