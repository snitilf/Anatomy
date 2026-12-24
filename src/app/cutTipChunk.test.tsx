import { render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../App'
import { EXAMPLES } from './examples'

vi.mock('./CutTip', () => {
  throw new Error('The script could not load.')
})

// A reload or a stopped local server cuts this load off, and a tooltip is no reason to lose the app.
it('keeps the whole app when the script of the tooltip for cut names cannot load, and logs no error', async () => {
  const logged = vi.spyOn(console, 'error')
  render(<App />)
  await vi.dynamicImportSettled()
  expect(screen.getByRole('button', { name: /^Help/ })).toBeVisible()
  const main = within(screen.getByRole('main'))
  for (const example of EXAMPLES) {
    expect(await main.findByRole('button', { name: example.title })).toBeVisible()
  }
  expect(screen.queryByRole('alert')).toBeNull()
  expect(logged).not.toHaveBeenCalled()
})
