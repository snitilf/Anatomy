import { act, render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Board } from '../board/schema'
import { anatomyBoard } from '../layer/testBoards'
import { groupRects } from '../layout/groupRects'
import type * as TileMap from '../layout/tileMap'
import { TILE_SIZES, tileRects } from '../layout/tileMap'
import { parsedBoard } from '../test/boards'
import { GroupMarker } from './GroupMarker'
import type { MarkerTarget } from './markerTarget'
import { AppStoreContext, createAppStore, type AppStoreApi } from './store'

// Counts the work of drawing a tile, to show what costs nothing.
vi.mock('../layout/tileMap', async (original) => {
  const real = await original<typeof TileMap>()
  return { ...real, tileRects: vi.fn(real.tileRects) }
})
const drawn = vi.mocked(tileRects)

const NOW = new Date('2026-12-03T10:00:00.000Z')

function open(board: Board): AppStoreApi {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now: NOW })
  return store
}

function mount(store: AppStoreApi, targets: readonly MarkerTarget[], size: 'list' | 'head' = 'list') {
  return render(
    <AppStoreContext.Provider value={store}>
      {targets.map((target, i) => (
        <GroupMarker key={i} target={target} size={size} />
      ))}
    </AppStoreContext.Provider>,
  )
}

const markers = (root: ParentNode = document) => [...root.querySelectorAll<HTMLElement>('[data-group-marker]')]
const cards = (marker: Element) => [...marker.querySelectorAll('svg > rect')].slice(1)

/** Sixty parts in twelve groups, the most a board has. */
function crowded(): Board {
  const groups = Array.from({ length: 12 }, (_, g) => ({ id: `group-${g}`, label: `Group ${g}` }))
  const components = Array.from({ length: 60 }, (_, i) => ({
    id: `part-${i}`,
    label: `Part ${i}`,
    summary: 'A part.',
    source: { kind: 'agent-explanation' as const },
    ...(i % 7 === 6 ? {} : { group: `group-${i % 12}` }),
  }))
  return parsedBoard({ groups, components, relationships: [] })
}

