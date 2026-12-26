import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { putBackInHand, takeInHand } from '../app/inHand'
import { openBoardNotes } from '../test/boardNotes'
import { AppStoreContext, createAppStore } from '../app/store'
import type { Selection } from '../app/state'
import { createUi, sidebarShown, useUiApi, type UiApi } from '../app/ui'
import { MID } from '../app/useMid'
import { Sidebar } from '../inspector/Sidebar'
import { refundBoard } from '../test/testBoards'
import { stubMatchMedia } from '../test/matchMedia'
import { Shellless } from '../test/Shellless'
import { clearSelection, closeNotes } from '../app/stepBack'
import { ESCAPE } from './escape'
import { COMMANDS } from './list'

const realMatchMedia = window.matchMedia
const now = new Date('2026-01-01T00:00:00.000Z')
const part = refundBoard().components[0]!.id

const midWidth = () => {
  window.matchMedia = stubMatchMedia((query) => query === MID).matchMedia
}

beforeEach(() => {
  window.localStorage.clear()
  openBoardNotes()
})
afterEach(() => {
  window.matchMedia = realMatchMedia
})

describe('the order in which Escape is taken', () => {
  it('is the Back of the Overview, the tool, the walkthrough, the selection, Notes, then the drawer', () => {
    expect(ESCAPE.map((c) => c.id)).toEqual(['overview.back', 'tool.cancel', 'walkthrough.close', 'goto.board', 'notes.close', 'sidebar.close'])
    expect(COMMANDS.filter((c) => ESCAPE.includes(c))).toEqual(ESCAPE)
  })

  it('leaves the key to no other command', () => {
    expect(COMMANDS.filter((c) => c.keys?.includes('Escape')).map((c) => c.id)).toEqual(ESCAPE.map((c) => c.id))
  })
})

describe('clearing the selection', () => {
  it('is offered where the map is drawn, or where the sidebar describes it', () => {
    const command = ESCAPE.find((c) => c.id === 'goto.board')!
    const ui = createUi()
    const visible = () => command.visible!({ state: { board: refundBoard() }, ui: ui.store.getState() } as never)
    ui.setViewState('overview')
    ui.setSidebarOpen(false)
    expect(visible()).toBe(false)
    ui.setSidebarOpen(true)
    expect(visible()).toBe(true)
    ui.setSidebarOpen(false)
    ui.setViewState('map')
    expect(visible()).toBe(true)
  })

  it('stays in Notes, with the focus on its heading', async () => {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
    store.dispatch({ type: 'noteAdded', kind: 'question', text: 'why this part', target: { type: 'component', id: part }, id: 'note-rrrrrr', now })
    let ui: UiApi | undefined
    function Grab() {
      ui = useUiApi()
      return null
    }
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless shell={{ toBoard: () => clearSelection(store.dispatch, ui!) }}>
          <Grab />
          <Sidebar />
        </Shellless>
      </AppStoreContext.Provider>,
    )
    // As after a press on a row of Notes: something is selected, and Notes is in front.
    act(() => store.dispatch({ type: 'select', selection: { type: 'component', id: part } }))
    act(() => ui!.setTab('notes'))
    const heading = await screen.findByRole('heading', { level: 2, name: 'Notes' })
    const inside = screen.getByRole('button', { name: 'Close notes' })
    act(() => inside.focus())
    await act(async () => fireEvent.keyDown(inside, { key: 'Escape' }))
    expect(store.store.getState().selection).toEqual({ type: 'board' })
    expect(ui!.store.getState().tab).toBe('notes')
    expect(heading).toHaveFocus()
  })
})

describe('the drawer at mid width', () => {
  beforeEach(midWidth)
  const cleared = (ui: ReturnType<typeof createUi>) => {
    const dispatch = vi.fn()
    clearSelection(dispatch, ui)
    expect(dispatch).toHaveBeenCalledWith({ type: 'select', selection: { type: 'board' } })
    return ui.store.getState().drawer
  }

  it('that opened by itself goes with the selection', () => {
    const ui = createUi()
    ui.openByItself()
    expect(cleared(ui)).toBe(false)
  })

  it('that the user opened stays, also after a part is picked in it', () => {
    const ui = createUi()
    ui.toggleSidebar()
    ui.setSidebarOpen(true)
    expect(cleared(ui)).toBe(true)
  })

  it('stays while Notes is in it, and goes when Notes closes with nothing picked', () => {
    const ui = createUi()
    ui.setTab('notes')
    ui.setSidebarOpen(true)
    expect(cleared(ui)).toBe(true)
    closeNotes(ui, { type: 'board' })
    expect(ui.store.getState()).toMatchObject({ tab: 'details', drawer: false })
  })

  it('that the user opened stays when Notes closes', () => {
    const ui = createUi()
    ui.toggleSidebar()
    ui.setTab('notes')
    closeNotes(ui, undefined)
    expect(ui.store.getState().drawer).toBe(true)
  })

  it('that opened for Notes stays when it closes onto a selection', () => {
    const ui = createUi()
    ui.setTab('notes')
    ui.setSidebarOpen(true)
    closeNotes(ui, { type: 'component', id: part })
    expect(ui.store.getState().drawer).toBe(true)
  })
})

