import { act, fireEvent, render } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppStoreContext, createAppStore } from '../app/store'
import type { Action } from '../app/state'
import { useUiApi, type UiApi } from '../app/ui'
import { mergeLayers } from '../layer/merge'
import type { Layer } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { placeCards } from '../layout/cards'
import { Shellless } from '../test/Shellless'
import { Canvas } from './Canvas'

const board = refundBoard()
const [mine, theirs, third] = board.components.map((c) => c.id) as [string, string, string]
const at = '2026-01-01T00:00:00.000Z'
const now = new Date(at)
const FAR = { x: 4000, y: 4000 }

let ui: UiApi
function Spy() {
  const api = useUiApi()
  useEffect(() => {
    ui = api
  })
  return null
}

/** The map, and another window that writes the same folder. */
function open() {
  const store = createAppStore()
  store.dispatch({ type: 'boardOpened', board, warnings: [], now })
  const actions: Action[] = []
  const dispatch = (action: Action) => {
    actions.push(action)
    store.dispatch(action)
  }
  const view = render(
    <AppStoreContext.Provider value={{ store: store.store, dispatch }}>
      <Shellless>
        <Spy />
        <div style={{ width: 800, height: 600 }}>
          <Canvas />
        </div>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  const layer = () => store.store.getState().layer!
  const node = (id: string) => view.container.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)!
  const place = (id: string) => {
    const [x, y] = [...node(id).style.transform.matchAll(/-?[\d.]+/g)].map(Number)
    return { x: x!, y: y! }
  }
  const mouse = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
    Object.defineProperty(event, 'view', { value: window })
    return event
  }
  return {
    ...store,
    layer,
    node,
    place,
    container: view.container,
    /** What the other window wrote, as it is read from the file: every object is a new one. */
    comesIn: (change: (layer: Layer) => Partial<Layer>) =>
      act(() => {
        const read = JSON.parse(JSON.stringify({ ...layer(), ...change(layer()) })) as Layer
        store.dispatch({ type: 'layerMerged', base: layer(), theirs: read, merge: mergeLayers })
      }),
    press: (id: string) => act(() => void fireEvent(node(id), mouse('mousedown', 100, 100))),
    move: (x: number, y: number) => act(() => void fireEvent(window, mouse('mousemove', x, y))),
    release: (x: number, y: number) => act(() => void fireEvent(window, mouse('mouseup', x, y))),
    key: (key: string) => act(() => void fireEvent.keyDown(node(mine), { key })),
    moves: () => actions.filter((a) => a.type === 'cardsMoved'),
  }
}

type Open = ReturnType<typeof open>

const aNote = (l: Layer): Partial<Layer> => ({
  notes: [...l.notes, { id: 'note-theirs', kind: 'note', text: 'theirs', target: { type: 'board' }, targetFingerprint: 'x', createdAt: at, updatedAt: at }],
})
const aLink = (l: Layer): Partial<Layer> => ({ links: [...l.links, { id: 'link-theirs', from: theirs, to: third, label: 'theirs', createdAt: at }] })
const aPart = (l: Layer): Partial<Layer> => ({
  proposals: [...l.proposals, { id: 'part-theirs', label: 'theirs', summary: '', x: 9000, y: 9000, width: 200, height: 100, createdAt: at }],
})
const aMove = (l: Layer): Partial<Layer> => ({ positions: { ...l.positions, [theirs]: FAR } })
const EVERY: [string, (l: Layer) => Partial<Layer>][] = [
  ['a note', aNote],
  ['a connection', aLink],
  ['a part', aPart],
  ['another place for another card', aMove],
  ['everything at once', (l) => ({ ...aNote(l), ...aLink(l), ...aPart(l), ...aMove(l) })],
]

/** A card in hand, 60 px to the right and 40 px down from where it was. */
function dragging(t: Open) {
  const home = placeCards(board, t.layer())[mine]!
  t.press(mine)
  // The first move only picks the card up.
  t.move(110, 104)
  t.move(170, 144)
  const held = { x: home.x + 60, y: home.y + 40 }
  expect(t.place(mine)).toEqual(held)
  return { home: { x: home.x, y: home.y }, held }
}

afterEach(() => vi.useRealTimers())

