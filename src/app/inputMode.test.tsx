import { describe, expect, it } from 'vitest'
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
