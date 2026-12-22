import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CappedList, Fold } from './Fold'

/** An animation that finishes when `end` is called, as a transition does. */
function moving() {
  let end = () => {}
  const finished = new Promise<void>((resolve) => (end = resolve))
  const animation: Pick<Animation, 'finished'> = { finished: finished.then(() => undefined as never) }
  return { animation: animation as Animation, end }
}

afterEach(() => {
  delete (HTMLElement.prototype as { getAnimations?: unknown }).getAnimations
})

const fold = () => document.querySelector<HTMLElement>('[data-state]')!

describe('Fold', () => {
  it('leaves what is closed out of reach and out of the page', () => {
    const { rerender } = render(<Fold open={false}>words</Fold>)
    expect(screen.queryByText('words')).toBeNull()
    rerender(<Fold open>words</Fold>)
    expect(screen.getByText('words')).toBeTruthy()
    expect(fold().dataset['state']).toBe('open')
    rerender(<Fold open={false}>words</Fold>)
    expect(screen.queryByText('words')).toBeNull()
    expect(fold().dataset['state']).toBe('closed')
  })

  it('keeps what is closed in the page for find in page, and opens when it is found', () => {
    const onFound = vi.fn()
    render(
      <Fold open={false} keep onFound={onFound}>
        words
      </Fold>,
    )
    const inner = screen.getByText('words')
    expect(inner.getAttribute('hidden')).toBe('until-found')
    expect(inner.hasAttribute('inert')).toBe(false)
    fireEvent(inner, new Event('beforematch'))
    expect(onFound).toHaveBeenCalledTimes(1)
  })

  it('keeps its children while it closes, and when it is turned round on the way', async () => {
    const first = moving()
    ;(HTMLElement.prototype as { getAnimations?: unknown }).getAnimations = () => [first.animation]
    const { rerender } = render(<Fold open>words</Fold>)
    rerender(<Fold open={false} />)
    // Closing: out of reach at once, and still drawn.
    expect(fold().dataset['state']).toBe('closing')
    expect(screen.getByText('words').hasAttribute('inert')).toBe(true)
    const second = moving()
    ;(HTMLElement.prototype as { getAnimations?: unknown }).getAnimations = () => [second.animation]
    rerender(<Fold open>words</Fold>)
    expect(fold().dataset['state']).toBe('opening')
    expect(screen.getByText('words').hasAttribute('inert')).toBe(false)
    // The first motion ends late: it must not settle what has turned round.
    await act(async () => first.end())
    expect(fold().dataset['state']).toBe('opening')
    await act(async () => second.end())
    expect(fold().dataset['state']).toBe('open')
    expect(screen.getByText('words')).toBeTruthy()
  })

  it('does not move when the text was measured and nobody opened it, and moves on the next opening', () => {
    const { rerender } = render(<Fold open={false}>words</Fold>)
    rerender(
      <Fold open={false} rest={40}>
        words
      </Fold>,
    )
    expect(fold().dataset['still']).toBe('true')
    rerender(
      <Fold open rest={40}>
        words
      </Fold>,
    )
    expect(fold().dataset['still']).toBeUndefined()
  })
})

describe('CappedList', () => {
  const list = (count: number) => (
    <CappedList
      limit={3}
      listProps={{}}
      rows={Array.from({ length: count }, (_, i) => (
        <li key={i}>row {i}</li>
      ))}
    />
  )

  it('never hides a single row', () => {
    render(list(4))
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('hides two or more behind Show all', () => {
    render(list(5))
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
  })
})
