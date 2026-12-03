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

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-row]')]
const tabStops = () => rows().filter((r) => r.tabIndex === 0)
const open = () => rows().filter((r) => r.getAttribute('aria-expanded') === 'true')
const lit = () => document.querySelector<HTMLElement>('nav [aria-current="true"][data-rail]')?.dataset.rail

describe('the Overview as one document', () => {
  beforeEach(() => {
    overviewMemory('').tab = 'parts'
  })

  it('is one page with a heading for each section and no tabs', () => {
    mount()
    const page = screen.getByTestId('overview')
    expect(within(page).queryByRole('tablist')).toBeNull()
    expect(within(page).queryByRole('tab')).toBeNull()
    for (const name of [/^Parts/, /^Connections/]) expect(within(page).getByRole('heading', { level: 2, name })).toBeInTheDocument()
    expect(within(page).getByRole('heading', { level: 1 })).toHaveTextContent(refundBoard().title)
  })

  it('lists the sections in the left list, with the counts', () => {
    mount()
    const nav = screen.getByRole('navigation', { name: 'Overview' })
    const parts = within(nav).getByRole('button', { name: /^Parts/ })
    expect(parts).toHaveTextContent(String(refundBoard().components.length))
  })

  it('has one tab stop for all the rows, and moves it with focus', () => {
    mount()
    expect(rows().length).toBeGreaterThan(1)
    expect(tabStops()).toHaveLength(1)
    expect(tabStops()[0]).toBe(rows()[0])
    const second = rows()[1]!
    act(() => second.focus())
    expect(tabStops()).toEqual([second])
  })

  it('moves focus with the arrow keys and J and K, and picks nothing', () => {
    const app = mount()
    const [first, second, third] = rows() as [HTMLElement, HTMLElement, HTMLElement]
    act(() => first.focus())
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(second).toHaveFocus()
    fireEvent.keyDown(second, { key: 'j' })
    expect(third).toHaveFocus()
    fireEvent.keyDown(third, { key: 'k' })
    expect(second).toHaveFocus()
    expect(tabStops()).toEqual([second])
    expect(app.store.getState().selection).toBeUndefined()
    expect(open()).toHaveLength(0)
  })

  it('opens a row in place on a click, selects its target, and closes it on the next click', () => {
    const app = mount()
    const target = rows()[2]!
    fireEvent.click(target)
    expect(app.store.getState().selection).toEqual({ type: 'component', id: target.dataset.id })
    expect(open()).toEqual([target])
    expect(document.querySelector('[data-detail]')).not.toBeNull()
    fireEvent.click(target)
    expect(open()).toHaveLength(0)
    expect(app.store.getState().selection).toBeUndefined()
  })

  it('follows a selection made somewhere else, and clears with it', () => {
    const app = mount()
    const target = rows()[1]!
    act(() => app.dispatch({ type: 'select', selection: { type: 'component', id: target.dataset.id! } }))
    expect(open()).toEqual([target])
    act(() => app.dispatch({ type: 'select', selection: undefined }))
    expect(open()).toHaveLength(0)
  })

  it('opens only the row in use when two questions are about the same part', () => {
    const board = refundBoard()
    const about = board.components[0]!.id
    board.items.push(
      { id: 'same-part-1', kind: 'unknown', text: 'First question about the part', about },
      { id: 'same-part-2', kind: 'assumption', text: 'Second question about the part', about },
    )
    const app = mount(board)
    const second = screen.getByRole('button', { name: /^Second question about the part/ })
    act(() => second.focus())
    fireEvent.click(second)
    expect(app.store.getState().selection).toEqual({ type: 'component', id: about })
    expect(open()).toEqual([second])
    const first = screen.getByRole('button', { name: /^First question about the part/ })
    act(() => first.focus())
    fireEvent.click(first)
    expect(open()).toEqual([first])
  })

  it('goes to a section from the list commands (keys 1 to 4) and gives the page the focus', () => {
    mount()
    const page = screen.getByTestId('overview')
    act(() => rows()[0]!.focus())
    act(() => showOverviewTab(refundBoard().id, 'connections'))
    expect(lit()).toBe('connections')
    expect(page).toHaveFocus()
    act(() => showOverviewTab(refundBoard().id, 'parts'))
    expect(lit()).toBe('parts')
  })

  it('names every group of rows', () => {
    mount()
    for (const list of document.querySelectorAll('[data-row]')) expect(list.closest('ul')).toHaveAttribute('aria-label')
  })
})

describe('the one filter of the whole page', () => {
  it('counts what each section shows now, keeps the text, and says once when nothing matches', () => {
    mount()
    const nav = () => screen.getByRole('navigation', { name: 'Overview' })
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zzzz-nothing' } })
    expect(screen.getAllByText('Nothing matches "zzzz-nothing".')).toHaveLength(1)
    expect(within(nav()).getByRole('button', { name: /^Parts/ })).toBeDisabled()
    expect(screen.getByRole('searchbox')).toHaveValue('zzzz-nothing')
    fireEvent.click(screen.getByRole('button', { name: 'Clear filter' }))
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(within(nav()).getByRole('button', { name: /^Parts/ })).toBeEnabled()
  })

  it('narrows parts, connections and questions with the one text', () => {
    mount()
    const before = rows().length
    const first = rows()[0]!
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: first.querySelector('[data-name]')!.textContent! } })
    expect(rows().length).toBeLessThan(before)
    expect(rows()).toContain(first)
  })
})
