import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import { AppToaster } from '../app/AppToaster'
import { useUiApi, type UiApi } from '../app/ui'
import type { Board } from '../board/schema'
import { openBoardNotes } from '../test/boardNotes'
import { clone, refundBoard } from '../test/testBoards'
import { Shellless } from '../test/Shellless'
import { Sidebar } from './Sidebar'

const now = new Date('2026-01-01T00:00:00.000Z')
const board = refundBoard()
const [first, second] = [board.scenarios[0]!, board.scenarios[1]!]
const HALF = 'half a thought'

beforeEach(() => {
  window.localStorage.clear()
  openBoardNotes()
})

/** The panel with the first walkthrough at its first step. */
function playing() {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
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
  act(() => store.dispatch({ type: 'walkthroughStarted', id: first.id }))
  return { ...store, ui: ui! }
}
type Panel = ReturnType<typeof playing>

const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /^Add a note/ })
const write = (text: string) => {
  act(() => field().focus())
  fireEvent.change(field(), { target: { value: text } })
}
/** A press on Add with the mouse: the button has the focus as it leaves the page, and no blur says so. */
function pressAdd() {
  const add = screen.getByRole('button', { name: /^Add$/ })
  act(() => add.focus())
  fireEvent.click(add, { detail: 1 })
}

/** Where the field says the next note goes, and where a note that is added there lands. */
function lands({ store }: Panel, words = 'the next note') {
  const says = /on step (\d+)$/.exec(field().getAttribute('aria-label')!)?.[1]
  expect(field().placeholder).toBe(field().getAttribute('aria-label'))
  if (words !== field().value) write(words)
  pressAdd()
  const { target, text } = store.getState().layer!.notes.at(-1)!
  expect(text).toBe(words)
  return { says: says === undefined ? target.type : `step ${says}`, saved: target.type === 'step' ? `step ${target.step + 1}` : target.type }
}

const revised = (change: (next: Board) => void) => {
  const next = clone(board)
  next.revision += 1
  change(next)
  return next
}
const arrives = (next: Board) => (p: Panel) => p.dispatch({ type: 'boardOpened', board: next, previous: board, warnings: [], now })

/** Every way a walkthrough ends or is put aside, and what the field is about then. */
const WAYS: [string, (p: Panel) => void, string][] = [
  ['Escape, Done or the cross ends it', (p) => p.dispatch({ type: 'walkthroughStopped' }), 'board'],
  ['a part is chosen on the map', (p) => p.dispatch({ type: 'select', selection: { type: 'component', id: board.components[0]!.id } }), 'component'],
  [
    'the search leads to a part',
    (p) => p.dispatch({ type: 'select', selection: { type: 'component', id: board.components[0]!.id }, alone: true }),
    'component',
  ],
  ['the Overview is in front', (p) => (p.ui.setViewState('overview'), p.ui.setSidebarOpen(true)), 'board'],
  ['another walkthrough starts', (p) => p.dispatch({ type: 'walkthroughStarted', id: second.id }), 'step 1'],
  ['the next step comes', (p) => p.dispatch({ type: 'walkthroughNext' }), 'step 2'],
  ['a revision ends it', arrives(revised((next) => void (next.components[0]!.summary += ' Changed.'))), 'board'],
  ['a revision takes the step away', arrives(revised((next) => void next.scenarios[0]!.steps.shift())), 'board'],
]

describe('the note field, once a walkthrough ends or is put aside', () => {
  it.each(WAYS)('is about what the panel shows, after a note was added: %s', (_name, go, about) => {
    const p = playing()
    expect(lands(p, 'a first note')).toEqual({ says: 'step 1', saved: 'step 1' })
    act(() => go(p))
    expect(lands(p)).toEqual({ says: about, saved: about })
  })

  it.each(WAYS)('is about what the panel shows, with an empty field in use: %s', (_name, go, about) => {
    const p = playing()
    act(() => field().focus())
    act(() => go(p))
    expect(lands(p)).toEqual({ says: about, saved: about })
  })
})

describe('a note on the step that plays', () => {
  it('stands under a title with no number beside its count, and says its place only in the list of all notes', async () => {
    const p = playing()
    lands(p, 'a first note')
    const group = screen.getByRole('region', { name: 'Notes on this step' })
    expect(within(group).getByRole('button', { name: /^Notes on this step/ })).toHaveTextContent(/^Notes on this step1$/)
    expect(within(group).getByText('a first note')).toBeVisible()
    expect(group).not.toHaveTextContent(first.title)
    act(() => p.ui.setTab('notes'))
    expect(await screen.findByRole('button', { name: new RegExp(`^on ${first.title}, step 1`) })).toBeVisible()
  })
})

describe('half a note on a step', () => {
  it('stays in the field when the walkthrough ends, on its step, and says so', () => {
    const p = playing()
    write(HALF)
    act(() => field().blur())
    act(() => p.dispatch({ type: 'walkthroughStopped' }))
    expect(field()).toHaveValue(HALF)
    expect(screen.getByText(`On ${first.title}, step 1`)).toBeVisible()
    expect(lands(p, HALF)).toEqual({ says: 'step 1', saved: 'step 1' })
    // Its words are saved, so nothing holds the field on the step any more.
    expect(lands(p)).toEqual({ says: 'board', saved: 'board' })
  })

  it('stays on its step when a revision ends the walkthrough, also in a window without the focus', () => {
    const p = playing()
    write(HALF)
    act(() => field().blur())
    act(() => arrives(revised((next) => void (next.components[0]!.summary += ' Changed.')))(p))
    expect(field()).toHaveValue(HALF)
    expect(lands(p, HALF)).toEqual({ says: 'step 1', saved: 'step 1' })
  })

  it('lets go of the field once the user goes elsewhere, and is there again with its step', () => {
    const p = playing()
    write(HALF)
    act(() => p.dispatch({ type: 'walkthroughStopped' }))
    act(() => p.dispatch({ type: 'select', selection: { type: 'component', id: board.components[0]!.id } }))
    act(() => p.dispatch({ type: 'select', selection: { type: 'board' } }))
    expect(field()).toHaveValue('')
    expect(field()).toHaveAccessibleName('Add a note')
    act(() => p.dispatch({ type: 'walkthroughStarted', id: first.id }))
    expect(field()).toHaveValue(HALF)
  })

  it('goes from the field with a word about where it is when a revision takes the step away', async () => {
    const p = playing()
    write(HALF)
    act(() => arrives(revised((next) => void next.scenarios[0]!.steps.shift()))(p))
    expect(field()).toHaveValue('')
    expect(field()).toHaveAccessibleName('Add a note')
    expect(document.activeElement).toBe(field())
    expect(await screen.findByText(`${first.title}, step 1 was removed. Your words are in Notes.`)).toBeVisible()
  })
})
