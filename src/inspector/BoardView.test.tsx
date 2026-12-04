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
import { unsentCount, previewFeedback } from '../feedback/build'
import type { Mark } from '../layer/model'
import { itemState } from '../status/state'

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

const EMPTY = 'Select a row to see it here.'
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

  it('gives each group its marker with the hue of its place on the board, and parts with no group their own form', () => {
    const board = refundBoard()
    mount(board)
    const markers = [...outline()!.querySelectorAll<HTMLElement>('[data-group-marker]')]
    expect(markers.length).toBeGreaterThanOrEqual(board.groups.length)
    markers.forEach((el, i) => {
      if (i < board.groups.length) {
        expect(el.dataset.form).toBe('group')
        expect(el.dataset.hue).toBe(String((i % 4) + 1))
      } else {
        expect(el.dataset.form).toBe('ungrouped')
        expect(el.dataset.hue).toBeUndefined()
      }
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
    const marker = mine.querySelector<HTMLElement>('[data-group-marker]')!
    expect(marker.dataset.form).toBe('yours')
    expect(marker.dataset.hue).toBeUndefined()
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

  it('leaves Start here, Scope and Yours to the Overview, and keeps the notes on the whole board, which only the sidebar edits', () => {
    const board = refundBoard()
    const store = mount(board)
    act(() =>
      store.dispatch({
        type: 'noteAdded',
        kind: 'note',
        text: 'About the board',
        target: { type: 'board' },
        id: 'note-aaaaaa',
        now: new Date('2026-11-28T10:00:00.000Z'),
      }),
    )
    const section = (name: string) => document.querySelector(`section[aria-label="${name}"]`)
    // On the map the sidebar has them all, so the Overview test below says something.
    for (const name of ['Start here', 'Scope', 'Yours', 'Notes']) expect(section(name), name).not.toBeNull()
    act(() => ui.setViewState('overview'))
    for (const name of ['Start here', 'Scope', 'Yours']) expect(section(name), name).toBeNull()
    expect(section('Notes')).toHaveTextContent('About the board')
    expect(screen.queryByText(EMPTY)).toBeNull()
  })

  it('keeps the Status key beside the Overview while the user has items, because the Overview shows their glyphs', () => {
    const board = refundBoard()
    const store = mount(board)
    act(() => ui.setViewState('overview'))
    expect(screen.queryByRole('button', { name: 'Status key' })).toBeNull()
    act(() =>
      store.dispatch({
        type: 'noteAdded',
        kind: 'note',
        text: 'About a part',
        target: { type: 'component', id: board.components[0]!.id },
        id: 'note-bbbbbb',
        now: new Date('2026-11-28T10:00:00.000Z'),
      }),
    )
    expect(screen.getByRole('button', { name: 'Status key' })).toBeInTheDocument()
  })

  it('says what the sidebar shows on the Overview when the board has no notes', () => {
    mount(refundBoard())
    act(() => ui.setViewState('overview'))
    expect(screen.getByText(EMPTY)).toBeInTheDocument()
  })

  it('has an outline for every example board, with each part once', () => {
    for (const board of allBoards()) {
      document.body.innerHTML = ''
      mount(board)
      const names = [...outline()!.querySelectorAll('[class*="outlineName"]')]
      expect(names).toHaveLength(board.components.length)
    }
  })

  describe('Yours and the marks that Send leaves out', () => {
    const now = new Date('2026-11-28T10:00:00.000Z')
    const loose = (id: string): Mark => ({ id, createdAt: now.toISOString(), kind: 'rect', x: -9000, y: -9000, width: 20, height: 20 })
    const addNote = (store: AppStoreApi, id: string, text: string) =>
      act(() => store.dispatch({ type: 'noteAdded', kind: 'note', text, target: { type: 'board' }, id, now }))
    const yoursRows = () => [...document.querySelectorAll<HTMLElement>('section[aria-label="Yours"] li')]

    it('keeps a left out mark last in the list, out of the count, with its own word and glyph', () => {
      const store = mount(refundBoard())
      addNote(store, 'note-aaaaaa', 'One')
      addNote(store, 'note-bbbbbb', 'Two')
      act(() => store.dispatch({ type: 'markAdded', mark: loose('mark-loose01') }))
      const rows = yoursRows()
      expect(rows).toHaveLength(3)
      const last = rows[2]!
      expect(last).toHaveTextContent('Left out')
      expect(last.querySelector('svg[data-state="skipped"]')).not.toBeNull()
      expect(last.querySelector('svg[data-state="unsent"]')).toBeNull()
      expect(document.querySelector('section[aria-label="Yours"]')).toHaveTextContent(/Yours\s*2/)
    })

    it('agrees with the Send count and the skipped marks, before a send and after one plus a new note', () => {
      for (const sentFirst of [false, true]) {
        document.body.innerHTML = ''
        const board = refundBoard()
        const store = mount(board)
        addNote(store, 'note-aaaaaa', 'One')
        act(() => store.dispatch({ type: 'markAdded', mark: loose('mark-loose01') }))
        act(() =>
          store.dispatch({
            type: 'markAdded',
            mark: { id: 'mark-blank01', createdAt: now.toISOString(), kind: 'sticky', x: -9000, y: -9000, width: 100, height: 100, text: '' },
          }),
        )
        act(() =>
          store.dispatch({
            type: 'markAdded',
            mark: {
              id: 'mark-free001',
              createdAt: now.toISOString(),
              kind: 'arrow',
              from: { type: 'point', x: -9000, y: -9000 },
              to: { type: 'point', x: -8000, y: -9000 },
            },
          }),
        )
        if (sentFirst) {
          act(() => store.dispatch({ type: 'feedbackSent', sent: previewFeedback(board, store.store.getState().layer!).sent }))
          addNote(store, 'note-bbbbbb', 'Two')
        }
        const layer = store.store.getState().layer!
        const draft = previewFeedback(board, layer)
        const rows = yoursRows()
        const counted = rows.filter((r) => !r.querySelector('svg[data-state="skipped"]'))
        const skippedIds = new Set(draft.skipped.map((s) => s.id))
        // Rule 1: with nothing sent, the Yours count is the Send count.
        if (!sentFirst) expect(counted).toHaveLength(unsentCount(draft))
        // Rule 2: every row that wears the Not sent ring is in the Send count.
        const fresh = new Set(draft.fresh)
        for (const entry of [
          ...layer.notes.map((item) => ({ type: 'note' as const, item })),
          ...layer.marks.map((item) => ({ type: 'mark' as const, item })),
        ]) {
          if (itemState(board, layer, entry, skippedIds) === 'unsent') expect(fresh.has(entry.item.id)).toBe(true)
        }
        // Rule 3: the rows in the skipped state are exactly the skipped marks.
        const left = layer.marks.filter((m) => itemState(board, layer, { type: 'mark', item: m }, skippedIds) === 'skipped').map((m) => m.id)
        expect(new Set(left)).toEqual(skippedIds)
        expect(rows.filter((r) => r.querySelector('svg[data-state="skipped"]'))).toHaveLength(skippedIds.size)
      }
    })
  })
})
