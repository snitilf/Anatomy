import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App'
import { EXAMPLES } from './examples'

vi.mock('./ExampleMap', () => {
  throw new Error('The script could not load.')
})

// A reload or a move to another page cuts these loads off, so a failed one is no error: the page does without what it draws.
it('keeps the examples and the steps when their scripts cannot load, and logs no error', async () => {
  const logged = vi.spyOn(console, 'error')
  render(<App />)
  expect(await screen.findByRole('heading', { level: 1, name: 'See your project as a map.' })).toBeVisible()
  const main = within(screen.getByRole('main'))
  for (const example of EXAMPLES) {
    expect(await main.findByRole('button', { name: example.title })).toBeVisible()
  }
  expect(await main.findByTestId('start-steps')).toBeVisible()
  expect(main.queryByRole('alert')).toBeNull()
  // The failed loads are settled once nothing else is on its way.
  await vi.dynamicImportSettled()
  expect(logged).not.toHaveBeenCalled()
})
