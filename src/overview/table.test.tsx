import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { OverviewPage } from './OverviewPage'
import { overviewMemory, showOverviewTab } from './memory'

function mount(): AppStoreApi {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board: refundBoard(), warnings: [], now: new Date('2026-11-28T10:00:00.000Z') })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <OverviewPage />
      </Shellless>
    </AppStoreContext.Provider>,
  )
  return store
}

const rows = () => screen.getAllByRole('option')
const tabStops = () => rows().filter((r) => r.tabIndex === 0)

describe('the Parts table', () => {
  beforeEach(() => {
    overviewMemory('').tab = 'parts'
  })

  it('has one tab stop for the whole table', () => {
    mount()
    expect(rows().length).toBeGreaterThan(1)
    expect(tabStops()).toHaveLength(1)
    expect(tabStops()[0]).toBe(rows()[0])
  })

  it('moves the tab stop with focus', () => {
    mount()
    const second = rows()[1]!
    act(() => second.focus())
    expect(tabStops()).toEqual([second])
  })

  it('moves focus and selection with the arrow keys and J and K', () => {
    const app = mount()
    const [first, second, third] = rows() as [HTMLElement, HTMLElement, HTMLElement]
    act(() => first.focus())
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(second).toHaveFocus()
    expect(app.store.getState().selection).toEqual({ type: 'component', id: second.dataset.id })
    fireEvent.keyDown(second, { key: 'j' })
    expect(third).toHaveFocus()
    fireEvent.keyDown(third, { key: 'k' })
    expect(second).toHaveFocus()
    expect(tabStops()).toEqual([second])
  })

  it('marks the selected row with aria-selected, and only that row', () => {
    const app = mount()
    expect(rows().filter((r) => r.getAttribute('aria-selected') === 'true')).toHaveLength(0)
    const target = rows()[2]!
    fireEvent.click(target)
    expect(app.store.getState().selection).toEqual({ type: 'component', id: target.dataset.id })
    expect(rows().filter((r) => r.getAttribute('aria-selected') === 'true')).toEqual([target])
    act(() => app.dispatch({ type: 'select', selection: undefined }))
    expect(rows().filter((r) => r.getAttribute('aria-selected') === 'true')).toHaveLength(0)
  })

  it('switches tabs from the tab commands (keys 1, 2, 3) and gives the page the focus', () => {
    mount()
    const page = screen.getByTestId('overview')
    const first = rows()[0]!
    act(() => first.focus())
    act(() => showOverviewTab('', 'connections'))
    expect(screen.getByRole('tab', { name: /^Connections/ })).toHaveAttribute('aria-selected', 'true')
    expect(page).toHaveFocus()
    act(() => showOverviewTab('', 'parts'))
    expect(screen.getByRole('tab', { name: /^Parts/ })).toHaveAttribute('aria-selected', 'true')
    expect(within(page).getAllByRole('listbox').length).toBeGreaterThan(0)
  })

  it('gives each group its own listbox, named by the group', () => {
    mount()
    for (const list of screen.getAllByRole('listbox')) expect(list).toHaveAccessibleName()
  })
})
