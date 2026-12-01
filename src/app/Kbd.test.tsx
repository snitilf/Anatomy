import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Kbd } from './Kbd'

/** The caps of a shortcut: every `kbd` inside the one that wraps them. */
const capsIn = (root: HTMLElement) => [...root.querySelectorAll('kbd kbd')].map((cap) => cap.textContent)

describe('Kbd', () => {
  it('draws one kbd per key', () => {
    const { container } = render(<Kbd>⌘⇧Z</Kbd>)
    expect(capsIn(container)).toEqual(['⌘', '⇧', 'Z'])
  })

  it('draws a single key as one cap', () => {
    const { container } = render(<Kbd>]</Kbd>)
    expect(capsIn(container)).toEqual([']'])
  })

  it('writes "then" between the steps of a sequence, outside the caps', () => {
    const { container } = render(<Kbd>G O</Kbd>)
    expect(capsIn(container)).toEqual(['G', 'O'])
    expect(container.textContent).toBe('GthenO')
  })

  it('is read by a screen reader unless it is hidden', () => {
    const { container, rerender } = render(<Kbd>K</Kbd>)
    expect(container.querySelector('[aria-hidden]')).toBeNull()
    rerender(<Kbd hidden>K</Kbd>)
    expect(container.querySelector('kbd')?.getAttribute('aria-hidden')).toBe('true')
  })
})
