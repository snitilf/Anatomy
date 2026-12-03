import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { OverviewPage } from './OverviewPage'
import { overviewMemory, showOverviewTab } from './memory'

function mount(board = refundBoard()): AppStoreApi {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now: new Date('2026-11-28T10:00:00.000Z') })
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
    act(() => showOverviewTab(refundBoard().id, 'connections'))
    expect(screen.getByRole('tab', { name: /^Connections/ })).toHaveAttribute('aria-selected', 'true')
    expect(page).toHaveFocus()
    act(() => showOverviewTab(refundBoard().id, 'parts'))
    expect(screen.getByRole('tab', { name: /^Parts/ })).toHaveAttribute('aria-selected', 'true')
    expect(within(page).getAllByRole('listbox').length).toBeGreaterThan(0)
  })

  it('gives each group its own listbox, named by the group', () => {
    mount()
    for (const list of screen.getAllByRole('listbox')) expect(list).toHaveAccessibleName()
  })
})

describe('the Questions table', () => {
  it('selects only the row in use when two questions are about the same part', () => {
    const board = refundBoard()
    const about = board.components[0]!.id
    board.items.push(
      { id: 'same-part-1', kind: 'unknown', text: 'First question about the part', about },
      { id: 'same-part-2', kind: 'assumption', text: 'Second question about the part', about },
    )
    overviewMemory(board.id).tab = 'questions'
    const app = mount(board)
    const selected = () => rows().filter((r) => r.getAttribute('aria-selected') === 'true')
    const second = screen.getByRole('option', { name: /^Second question about the part/ })
    act(() => second.focus())
    fireEvent.click(second)
    expect(app.store.getState().selection).toEqual({ type: 'component', id: about })
    expect(selected()).toEqual([second])
    const first = screen.getByRole('option', { name: /^First question about the part/ })
    act(() => first.focus())
    fireEvent.click(first)
    expect(selected()).toEqual([first])
  })
})

describe('the one filter of the three tabs', () => {
  beforeEach(() => {
    overviewMemory('').tab = 'parts'
  })

  const tabText = (name: RegExp) => screen.getByRole('tab', { name }).textContent ?? ''

  it('counts what each tab shows now, and keeps the text when the tab changes', () => {
    mount()
    expect(tabText(/^Connections/)).not.toMatch(/\b0$/)
    expect(tabText(/^Questions/)).not.toMatch(/\b0$/)
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzzz-nothing' } })
    for (const name of [/^Parts/, /^Connections/, /^Questions/]) expect(tabText(name)).toMatch(/0$/)
    expect(screen.getByText('No parts match "zzzz-nothing".')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /^Connections/ }))
    expect(screen.getByRole('searchbox')).toHaveValue('zzzz-nothing')
    expect(screen.getByText('No connections match "zzzz-nothing".')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /^Questions/ }))
    expect(screen.getByText('No questions match "zzzz-nothing".')).toBeInTheDocument()
  })
})
