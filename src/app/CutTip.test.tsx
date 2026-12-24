import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CutTip from './CutTip'
import { useCutTitle } from './useCutTitle'
import { cutLongNames, tipOf } from '../test/cutNames'

const NAMES = ['The first name that is much too long', 'The second name that is much too long', 'Short']

function Name({ text }: { text: string }) {
  const full = useCutTitle<HTMLButtonElement>(text)
  return (
    <button ref={full} type="button">
      <span data-cut>{text}</span>
    </button>
  )
}

cutLongNames()
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function setUp() {
  render(
    <>
      {NAMES.map((name) => (
        <Name key={name} text={name} />
      ))}
      <CutTip />
    </>,
  )
  const [first, second, short] = screen.getAllByRole('button') as [HTMLElement, HTMLElement, HTMLElement]
  tipOf(short)
  return { first, second, short }
}
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const tip = () => screen.queryByRole('tooltip')?.textContent

describe('the tooltip of a name that is cut', () => {
  it('does not take the tail of a letter for a second line', () => {
    const { short } = setUp()
    const words = short.firstElementChild!
    Object.defineProperties(words, { clientHeight: { value: 28 }, scrollHeight: { value: 31, configurable: true } })
    expect(tipOf(short)).toBeUndefined()
    Object.defineProperty(words, 'scrollHeight', { value: 48 })
    expect(tipOf(short)).toBe(NAMES[2])
  })

  it('waits for the first name and comes at once for the next, and a name shown whole has none', () => {
    const { first, second, short } = setUp()
    fireEvent.pointerMove(first)
    wait(400)
    expect(tip()).toBeUndefined()
    wait(100)
    expect(tip()).toBe(NAMES[0])
    fireEvent.pointerMove(second)
    expect(tip()).toBe(NAMES[1])
    fireEvent.pointerMove(short)
    expect(tip()).toBeUndefined()
  })

  it('goes at a press and stays away while the pointer is on the same name', () => {
    const { first } = setUp()
    expect(tipOf(first)).toBe(NAMES[0])
    fireEvent.pointerDown(first)
    expect(tip()).toBeUndefined()
    fireEvent.pointerMove(first.firstElementChild!)
    wait(1000)
    expect(tip()).toBeUndefined()
  })

  it('shows at once for the focus of Tab, and never for a finger', () => {
    const { first } = setUp()
    fireEvent.pointerMove(first, { pointerType: 'touch' })
    wait(1000)
    expect(tip()).toBeUndefined()
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => first.focus())
    expect(tip()).toBe(NAMES[0])
  })
})
