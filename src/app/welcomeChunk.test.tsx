import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App'
import { EXAMPLES } from './examples'

vi.mock('./HowToDialog', () => {
  throw new Error('The script could not load.')
})

// A reload or a move to another page cuts this load off, so a failed one is no error: the page does without the steps.
it('keeps the examples when the script of the steps cannot load, and logs no error', async () => {
  const logged = vi.spyOn(console, 'error')
  render(<App />)
  const main = within(screen.getByRole('main'))
  for (const example of EXAMPLES) {
    expect(await main.findByRole('button', { name: example.title })).toBeVisible()
  }
  await vi.dynamicImportSettled()
  expect(main.queryByRole('alert')).toBeNull()
  expect(logged).not.toHaveBeenCalled()
})
