import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'

/** A part or a connection by its menu entry. A connection is titled by itself, with the two parts it joins at the right,
 * and typing either finds it. */
export async function openOnMap(label: string | RegExp) {
  act(() => {
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
  })
  const menu = within(await screen.findByRole('dialog', { name: 'Command menu' }))
  fireEvent.change(menu.getByRole('combobox'), { target: { value: typeof label === 'string' ? label : label.source } })
  fireEvent.click(await menu.findByRole('option', { name: typeof label === 'string' ? new RegExp(`^${label}`) : label }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
  await act(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))))
}