describe('the marker of a group', () => {
  beforeEach(() => {
    drawn.mockClear()
  })

  it.each([
    ['list', 22, 16],
    ['head', 28, 20],
  ] as const)('is a tiny map of the group, %s size', (size, w, h) => {
    const board = anatomyBoard()
    const group = board.groups[1]!
    mount(open(board), [{ form: 'group', id: group.id, hue: 2 }], size)
    const [marker] = markers()
    const svg = marker!.querySelector('svg')!
    expect(svg.getAttribute('width')).toBe(String(w))
    expect(svg.getAttribute('height')).toBe(String(h))
    expect(marker!.dataset.hue).toBe('2')
    expect(marker!.dataset.form).toBe('group')
    const want = tileRects(groupRects(board, { positions: {}, sizes: {} }).byGroup.get(group.id)!, TILE_SIZES[size]).rects
    expect(cards(marker!)).toHaveLength(want.length)
    cards(marker!).forEach((el, i) => {
      expect([el.getAttribute('x'), el.getAttribute('y'), el.getAttribute('width'), el.getAttribute('height')]).toEqual(
        [want[i]!.x, want[i]!.y, want[i]!.w, want[i]!.h].map(String),
      )
    })
  })

  it('is hidden from a screen reader, because its name stands beside it', () => {
    mount(open(anatomyBoard()), [{ form: 'group', id: anatomyBoard().groups[0]!.id, hue: 1 }])
    const [marker] = markers()
    expect(marker!.getAttribute('aria-hidden')).toBe('true')
    expect(marker!.querySelector('svg')!.getAttribute('focusable')).toBe('false')
    expect(marker!.textContent).toBe('')
  })

  it('has its own form for parts with no group: a broken line, no hue and no ground', () => {
    const board = anatomyBoard()
    mount(open(board), [{ form: 'ungrouped' }])
    const [marker] = markers()
    expect(marker!.dataset.form).toBe('ungrouped')
    expect(marker!.dataset.hue).toBeUndefined()
    const ground = marker!.querySelector('svg > rect')!
    expect(ground.getAttribute('class')).toMatch(/ground/)
    const rest = groupRects(board, { positions: {}, sizes: {} }).ungrouped
    expect(rest.length).toBeGreaterThan(0)
    expect(cards(marker!)).toHaveLength(tileRects(rest, TILE_SIZES.list).rects.length)
  })

  it('has its own form for the parts the user added: a plus, and no map', () => {
    mount(open(anatomyBoard()), [{ form: 'yours' }])
    const [marker] = markers()
    expect(marker!.dataset.form).toBe('yours')
    expect(marker!.dataset.hue).toBeUndefined()
    expect(marker!.querySelector('path')).not.toBeNull()
    expect(cards(marker!)).toHaveLength(0)
  })

  it('moves a card of the tile when the user moves the part on the map', () => {
    const board = anatomyBoard()
    const part = board.components.find((c) => c.group !== undefined)!
    const group = board.groups.find((g) => g.id === part.group)!
    const store = open(board)
    mount(store, [{ form: 'group', id: group.id, hue: 1 }])
    const before = markers()[0]!.innerHTML
    act(() => store.dispatch({ type: 'cardsMoved', positions: { [part.id]: { x: 4000, y: -2000 } } }))
    expect(markers()[0]!.innerHTML).not.toBe(before)
  })

  it('does no work when a note is written, a part is selected, or the walkthrough moves: 12 groups of 60 parts', () => {
    const board = crowded()
    const store = open(board)
    mount(store, [...board.groups.map((g, i) => ({ form: 'group' as const, id: g.id, hue: (i % 4) + 1 })), { form: 'ungrouped' }, { form: 'yours' }])
    expect(drawn).toHaveBeenCalled()
    const html = markers().map((m) => m.outerHTML)
    drawn.mockClear()
    act(() => store.dispatch({ type: 'select', selection: { type: 'component', id: 'part-3' } }))
    act(() => store.dispatch({ type: 'noteAdded', kind: 'question', text: 'Why?', target: { type: 'component', id: 'part-3' }, id: 'note-abcdef', now: NOW }))
    act(() => store.dispatch({ type: 'select', selection: undefined }))
    expect(drawn).not.toHaveBeenCalled()
    expect(markers().map((m) => m.outerHTML)).toEqual(html)
  })

  it('does no work when the list around it draws again with the same target', () => {
    const board = crowded()
    const store = open(board)
    const list = () => board.groups.map((g, i) => ({ form: 'group' as const, id: g.id, hue: (i % 4) + 1 }))
    const tree = (targets: readonly MarkerTarget[]) => (
      <AppStoreContext.Provider value={store}>
        {targets.map((target, i) => (
          <GroupMarker key={i} target={target} size="list" />
        ))}
      </AppStoreContext.Provider>
    )
    const { rerender } = render(tree(list()))
    drawn.mockClear()
    rerender(tree(list()))
    expect(drawn).not.toHaveBeenCalled()
  })

  it('follows a drop once, at the end of the drag', () => {
    const board = crowded()
    const store = open(board)
    mount(
      store,
      board.groups.map((g, i) => ({ form: 'group' as const, id: g.id, hue: (i % 4) + 1 })),
    )
    drawn.mockClear()
    act(() => store.dispatch({ type: 'cardsMoved', positions: { 'part-0': { x: 3000, y: 3000 } } }))
    expect(drawn).toHaveBeenCalledTimes(12)
  })

  it('draws nothing but its frame for a group that has no parts yet', () => {
    mount(open(anatomyBoard()), [{ form: 'group', id: 'not-on-this-board', hue: 3 }])
    expect(cards(markers()[0]!)).toHaveLength(0)
  })
})
