import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Term } from './Term'
import { TipProvider } from './Tip'

describe('Term', () => {
  it('shows its meaning when the word takes focus from the keyboard', async () => {
    render(
      <TipProvider>
        <p>
          <Term meaning="Nobody knows this yet.">Unknown</Term>: where does it run?
        </p>
      </TipProvider>,
    )
    fireEvent.keyDown(document.body, { key: 'Tab' })
    const word = screen.getByText('Unknown')
    expect(word).toHaveAttribute('data-term')
    expect(word).toHaveAttribute('tabindex', '0')
    act(() => word.focus())
    expect((await screen.findByRole('tooltip')).textContent).toBe('Nobody knows this yet.')
  })
})
