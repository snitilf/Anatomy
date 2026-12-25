import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useEffect } from 'react'
import { toast as sonner } from 'sonner'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import { AppToaster } from '../app/AppToaster'
import { useUiApi, type UiApi } from '../app/ui'
import { buildFeedback } from '../feedback/build'
import type { Target } from '../layer/model'
import { clone, refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { Sidebar } from './Sidebar'

const now = new Date('2026-11-28T10:00:00.000Z')
const board = refundBoard()
const IDS = ['note-aaaaaa', 'note-bbbbbb', 'note-cccccc']

/** The panel on the page of the notes, with three questions that the agent answered. */
async function answered(target: Target = { type: 'board' }) {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  for (const id of IDS) store.dispatch({ type: 'noteAdded', kind: 'question', text: `Why ${id}?`, target, id, now })
  store.dispatch({ type: 'feedbackSent', sent: buildFeedback(board, store.store.getState().layer!, { id: 'feedback-aaaaaa', now }).sent })
  const next = clone(board)
  next.revision += 1
  next.responses = {
    respondsTo: 'feedback-aaaaaa',
    items: IDS.map((feedbackId) => ({ feedbackId, status: 'answered' as const, text: 'Because.', changed: [] })),
  }
  store.dispatch({ type: 'boardOpened', board: next, warnings: [], previous: board, now })
  let ui: UiApi | undefined
  function Ui() {
    const api = useUiApi()
    useEffect(() => void (ui = api), [api])
    return null
  }
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Ui />
        <Sidebar />
        <AppToaster />
      </Shellless>
    </AppStoreContext.Provider>,
  )
  act(() => ui!.setTab('notes'))
  await screen.findByRole('heading', { name: 'Notes' })
  return { ...store, layer: () => store.store.getState().layer! }
}

const front = (name: string) => screen.getAllByRole('button', { name })[0]!
const waiting = () => within(document.querySelector<HTMLElement>('section[aria-label="New answers"]')!).getAllByRole('button', { name: 'Keep' })
/** What a mouse does: a press counts up while the pointer stands still, whatever is under it by then. */
const press = (name: string, count = 1) => {
  const button = front(name)
  // The browser says what the pointer is on, also when the page changed and the pointer did not.
  fireEvent.pointerOver(button, { clientX: 8, clientY: 8 })
  fireEvent.mouseDown(button, { detail: count })
  fireEvent.click(button, { detail: count })
}
/** The toasts that are not on their way out. */
const toasts = () => [...document.querySelectorAll<HTMLElement>('[data-sonner-toast]:not([data-removed="true"])')]
const undo = () => {
  expect(toasts()).toHaveLength(1)
  fireEvent.click(within(toasts()[0]!).getByRole('button', { name: 'Undo' }))
}

beforeEach(() => {
  sonner.dismiss()
  window.localStorage.clear()
  document.documentElement.removeAttribute('data-still')
})

describe('one press settles one answer', () => {
  it.each(['Keep', 'Dismiss'])('a double press on %s leaves the card that came up under the pointer', async (name) => {
    const { layer } = await answered()
    press(name)
    const one = layer()
    press(name, 2)
    press(name, 3)
    expect(layer()).toBe(one)
    expect(waiting()).toHaveLength(2)
    // The card that came up does not light as if it was pointed at, until the pointer moves.
    await waitFor(() => expect(document.documentElement).toHaveAttribute('data-still'))
    // A new press counts from one again, with no wait.
    press(name)
    expect(waiting()).toHaveLength(1)
  })

  it('a key settles as fast as it is pressed', async () => {
    await answered()
    press('Keep', 0)
    press('Keep', 0)
    expect(waiting()).toHaveLength(1)
  })

  it('a double press on something that changes nothing acts twice, as it does everywhere', async () => {
    await answered()
    const title = screen.getByRole('button', { name: /^New answers/ })
    fireEvent.click(title, { detail: 1 })
    expect(title).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(title, { detail: 2 })
    expect(title).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('the way back from an answer', () => {
  it.each([
    ['Keep', 'Answer kept'],
    ['Dismiss', 'Answer dismissed'],
  ])('%s says so, and Undo brings back exactly what was there', async (name, message) => {
    const { layer } = await answered()
    const before = layer()
    press(name)
    expect(await screen.findByText(message)).toBeInTheDocument()
    undo()
    expect(layer()).toEqual(before)
    expect(waiting()).toHaveLength(3)
  })

  it('has one toast after two answers, and each step back is one answer', async () => {
    const { layer, dispatch } = await answered()
    const before = layer()
    press('Keep')
    await screen.findByText('Answer kept')
    const one = layer()
    press('Dismiss')
    await screen.findByText('Answer dismissed')
    await waitFor(() => expect(toasts()).toHaveLength(1))
    undo()
    expect(layer()).toEqual(one)
    act(() => dispatch({ type: 'undo' }))
    expect(layer()).toEqual(before)
  })

  it('is there for an answer that is dismissed on the page of its part', async () => {
    const target: Target = { type: 'component', id: board.components[0]!.id }
    const { layer, dispatch } = await answered(target)
    const before = layer()
    act(() => dispatch({ type: 'select', selection: target, alone: true }))
    press('Dismiss')
    expect(await screen.findByText('Answer dismissed')).toBeInTheDocument()
    undo()
    expect(layer()).toEqual(before)
  })
})
