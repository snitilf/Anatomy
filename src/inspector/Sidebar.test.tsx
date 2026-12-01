import { act, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { useUiApi, type UiApi } from '../app/ui'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { Sidebar } from './Sidebar'
import type { Mark } from '../layer/model'

const real = window.matchMedia
const layout = (mid: boolean) => {
  window.matchMedia = ((query: string) => ({
    matches: mid && query === '(760px < width < 1100px)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia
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

  it('does not open for a selection while a walkthrough plays', () => {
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
    expect(document.querySelector('aside[data-drawer]')).not.toHaveAttribute('data-open')
  })

  it('is the docked sidebar when wide: nothing while closed, and no drawer marks when open', () => {
    layout(false)
    mount()
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).not.toHaveAttribute('data-drawer')
    act(() => ui.setSidebarOpen(false))
    expect(screen.queryByRole('complementary', { name: 'Sidebar' })).toBeNull()
  })

  it('is live on the Overview when wide', () => {
    layout(false)
    mount()
    act(() => ui.setViewState('overview'))
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).not.toHaveAttribute('inert')
    act(() => ui.setViewState('map'))
    expect(screen.getByRole('complementary', { name: 'Sidebar' })).not.toHaveAttribute('inert')
  })

  it('keeps the drawer open and live over the Overview at mid width', () => {
    layout(true)
    mount()
    act(() => ui.setSidebarOpen(true))
    act(() => ui.setViewState('overview'))
    const aside = document.querySelector('aside[data-drawer]')!
    expect(aside).toHaveAttribute('data-open')
    expect(aside).not.toHaveAttribute('inert')
  })
})

describe('the Note field of a mark', () => {
  const mark: Mark = { id: 'mark-notefocus', kind: 'sticky', createdAt: '2026-11-28T10:00:00.000Z', x: 0, y: 0, width: 160, height: 96, text: 'Who owns this?' }
  afterEach(() => {
    window.matchMedia = real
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
