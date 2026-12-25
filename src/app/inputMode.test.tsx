import { describe, expect, it, vi } from 'vitest'
import { lastInputWasKeyboard } from './inputMode'

const press = (type: string) => window.dispatchEvent(new Event(type))
const key = (name: string, init?: KeyboardEventInit) => window.dispatchEvent(new KeyboardEvent('keydown', { key: name, ...init }))
const rings = () => document.documentElement.hasAttribute('data-rings')

describe('the input mode', () => {
  it('marks the root from a key until the pointer goes down, so typing and then clicking eases again', () => {
    press('keydown')
    expect(document.documentElement.getAttribute('data-input')).toBe('key')
    expect(lastInputWasKeyboard()).toBe(true)
    press('pointerdown')
    expect(document.documentElement.hasAttribute('data-input')).toBe(false)
    expect(lastInputWasKeyboard()).toBe(false)
  })

  it('asks for the focus ring at Tab, or at an arrow that moves the focus, and at no other key', () => {
    press('pointerdown')
    for (const name of ['Escape', 'Enter', ' ', 'c', 'Shift', 'ArrowRight']) key(name)
    expect(rings(), 'no key moved the focus').toBe(false)
    const button = document.body.appendChild(document.createElement('button'))
    button.focus()
    expect(rings(), 'the arrow moved it').toBe(true)
    for (const name of ['Escape', 'Enter', 'c']) key(name)
    expect(rings(), 'other keys take nothing away').toBe(true)
    press('pointerdown')
    expect(rings()).toBe(false)
    key('Tab', { ctrlKey: true })
    expect(rings(), 'a browser tab switch moves no focus of the page').toBe(false)
    key('Tab')
    expect(rings()).toBe(true)
    button.remove()
  })
})

describe('a pointer that stands still', () => {
  const root = document.documentElement
  const still = () => root.hasAttribute('data-still')
  const move = (init: { movementX?: number; pointerType?: string }) => {
    const event = new Event('pointermove')
    window.dispatchEvent(Object.assign(event, { movementX: 0, movementY: 0, pointerType: 'mouse' }, init))
  }

  it('is marked while the page scrolls under it, until it moves for real', () => {
    document.dispatchEvent(new Event('scroll'))
    expect(still()).toBe(true)
    move({})
    expect(still(), 'the browser sends a move when what is under the pointer changes').toBe(true)
    move({ movementX: 3 })
    expect(still()).toBe(false)
  })

  it('is marked when another control comes up under it, and not when it goes to one or stays on one', () => {
    move({ movementX: 3 })
    const [a, b] = [document.createElement('button'), document.createElement('button')]
    const words = a.appendChild(document.createElement('span'))
    document.body.append(a, b)
    const over = (el: Element, x: number) => el.dispatchEvent(Object.assign(new Event('pointerover', { bubbles: true }), { clientX: x, clientY: 5 }))
    over(a, 5)
    over(b, 6)
    expect(still(), 'the pointer went from one to the other').toBe(false)
    over(a, 7)
    over(words, 7)
    expect(still(), 'the words of a control are the control').toBe(false)
    over(b, 7)
    expect(still()).toBe(true)
    a.remove()
    b.remove()
  })

  it('is marked at a touch, which has no pointer to take away', () => {
    window.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }))
    move({ movementX: 3, pointerType: 'touch' })
    expect(still()).toBe(true)
    move({ movementX: 3 })
    expect(still()).toBe(false)
  })
})

describe('Enter on a button', () => {
  it('shows its press for a moment, as Space does', () => {
    vi.useFakeTimers()
    const button = document.body.appendChild(document.createElement('button'))
    button.focus()
    key('Enter')
    expect(button).toHaveAttribute('data-entered')
    // The moment counts from the frame that draws the press, so a slow frame does not swallow it.
    vi.advanceTimersByTime(155)
    expect(button).toHaveAttribute('data-entered')
    vi.advanceTimersByTime(45)
    expect(button).not.toHaveAttribute('data-entered')
    button.remove()
    vi.useRealTimers()
  })
})
