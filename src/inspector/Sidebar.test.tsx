import { act, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import type { Selection } from '../app/state'
import { unsavedWords, useUiApi, type UiApi } from '../app/ui'
import { refundBoard } from '../test/testBoards'
import { stubMatchMedia } from '../test/matchMedia'
import { Shellless } from '../test/Shellless'
import { Sidebar } from './Sidebar'
import type { Mark } from '../layer/model'

const real = window.matchMedia
const layout = (mid: boolean) => {
  window.matchMedia = stubMatchMedia((query) => mid && query === '(width < 1100px)').matchMedia
}

let ui: UiApi
function Spy() {
  const api = useUiApi()
  useEffect(() => {
    ui = api
  })
  return null
}

function mount(): AppStoreApi {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now: new Date('2026-11-28T10:00:00.000Z') })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Spy />
        <Sidebar />
      </Shellless>
    </AppStoreContext.Provider>,
  )
  return store
}

describe('the sidebar at mid width', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => {
    window.matchMedia = real
  })

  it('stays in the page while closed, hidden from everything, and opens with the drawer', () => {
    layout(true)
    mount()
    const aside = document.querySelector('aside[data-drawer]')!
    expect(aside).not.toBeNull()
    expect(aside).not.toHaveAttribute('data-open')
    expect(aside).toHaveAttribute('inert')
    act(() => ui.setSidebarOpen(true))
    expect(aside).toHaveAttribute('data-open')
    expect(aside).not.toHaveAttribute('inert')
  })

  it('opens for a selected part, but not for the board', () => {
    layout(true)
    const store = mount()
    const part = refundBoard().components[0]!.id
    act(() => {
      store.dispatch({ type: 'select', selection: { type: 'board' } })
    })
    expect(document.querySelector('aside[data-drawer]')).not.toHaveAttribute('data-open')
    act(() => {
      store.dispatch({ type: 'select', selection: { type: 'component', id: part } })
    })
    expect(document.querySelector('aside[data-drawer]')).toHaveAttribute('data-open')
  })

  it('opens for a part chosen while a walkthrough plays, which that puts aside', () => {
    layout(true)
    const store = mount()
    const board = refundBoard()
    const scenario = board.scenarios[0]!
    act(() => {
      store.dispatch({ type: 'walkthroughStarted', id: scenario.id })
    })
    act(() => {
      store.dispatch({ type: 'select', selection: { type: 'component', id: board.components[0]!.id } })
    })
    expect(document.querySelector('aside[data-drawer]')).toHaveAttribute('data-open')
  })

  it('opens by itself for a chosen part when wide too, and saves nothing', () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, groups: {} }))
    layout(false)
    const store = mount()
    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
    act(() => {
      store.dispatch({ type: 'select', selection: { type: 'component', id: refundBoard().components[0]!.id } })
    })
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).toBeInTheDocument()
    expect(ui.store.getState()).toMatchObject({ byItself: true, sidebar: { open: false } })
  })

  it('does not open for a drawing that Undo brings back', () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, groups: {} }))
    layout(false)
    const store = mount()
    act(() => {
      store.dispatch({
        type: 'markAdded',
        mark: { id: 'mark-undone', kind: 'ellipse', createdAt: '2026-11-28T10:00:00.000Z', x: 0, y: 0, width: 90, height: 60 },
      })
    })
    act(() => {
      store.dispatch({ type: 'markDeleted', id: 'mark-undone' })
    })
    act(() => {
      store.dispatch({ type: 'undo' })
    })
    expect(store.store.getState().selection).toEqual({ type: 'mark', id: 'mark-undone' })
    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
  })

  it('is the docked sidebar when wide: nothing while closed, and no drawer marks when open', () => {
    layout(false)
    mount()
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).not.toHaveAttribute('data-drawer')
    act(() => ui.setSidebarOpen(false))
    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
  })

  it('is shut when the Overview comes to the front, live once it is opened there, and the Map keeps its own choice', () => {
    layout(false)
    mount()
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).toBeInTheDocument()
    act(() => ui.setViewState('overview'))
    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
    act(() => ui.setSidebarOpen(true))
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).not.toHaveAttribute('inert')
    act(() => ui.setViewState('map'))
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).not.toHaveAttribute('inert')
    act(() => ui.setViewState('overview'))
    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
  })

  it('closes the drawer when the Overview comes to the front, and is live over it once it is opened there', () => {
    layout(true)
    mount()
    act(() => ui.setSidebarOpen(true))
    act(() => ui.setViewState('overview'))
    expect(document.querySelector('aside[data-drawer]')).not.toHaveAttribute('data-open')
    act(() => ui.setSidebarOpen(true))
    const aside = document.querySelector('aside[data-drawer]')!
    expect(aside).toHaveAttribute('data-open')
    expect(aside).not.toHaveAttribute('inert')
  })
})

describe('the Note field of a mark', () => {
  const mark: Mark = { id: 'mark-notefocus', kind: 'ellipse', createdAt: '2026-11-28T10:00:00.000Z', x: 0, y: 0, width: 160, height: 96 }
  afterEach(() => {
    window.matchMedia = real
  })

  it('holds a panel that opened by itself for the words of a drawing that are not saved', () => {
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, groups: {} }))
    layout(false)
    const store = mount()
    const choose = (selection: Selection) =>
      act(() => {
        store.dispatch({ type: 'select', selection })
      })
    act(() => {
      store.dispatch({ type: 'markAdded', mark })
    })
    choose({ type: 'board' })
    choose({ type: 'mark', id: mark.id })
    const field = () => screen.getByRole('textbox', { name: 'Note' })
    expect(unsavedWords()).toBe(false)
    fireEvent.change(field(), { target: { value: 'half a note' } })
    // The field goes without the blur that saves it, and comes back with the words.
    choose({ type: 'board' })
    choose({ type: 'mark', id: mark.id })
    expect(field()).toHaveValue('half a note')
    act(() => ui.closeByItself())
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).toBeInTheDocument()
    fireEvent.blur(field())
    expect(unsavedWords()).toBe(false)
  })

  it('takes focus when the note is asked for, and not on mount', () => {
    layout(false)
    const store = mount()
    act(() => {
      store.dispatch({ type: 'markAdded', mark })
      store.dispatch({ type: 'select', selection: { type: 'mark', id: mark.id } })
    })
    const field = screen.getByRole('textbox', { name: 'Note' })
    expect(field).not.toHaveFocus()
    act(() => ui.askComposer())
    expect(field).toHaveFocus()
  })
})
