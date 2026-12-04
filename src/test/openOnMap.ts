import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'
import { press } from './press'
import { must } from '../util/must.ts'

/** The way a person gets from the board to one part: the Overview page, then a double click on the row. A single click
 * only selects it. The page loads on its own script, so it appears a moment after the tab is pressed. */
export async function openPart(label: string | RegExp): Promise<HTMLElement> {
  press(within(screen.getByRole('navigation', { name: 'Places' })).getByRole('button', { name: 'Overview' }))
  const page = await screen.findByTestId('overview')
  const name = typeof label === 'string' ? new RegExp(`^${label}`) : label
  const row = must(
    within(page)
      .getAllByRole('button', { name })
      .find((b) => b.dataset.row?.startsWith('part:')),
  )
  row.focus()
  fireEvent.doubleClick(row)
  return row
}

/** A connection by its menu entry, which is titled by the connection, with the two parts it joins at the right.
 * Typing either finds it. */
export async function openConnection(label: string | RegExp) {
  act(() => {
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
  })
  const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
  fireEvent.change(menu.getByRole('combobox'), { target: { value: typeof label === 'string' ? label : label.source } })
  fireEvent.click(await menu.findByRole('option', { name: typeof label === 'string' ? new RegExp(`^${label}`) : label }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
  await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))))
}
