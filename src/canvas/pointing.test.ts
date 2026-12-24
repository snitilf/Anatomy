import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SETTLE } from './emphasis'
import { LitStore } from './litLabels'
import { Pointing } from './pointing'

/** Two cards in a group, the line between them with its words, and a card that no line reaches. */
const MAP = `
  <div class="react-flow__node" data-id="group:g"><button data-group-name="g">Group</button></div>
  <div class="react-flow__node" data-id="a"><p>A</p><i class="react-flow__resize-control"></i></div>
  <div class="react-flow__node" data-id="b"></div>
  <div class="react-flow__node" data-id="c"></div>
  <svg><g data-edge="ab" data-ends="a b"><path></path></g></svg>
  <span data-label data-edge="ab" data-ends="a b">calls</span>`

describe('what the pointer is on', () => {
  let map: HTMLElement
  let store: LitStore
  let pointing: Pointing
  const style = document.createElement('style')
  const find = (selector: string) => map.querySelector(selector)!
  const at = (selector?: string, far = false) => pointing.at(selector === undefined ? undefined : find(selector), map, far)
  /** The things that carry a mark, by name. */
  const marked = (name: string) =>
    [...map.querySelectorAll(`[${name}]`)].map((el) => `${el.tagName} ${el.getAttribute('data-id') ?? el.getAttribute('data-edge')}`)

  beforeEach(() => {
    vi.useFakeTimers()
    map = document.createElement('div')
    map.innerHTML = MAP
    store = new LitStore()
    vi.spyOn(store, 'point')
    pointing = new Pointing(store)
    pointing.sheet(style)
    style.textContent = ''
  })
  afterEach(() => vi.useRealTimers())

  it('lights the thing at once, and its lines and words when the pointer has settled', () => {
    at('[data-id="a"] p')
    expect(marked('data-pointed')).toEqual(['DIV a'])
    expect(style.textContent).toBe('')
    expect(store.point).not.toHaveBeenCalled()
    vi.advanceTimersByTime(SETTLE)
    expect(style.textContent).toContain('[data-ends~="a"]')
    expect(store.point).toHaveBeenLastCalledWith({ card: 'a', line: undefined })
  })

  it('lights each card a fast pointer crosses, and leaves the rest of the map alone until it stops', () => {
    for (const id of ['a', 'b', 'c', 'a', 'b']) {
      at(`[data-id="${id}"]`)
      expect(marked('data-pointed')).toEqual([`DIV ${id}`])
      vi.advanceTimersByTime(SETTLE - 1)
      expect(style.textContent).toBe('')
    }
    vi.advanceTimersByTime(1)
    expect(store.point).toHaveBeenCalledTimes(1)
    expect(style.textContent).toContain('[data-ends~="b"]')
  })

  it('lets the card just left fade with the others when a press comes at once', () => {
    at('[data-id="a"]')
    at('[data-id="b"]')
    expect(marked('data-left')).toEqual(['DIV a'])
    pointing.press()
    expect(marked('data-left')).toEqual([])
    expect(marked('data-pointed')).toEqual(['DIV b'])
  })

  it('takes a line and its words as one thing, from either, with the cards at both ends', () => {
    at('g path')
    expect(marked('data-pointed')).toEqual(['g ab', 'SPAN ab'])
    vi.advanceTimersByTime(SETTLE)
    expect(marked('data-joined')).toEqual(['DIV a', 'DIV b'])
    vi.mocked(store.point).mockClear()
    at('[data-label]')
    vi.advanceTimersByTime(SETTLE)
    expect(store.point).not.toHaveBeenCalled()
  })

  it('marks what the pointer left until it settles, so nothing of it eases out', () => {
    at('[data-id="a"]')
    at('[data-id="b"]')
    expect(marked('data-left')).toEqual(['DIV a'])
    vi.advanceTimersByTime(SETTLE)
    expect(marked('data-left')).toEqual([])
    at()
    expect(marked('data-pointed')).toEqual([])
    vi.advanceTimersByTime(SETTLE)
    expect(style.textContent).toBe('')
    expect(store.point).toHaveBeenLastCalledWith({ card: undefined, line: undefined })
  })

  it('lights a group from its name, the name at once and the block after', () => {
    at('[data-group-name]')
    expect(marked('data-pointed')).toEqual(['BUTTON null'])
    vi.advanceTimersByTime(SETTLE)
    expect(marked('data-joined')).toEqual(['DIV group:g'])
    expect(style.textContent).toBe('')
  })

  it('lights the grip of a card once more, with the card', () => {
    at('.react-flow__resize-control')
    expect(marked('data-pointed')).toEqual(['DIV a', 'I null'])
  })

  it('leaves a card that was picked up lit, and lets its lines go at once', () => {
    at('[data-id="a"]')
    vi.advanceTimersByTime(SETTLE)
    pointing.clear(true)
    expect(marked('data-pointed')).toEqual(['DIV a'])
    expect(style.textContent).toBe('')
    pointing.clear()
    expect(marked('data-pointed')).toEqual([])
  })
})