describe('the thing in hand', () => {
  it('is put back until it is let go, and then Escape is free', () => {
    const cancel = vi.fn()
    expect(putBackInHand()).toBe(false)
    const release = takeInHand(cancel)
    expect(putBackInHand()).toBe(true)
    expect(putBackInHand()).toBe(true)
    release()
    expect(putBackInHand()).toBe(false)
    expect(cancel).toHaveBeenCalledTimes(2)
  })

  it('that is let go as it is put back still takes the key', () => {
    const release = takeInHand(() => release())
    expect(putBackInHand()).toBe(true)
    expect(putBackInHand()).toBe(false)
  })
})

describe('Escape in a note field', () => {
  let made = 0

  /** A board with one note, whose field is open. */
  function editing() {
    const store = createAppStore()
    store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now })
    store.dispatch({ type: 'noteAdded', kind: 'note', text: 'first words', target: { type: 'board' }, id: `note-aaaaa${++made}`, now })
    render(
      <AppStoreContext.Provider value={store}>
        <Shellless>
          <Sidebar />
        </Shellless>
      </AppStoreContext.Provider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit note' }))
    const field = screen.getByRole('textbox', { name: 'Edit note' })
    act(() => field.focus())
    return { field, notes: () => store.store.getState().layer!.notes.map((n) => n.text) }
  }
  const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

  it('has the caret after the words', () => {
    const { field } = editing()
    expect(field).toHaveProperty('selectionStart', 'first words'.length)
  })

  it('closes the field when the words are unchanged', () => {
    const { field } = editing()
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('textbox', { name: 'Edit note' })).not.toBeInTheDocument()
  })

  it('leaves changed words in the field, and focus on the panel heading', () => {
    const { field, notes } = editing()
    type(field, 'typed words')
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.getByRole('textbox', { name: 'Edit note' })).toHaveValue('typed words')
    expect(document.activeElement).toHaveAttribute('tabindex', '-1')
    expect(document.activeElement?.tagName).toBe('H2')
    expect(notes()).toEqual(['first words'])
  })

  it('belongs to the input method while it composes, as Cmd+Enter does', () => {
    const { field, notes } = editing()
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    expect(field).toHaveFocus()
    type(field, 'typed words')
    fireEvent.keyDown(field, { key: 'Enter', metaKey: true, isComposing: true })
    fireEvent.keyDown(field, { key: 'Escape', keyCode: 229 })
    expect(field).toHaveFocus()
    expect(notes()).toEqual(['first words'])
  })

  it('is the same for the field at the foot of the panel', () => {
    editing()
    const composer = screen.getByRole('textbox', { name: /^Add a/ })
    act(() => composer.focus())
    fireEvent.keyDown(composer, { key: 'Escape', isComposing: true })
    expect(composer).toHaveFocus()
    fireEvent.keyDown(composer, { key: 'Escape' })
    expect(document.activeElement?.tagName).toBe('H2')
  })
})

describe('a panel that opened by itself, when wide', () => {
  const state = (ui: UiApi, selection: Selection = { type: 'board' }) => ({ state: { board: refundBoard(), selection }, ui: ui.store.getState() }) as never
  const on = (id: string, ui: UiApi, selection?: Selection) => ESCAPE.find((c) => c.id === id)!.enabled!(state(ui, selection))
  const made = () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, groups: {} }))
    const ui = createUi()
    ui.setViewState('map')
    return ui
  }
  const words = () => (document.body.innerHTML = '<aside id="sidebar"><form data-draft-field="words"></form></aside>')
  afterEach(() => (document.body.innerHTML = ''))

  it('goes with the selection, also under the Hand, and a panel of the user stays', () => {
    for (const tool of ['select', 'hand'] as const) {
      const ui = made()
      ui.setTool(tool)
      ui.openByItself()
      clearSelection(vi.fn(), ui)
      expect(sidebarShown(ui.store.getState(), false)).toBe(false)
      ui.setSidebarOpen(true)
      clearSelection(vi.fn(), ui)
      expect(sidebarShown(ui.store.getState(), false)).toBe(true)
    }
  })

  it('takes Escape when nothing is chosen, and a panel of the user does not', () => {
    const ui = made()
    ui.openByItself()
    expect(on('sidebar.close', ui)).toBe(true)
    ui.setSidebarOpen(true)
    expect(on('sidebar.close', ui)).toBe(false)
  })

  it('is closed with the choice by one Escape under the Hand, and the next one leaves the Hand', () => {
    const ui = made()
    ui.setTool('hand')
    ui.openByItself()
    const thing: Selection = { type: 'component', id: part }
    expect(on('tool.cancel', ui, thing)).toBe(false)
    expect(on('tool.cancel', ui)).toBe(false)
    ui.closeByItself()
    expect(on('tool.cancel', ui)).toBe(true)
  })

  it('leaves the pen and the arrow first', () => {
    for (const tool of ['pen', 'arrow'] as const) {
      const ui = made()
      ui.setTool(tool)
      ui.openByItself()
      expect(on('tool.cancel', ui, { type: 'component', id: part })).toBe(true)
    }
  })

  it('gives Escape to the Hand again while words that are not saved hold the panel', () => {
    const ui = made()
    ui.setTool('hand')
    ui.openByItself()
    words()
    expect(on('sidebar.close', ui)).toBe(false)
    expect(on('tool.cancel', ui)).toBe(true)
  })
})
