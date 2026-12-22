import { describe, expect, it } from 'vitest'
import { lastInputWasKeyboard } from './inputMode'

const press = (type: string) => window.dispatchEvent(new Event(type))

describe('the input mode', () => {
  it('marks the root from a key until the pointer goes down, so typing and then clicking eases again', () => {
    press('keydown')
    expect(document.documentElement.getAttribute('data-input')).toBe('key')
    expect(lastInputWasKeyboard()).toBe(true)
    press('pointerdown')
    expect(document.documentElement.hasAttribute('data-input')).toBe(false)
    expect(lastInputWasKeyboard()).toBe(false)
  })
})