describe('a card in hand while another window writes', () => {
  it.each(EVERY)('stays in hand when %s comes in, and is saved where it is dropped', (_, change) => {
    const t = open()
    const { home, held } = dragging(t)
    t.comesIn(change)
    expect(t.place(mine)).toEqual(held)
    expect(t.moves()).toEqual([])
    t.move(190, 164)
    expect(t.place(mine)).toEqual({ x: home.x + 80, y: home.y + 60 })
    t.release(190, 164)
    expect(t.moves()).toMatchObject([{ positions: { [mine]: { x: home.x + 80, y: home.y + 60 } } }])
    expect(t.place(mine)).toEqual({ x: home.x + 80, y: home.y + 60 })
  })

  it('is dropped where the user drops it when the other window moved the same card', () => {
    const t = open()
    const { held } = dragging(t)
    t.comesIn(() => ({ positions: { [mine]: FAR } }))
    expect(t.place(mine)).toEqual(held)
    t.release(170, 144)
    expect(t.layer().positions[mine]).toEqual(held)
  })

  it('goes back with Escape, and leaves what came in', () => {
    const t = open()
    const { home } = dragging(t)
    t.comesIn(aMove)
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }))
    expect(t.place(mine)).toEqual(home)
    expect(t.place(theirs)).toEqual(FAR)
    t.release(170, 144)
    expect(t.place(theirs)).toEqual(FAR)
    expect(t.moves()).toEqual([])
  })

  it('goes back with Escape to where the other window put it', () => {
    const t = open()
    dragging(t)
    t.comesIn(() => ({ positions: { [mine]: FAR } }))
    act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }))
    expect(t.place(mine)).toEqual(FAR)
    t.release(170, 144)
    expect(t.layer().positions[mine]).toEqual(FAR)
  })
})

describe('a part of the user in hand while another window deletes it', () => {
  it('goes, and the next card can be moved', () => {
    const t = open()
    const part = { id: 'part-aaaaaa', label: 'mine', summary: '', x: 600, y: 900, width: 200, height: 100, createdAt: at }
    act(() => t.dispatch({ type: 'proposalAdded', proposal: part }))
    t.press(part.id)
    t.move(110, 104)
    t.move(170, 144)
    t.comesIn(() => ({ proposals: [] }))
    expect(t.node(part.id)).toBeNull()
    t.move(180, 150)
    t.release(180, 150)
    expect(t.moves()).toEqual([])
    // Nothing is in hand, so the map does not take Escape for itself.
    expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true)
    const { home } = dragging(t)
    t.release(170, 144)
    expect(t.layer().positions[mine]).toEqual({ x: home.x + 60, y: home.y + 40 })
  })
})

describe('a card that the arrow keys moved, and that is not saved yet, while another window writes', () => {
  it.each(EVERY)('stays there and is saved when %s comes in', (_, change) => {
    vi.useFakeTimers()
    const t = open()
    act(() => t.dispatch({ type: 'select', selection: { type: 'component', id: mine } }))
    const home = t.place(mine)
    t.key('ArrowRight')
    const there = t.place(mine)
    expect(there.x).toBeGreaterThan(home.x)
    t.comesIn(change)
    expect(t.place(mine)).toEqual(there)
    t.key('ArrowRight')
    const further = t.place(mine)
    expect(further.x).toBeGreaterThan(there.x)
    act(() => void vi.advanceTimersByTime(2000))
    expect(t.layer().positions[mine]).toEqual(further)
  })
})

describe('a drawing while another window writes', () => {
  it('goes on, and is saved as it was drawn', () => {
    const t = open()
    act(() => ui.setTool('pen'))
    const surface = t.container.querySelector<HTMLElement>('[data-draw-surface]')!
    expect(surface).not.toBeNull()
    const at = (x: number) => ({ clientX: x, clientY: 10 + x / 2, pointerId: 1, button: 0, buttons: 1, isPrimary: true })
    surface.setPointerCapture = () => {}
    surface.hasPointerCapture = () => true
    surface.releasePointerCapture = () => {}
    for (let x = 0; x <= 40; x += 10) fireEvent[x === 0 ? 'pointerDown' : 'pointerMove'](surface, at(x))
    t.comesIn((l) => ({ ...aNote(l), ...aLink(l), ...aPart(l), ...aMove(l) }))
    expect(t.container.querySelector('[data-draw-surface]')).toBe(surface)
    for (let x = 50; x <= 90; x += 10) fireEvent.pointerMove(surface, at(x))
    fireEvent.pointerUp(surface, at(90))
    const [mark, ...more] = t.layer().marks
    expect(more).toEqual([])
    const xs = mark?.kind === 'stroke' ? mark.points.map((p) => p.x) : []
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(80)
    expect(t.layer().notes).toHaveLength(1)
  })
})

describe('what another window writes', () => {
  it('moves neither the view, the focus nor the selection', () => {
    const t = open()
    act(() => t.dispatch({ type: 'select', selection: { type: 'component', id: mine } }))
    const card = t.node(mine)
    card.focus()
    const transform = () => t.container.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform
    const before = { transform: transform(), focus: document.activeElement, selection: t.store.getState().selection }
    t.comesIn(aNote)
    t.comesIn(aLink)
    t.comesIn(aPart)
    t.comesIn(aMove)
    expect({ transform: transform(), focus: document.activeElement, selection: t.store.getState().selection }).toEqual(before)
    expect(t.node(mine)).toBe(card)
  })
})
