import { fireEvent, render, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { expect, it, onTestFinished, vi } from 'vitest'
import { AppToaster } from '../app/AppToaster'

/**
 * Sonner takes a toast away 200ms after it was told to, on a timer that an unmount does not clear. The window of a file
 * goes right after its last test, so a timer that is still waiting then throws "window is not defined" and fails the run.
 */
it('has no timer of a leaving toast still waiting when a test is over', async () => {
  const waiting = new Set<unknown>()
  const real = globalThis.setTimeout
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => {
    const timer = real(() => {
      waiting.delete(timer)
      run()
    }, ms)
    if (ms === 200) waiting.add(timer)
    return timer
  }) as typeof setTimeout)
  // Runs after the clean up of the setup file.
  onTestFinished(() => {
    spy.mockRestore()
    expect(waiting.size).toBe(0)
  })

  render(<AppToaster />)
  toast('Answer kept', { action: { label: 'Undo', onClick: () => {} } })
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
  expect(waiting.size).toBe(1)
})
