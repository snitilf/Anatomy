import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import type { Mark } from '../layer/model'
import { clone, refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { Composer } from './notes'
import { PanelContext } from './panelContext'
import { PartView } from './PartView'
import { Review } from './Review'
import { ReviewButton } from './ReviewButton'

const now = new Date('2026-11-28T10:00:00.000Z')
const panel = { choose: () => {}, headingRef: { current: null } }
const section = (name: string) => document.querySelector<HTMLElement>(`section[aria-label="${name}"]`)

/** A drawing with no words and two questions, sent, and a revision that answers two of them and adopts the third. */
function answered() {
  const board = refundBoard()
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  const circle: Mark = { id: 'mark-circle1', createdAt: now.toISOString(), kind: 'ellipse', x: 0, y: 0, width: 20, height: 20 }
  store.dispatch({ type: 'markAdded', mark: circle })
  for (const id of ['note-aaaaaa', 'note-bbbbbb'])
    store.dispatch({ type: 'noteAdded', kind: 'question', text: `Why ${id}?`, target: { type: 'board' }, id, now })
  const ids = [circle.id, 'note-aaaaaa', 'note-bbbbbb']
  store.dispatch({
    type: 'feedbackSent',
    sent: { feedbackId: 'feedback-aaaaaa', baseRevision: 1, at: now.toISOString(), items: ids.map((id) => ({ id, fingerprint: 'a' })) },
  })
  const next = clone(board)
  next.revision += 1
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
          <Review />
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
    const answers = within(section('Answers')!)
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
    const card = within(section('Answers')!)
      .getAllByRole('listitem')
      .find((li) => li.textContent?.startsWith('Circle'))!
    expect(within(card).getAllByText('Circle')).toHaveLength(1)
    expect(within(card).queryByText('You')).toBeNull()
    expect(within(card).getByRole('button', { name: 'Keep' })).toHaveAccessibleDescription('Circle')
  })
})

describe('the groups of the answers', () => {
  it('counts the answers that wait, and puts what was adopted in a group of its own under them', () => {
    answered()
    const answers = section('Answers')!
    const adopted = section('Adopted')!
    expect(within(answers).getByRole('button', { name: /^Answers/ })).toHaveTextContent('2')
    expect(within(adopted).getByRole('button', { name: /^Adopted/ })).toHaveTextContent('1')
    expect(within(answers).queryByText('Why note-bbbbbb?')).toBeNull()
    expect(within(adopted).getByRole('button', { name: 'Restore' })).toBeInTheDocument()
    expect(answers.compareDocumentPosition(adopted) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('drops Answers once the last one is settled, and keeps Adopted', () => {
    answered()
    for (let i = 0; i < 2; i++) fireEvent.click(within(section('Answers')!).getAllByRole('button', { name: 'Keep' })[0]!)
    expect(section('Answers')).toBeNull()
    expect(section('Adopted')).not.toBeNull()
  })
})

describe('the Review button while a note is written', () => {
  it('stays away while the words are typed, and comes once the focus has left the field', () => {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <ReviewButton />
          <PanelContext.Provider value={panel}>
            <Composer target={{ type: 'board' }} />
          </PanelContext.Provider>
          <button type="button">elsewhere</button>
        </Shellless>
      </AppStoreContext.Provider>,
    )
    const bar = () => screen.queryByRole('button', { name: 'Review' })
    const field = screen.getByRole('textbox', { name: 'Add a note' })
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'half a note' } })
    expect(bar()).toBeNull()
    act(() => screen.getByRole('button', { name: /^Add/ }).focus())
    expect(bar()).toBeNull()
    act(() => screen.getByRole('button', { name: 'elsewhere' }).focus())
    expect(bar()).not.toBeNull()
    expect(bar()!.className).not.toMatch(/small/)
    act(() => field.focus())
    expect(bar()).toBeNull()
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
