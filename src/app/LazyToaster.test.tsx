import { act, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('./AppToaster')
  vi.resetModules()
})

it('loads the toaster again at the next toast after a load that failed, and shows the toast that waited too', async () => {
  vi.resetModules()
  let attempts = 0
  vi.doMock('./AppToaster', async (importOriginal) => {
    attempts += 1
    if (attempts === 1) throw new Error('the script could not be fetched')
    return importOriginal()
  })
  const [{ LazyToaster }, { toast }] = await Promise.all([import('./LazyToaster'), import('./toast')])
  render(<LazyToaster />)
  act(() => void toast('First'))
  await vi.waitFor(() => expect(attempts).toBe(1))
  // The load has failed and been given up before the next toast asks for it.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(screen.queryByText('First')).toBeNull()
  act(() => void toast('Second'))
  expect(await screen.findByText('Second')).not.toBeNull()
  expect(screen.getByText('First')).not.toBeNull()
})
