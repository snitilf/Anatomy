import { act, fireEvent, render, screen } from '@testing-library/react'
import { toast as sonner } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Sonner's own store forgets a toast that is sent before a Toaster has mounted. `toast` keeps it until one has.

async function fresh() {
  vi.resetModules()
  const [{ AppToaster }, mine] = await Promise.all([import('./AppToaster'), import('./toast')])
  return { AppToaster, ...mine }
}

beforeEach(() => {
  sonner.dismiss()
})

describe('a toast that is sent before the toaster has mounted', () => {
  it('is dropped by Sonner itself, which is why the app keeps it', async () => {
    const { AppToaster } = await fresh()
    sonner('Lost')
    render(<AppToaster />)
    await act(async () => {})
    expect(screen.queryByText('Lost')).toBeNull()
  })

  it('shows once the toaster has mounted', async () => {
    const { AppToaster, toast, toastWaits } = await fresh()
    toast('Kept')
    expect(toastWaits()).toBe(true)
    render(<AppToaster />)
    expect(await screen.findByText('Kept')).not.toBeNull()
    expect(toastWaits()).toBe(false)
  })

  it('keeps its ID, and the ID of a toast that is sent again takes the place of the one that waits', async () => {
    const { AppToaster, toast } = await fresh()
    expect(toast('First', { id: 'saved' })).toBe('saved')
    toast('Second', { id: 'saved' })
    expect(typeof toast('Any')).toBe('string')
    render(<AppToaster />)
    expect(await screen.findByText('Second')).not.toBeNull()
    expect(screen.queryByText('First')).toBeNull()
  })

  it('is taken back when it is dismissed while it waits', async () => {
    const { AppToaster, toast, toastWaits } = await fresh()
    const id = toast('Gone')
    toast.dismiss(id)
    expect(toastWaits()).toBe(false)
    render(<AppToaster />)
    await act(async () => {})
    expect(screen.queryByText('Gone')).toBeNull()
  })

  it('keeps its action, such as Undo', async () => {
    const { AppToaster, toast } = await fresh()
    const undo = vi.fn()
    toast('Deleted', { action: { label: 'Undo', onClick: undo } })
    render(<AppToaster />)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    expect(undo).toHaveBeenCalledOnce()
  })

  it('shows an error the way a toast shows', async () => {
    const { AppToaster, toast } = await fresh()
    toast.error('Failed')
    render(<AppToaster />)
    expect(await screen.findByText('Failed')).not.toBeNull()
  })

  it('waits for the toaster of its own dialog, and not for the one of the page', async () => {
    const { AppToaster, toast, toastWaits } = await fresh()
    render(<AppToaster />)
    toast('Page')
    expect(await screen.findByText('Page')).not.toBeNull()
    toast('In the dialog', { toasterId: 'dialog' })
    expect(toastWaits()).toBe(true)
    await act(async () => {})
    expect(screen.queryByText('In the dialog')).toBeNull()
    render(<AppToaster id="dialog" />)
    expect(await screen.findByText('In the dialog')).not.toBeNull()
    expect(toastWaits()).toBe(false)
  })

  it('shows at once while a toaster is mounted', async () => {
    const { AppToaster, toast, toastWaits } = await fresh()
    render(<AppToaster />)
    await act(async () => {})
    toast('Now')
    expect(toastWaits()).toBe(false)
    expect(await screen.findByText('Now')).not.toBeNull()
  })
})
