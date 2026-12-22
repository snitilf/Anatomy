import { placeCards } from '../layout/cards'
import { overlaps } from '../layout/geometry'
import { act, fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { AppStoreContext } from '../app/store'
import { initialState, reducer, type Action } from '../app/state'
import { refundBoard } from '../layer/testBoards'
import { putBackInHand } from '../app/inHand'
import { Canvas } from './Canvas'
import { freeStep } from '../test/boards'
import { Shellless } from '../test/Shellless'

const ID = refundBoard().components[0]!.id

function setup(walkthrough = false) {
  let state = reducer(initialState, { type: 'boardOpened', board: refundBoard(), warnings: [] })
  if (walkthrough) state = reducer(state, { type: 'walkthroughStarted', id: refundBoard().scenarios[0]!.id })
  const dispatch = vi.fn<(action: Action) => void>()
  const view = render(
    <AppStoreContext.Provider value={{ store: createStore(() => state), dispatch }}>
      <Shellless>
        <div style={{ width: 800, height: 600 }}>
          <Canvas />
        </div>
      </Shellless>
    </AppStoreContext.Provider>,
  )
  const node = () => view.container.querySelector(`.react-flow__node[data-id="${ID}"]`) as HTMLElement
  // d3-drag reads `view` from the event. jsdom only accepts its own window object there, so it is set afterwards.
  const mouse = (type: string, x: number, y: number) => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 })
    Object.defineProperty(event, 'view', { value: window })
    return event
  }
  const press = (x = 100, y = 100) => {
    fireEvent(node(), mouse('mousedown', x, y))
  }
  const move = (x: number, y: number) => {
    fireEvent(window, mouse('mousemove', x, y))
  }
  const release = (x: number, y: number) => {
    fireEvent(window, mouse('mouseup', x, y))
  }
  const moves = () => dispatch.mock.calls.map(([a]) => a).filter((a) => a.type === 'cardsMoved')
  return { state, dispatch, node, press, move, release, moves }
}

describe('dragging a card', () => {
  it('saves the new place once, when the card is dropped', async () => {
    const t = setup()
    const start = t.node().style.transform
    act(() => t.press())
    // Where the card covers nothing, so the drop leaves it where it was let go.
    const away = freeStep(t.state.board!, ID)
    act(() => t.move(110, 104))
    for (let i = 1; i <= 12; i++) act(() => t.move(110 + (away.x * i) / 12, 104 + (away.y * i) / 12))
    expect(t.node().style.transform).not.toBe(start)
    expect(t.moves()).toHaveLength(0)
    act(() => t.release(110 + away.x, 104 + away.y))
    expect(t.moves()).toHaveLength(1)
    const [move] = t.moves()
    const home = placeCards(t.state.board!, t.state.layer!)[ID]!
    // The first move only picks the card up, so the card travels from the second pointer position on.
    expect(move).toEqual({ type: 'cardsMoved', positions: { [ID]: { x: home.x + away.x, y: home.y + away.y } } })
  })

  it('saves a card dropped on another at the nearest place where it covers nothing, and moves nothing else', () => {
    const t = setup()
    const rects = placeCards(t.state.board!, t.state.layer!)
    const other = t.state.board!.components.find((c) => c.id !== ID)!.id
    const [from, onto] = [rects[ID]!, rects[other]!]
    act(() => t.press())
    act(() => t.move(110, 104))
    act(() => t.move(110 + onto.x - from.x, 104 + onto.y - from.y))
    act(() => t.release(110 + onto.x - from.x, 104 + onto.y - from.y))
    const [move] = t.moves()
    const positions = (move as { positions: Record<string, { x: number; y: number }> }).positions
    expect(Object.keys(positions)).toEqual([ID])
    expect(positions[ID]).not.toEqual({ x: onto.x, y: onto.y })
    for (const [id, r] of Object.entries(rects)) {
      if (id !== ID) expect(overlaps({ ...from, ...positions[ID]! }, r), 'covers ' + id).toBe(false)
    }
  })

  it('puts the card back when Escape is pressed, and changes nothing else', () => {
    const t = setup()
    const start = t.node().style.transform
    act(() => t.press())
    act(() => t.move(110, 104))
    act(() => t.move(160, 140))
    expect(t.node().style.transform).not.toBe(start)
    t.dispatch.mockClear()
    act(() => {
      act(() => void putBackInHand())
    })
    expect(t.node().style.transform).toBe(start)
    // The pointer is still down. Moving on does not bring the card back.
    act(() => t.move(240, 200))
    expect(t.node().style.transform).toBe(start)
    act(() => t.release(240, 200))
    expect(t.node().style.transform).toBe(start)
    expect(t.dispatch).not.toHaveBeenCalled()
  })

  it('picks the card up without opening it while a walkthrough plays', () => {
    const t = setup(true)
    act(() => t.press())
    act(() => t.move(110, 104))
    act(() => t.move(180, 150))
    act(() => t.release(180, 150))
    expect(t.dispatch.mock.calls.map(([a]) => a.type)).toEqual(['cardsMoved'])
  })

  it('opens the card when a drag starts outside a walkthrough', () => {
    const t = setup()
    act(() => t.press())
    act(() => t.move(110, 104))
    act(() => t.move(180, 150))
    expect(t.dispatch).toHaveBeenCalledWith({ type: 'select', selection: { type: 'component', id: ID } })
  })
})
