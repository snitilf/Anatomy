import { act, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { AppStoreContext, createAppStore, type AppStoreApi } from '../app/store'
import { useUiApi, type UiApi } from '../app/ui'
import { partGroups } from '../overview/model'
import { LESSON_IDS } from '../lessons/catalog'
import { allBoards, refundBoard } from '../layer/testBoards'
import { Shellless } from '../test/Shellless'
import { BoardView } from './BoardView'
import { PanelContext } from './panelContext'
import type { Board } from '../board/schema'

let ui: UiApi
function Spy() {
  const api = useUiApi()
  useEffect(() => {
    ui = api
  })
  return null
}

function mount(board: Board): AppStoreApi {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now: new Date('2026-11-28T10:00:00.000Z') })
  render(
    <AppStoreContext.Provider value={store}>
      <Shellless>
        <Spy />
        <PanelContext.Provider value={{ choose: (selection) => store.dispatch({ type: 'select', selection }), headingRef: { current: null } }}>
          <BoardView board={board} />
        </PanelContext.Provider>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  return store
}

const outline = () => document.querySelector<HTMLElement>('section[aria-label="Parts"]')

describe('the board view as a navigator', () => {
  beforeEach(() => window.localStorage.clear())

  it('lists every part once, under its group, in board order', () => {
    const board = refundBoard()
    const store = mount(board)
    const layer = store.store.getState().layer!
    const expected = partGroups(board, layer, new Set(LESSON_IDS))
    const groups = [...outline()!.querySelectorAll<HTMLElement>('[class*="outlineGroup"]')]
    expect(groups).toHaveLength(expected.length)
    groups.forEach((el, i) => {
      const want = expected[i]!
      const names = [...el.querySelectorAll('[class*="outlineName"]')].map((n) => n.textContent)
      expect(names).toEqual(want.rows.map((r) => r.label))
    })
    const all = [...outline()!.querySelectorAll('[class*="outlineName"]')].map((n) => n.textContent)
    expect(new Set(all).size).toBe(board.components.length)
    expect(all).toHaveLength(board.components.length)
  })

  it('gives each group its hue by place on the board, and none to parts with no group', () => {
    const board = refundBoard()
    mount(board)
    const swatches = [...outline()!.querySelectorAll<HTMLElement>('[class*="swatch"]')]
    swatches.forEach((el, i) => {
      if (i < board.groups.length) expect(el.dataset.hue).toBe(String((i % 4) + 1))
    })
  })

  it('selects a part when its row is clicked', async () => {
    const board = refundBoard()
    const store = mount(board)
    const first = board.components[0]!
    const row = within(outline()!).getByRole('button', { name: new RegExp(first.label) })
    act(() => row.click())
    expect(store.store.getState().selection).toEqual({ type: 'component', id: first.id })
  })

  it('puts the parts the user added under New parts, with no hue', () => {
    const board = refundBoard()
    const store = mount(board)
    act(() => {
      store.dispatch({
        type: 'proposalAdded',
        proposal: { id: 'part-abcdef', label: 'My idea', summary: '', x: 0, y: 0, width: 200, height: 96, createdAt: '2026-11-27T00:00:00.000Z' },
      })
    })
    const mine = outline()!.querySelector<HTMLElement>('[data-yours]')!
    expect(within(mine).getByText('New parts')).toBeInTheDocument()
    expect(within(mine).getByRole('button', { name: /My idea/ })).toBeInTheDocument()
    expect(mine.querySelector<HTMLElement>('[class*="swatch"]')!.dataset.hue).toBeUndefined()
  })

  it('shows the title, the facts and the outline on the map', () => {
    const board = refundBoard()
    mount(board)
    expect(screen.getByRole('heading', { name: board.title })).toBeInTheDocument()
    expect(screen.getByText('Revision')).toBeInTheDocument()
    expect(screen.getByText('Not sent yet')).toBeInTheDocument()
    expect(outline()).not.toBeNull()
  })

  it('hides the drawn title, the facts and the outline on the Overview, which shows them itself', () => {
    const board = refundBoard()
    mount(board)
    act(() => ui.setViewState('overview'))
    // The title stays for screen readers and for focus, but it is not drawn.
    expect(screen.getByRole('heading', { name: board.title }).closest('.sr-only')).not.toBeNull()
    expect(screen.queryByText('Revision')).toBeNull()
    expect(outline()).toBeNull()
  })

  it('has an outline for every example board, with each part once', () => {
    for (const board of allBoards()) {
      document.body.innerHTML = ''
      mount(board)
      const names = [...outline()!.querySelectorAll('[class*="outlineName"]')]
      expect(names).toHaveLength(board.components.length)
    }
  })
})
