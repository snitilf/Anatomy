import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App'
import { EXAMPLES } from './examples'

vi.mock('./ExampleMap', () => {
  throw new Error('The script could not load.')
})

it('keeps the examples and the steps when the map previews cannot load', async () => {
  render(<App />)
  expect(await screen.findByRole('heading', { level: 1, name: 'See your project as a map.' })).toBeVisible()
  const main = within(screen.getByRole('main'))
  for (const example of EXAMPLES) {
    expect(await main.findByRole('button', { name: example.title })).toBeVisible()
  }
  expect(await main.findByTestId('start-steps')).toBeVisible()
  expect(main.queryByRole('alert')).toBeNull()
})
