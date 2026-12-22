import { Popover } from '@base-ui/react/popover'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Tip, TipProvider } from './Tip'

function InDialog({ onKey }: { onKey: (taken: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  return (
    <dialog ref={dialog} open onKeyDown={(event) => onKey(event.defaultPrevented)}>
      <Tip label="Close this" container={dialog}>
        <button type="button">Close</button>
      </Tip>
    </dialog>
  )
}

/** Moves the focus as Tab does: a tooltip opens for a focus that a key moved. */
function byTab(button: HTMLElement) {
  fireEvent.keyDown(document.body, { key: 'Tab' })
  act(() => button.focus())
}

describe('Escape with a tooltip showing', () => {
  it('closes the tooltip and leaves the press to the dialog under it', async () => {
    const onKey = vi.fn()
    render(
      <TipProvider>
        <InDialog onKey={onKey} />
      </TipProvider>,
    )
    const button = screen.getByRole('button', { name: 'Close' })
    byTab(button)
    await screen.findByRole('tooltip')
    // A native dialog closes only when the press was not taken.
    expect(fireEvent.keyDown(button, { key: 'Escape' })).toBe(true)
    expect(onKey).toHaveBeenCalledWith(false)
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
  })

  it('closes the tooltip and the popover under it with one press', async () => {
    render(
      <TipProvider>
        <Popover.Root defaultOpen>
          <Popover.Trigger>Send</Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner>
              <Popover.Popup aria-label="Panel" initialFocus={false}>
                <Tip label="Copy the prompt">
                  <button type="button">Copy prompt</button>
                </Tip>
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </TipProvider>,
    )
    const button = await screen.findByRole('button', { name: 'Copy prompt' })
    byTab(button)
    await screen.findByRole('tooltip')
    fireEvent.keyDown(button, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument())
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Panel' })).not.toBeInTheDocument())
  })

  it('stays shut for focus that the app moved', () => {
    render(
      <TipProvider>
        <Tip label="Settings">
          <button type="button">Open</button>
        </Tip>
      </TipProvider>,
    )
    const button = screen.getByRole('button', { name: 'Open' })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    act(() => button.focus())
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    act(() => button.blur())
    byTab(button)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Settings')
  })
})
