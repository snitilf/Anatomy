import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Joined } from './bits'

const names = (n: number) => Array.from({ length: n }, (_, i) => `name ${i + 1}`)
const show = (items: string[], limit?: number) =>
  render(<Joined items={items} keyOf={(s) => s} render={(s) => <button type="button">{s}</button>} {...(limit === undefined ? {} : { limit })} />)

describe('names joined in a sentence', () => {
  it('keeps each separator in the no-wrap span of the name before it, so a line never starts with one', () => {
    const { container } = show(names(4))
    const spans = Array.from(container.querySelectorAll<HTMLElement>('span[class*="joined"]:not([class*="joinedItem"])'))
    expect(spans.map((s) => s.textContent)).toEqual(['name 1,', 'name 2,', 'name 3 and', 'name 4'])
    // Each one holds its name in a child that wraps by itself, and the separator is a text node of the same span.
    for (const span of spans) expect(span.querySelector('button')).not.toBeNull()
    expect(container.textContent).toBe('name 1, name 2, name 3 and name 4')
  })

  it('joins two names with "and", and shows one name alone', () => {
    expect(show(names(2)).container.textContent).toBe('name 1 and name 2')
    expect(show(names(1)).container.textContent).toBe('name 1')
  })

  it('cuts a long list to the limit, with commas to the end and a button for the rest', () => {
    const { container, getByRole } = show(names(8), 4)
    expect(container.textContent).toBe('name 1, name 2, name 3, name 4Show 4 more')
    expect(getByRole('button', { name: /Show 4 more/ })).toBeInTheDocument()
  })
})
