import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { toast as sonner } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { copyPromptAndFiles } from './agentFiles'
import { AppToaster } from './AppToaster'
import { CommandField } from './CommandField'
import { toast } from './toast'

// How long a message stays, and what takes it away.

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
/** Until a message that was closed has left the page: Sonner starts its timer once React has drawn the close. */
const left = async () => {
  await wait(50)
  await wait(300)
}
/** A message that is on the page and not on its way out. */
const shown = (words: string) => screen.queryByText(words)?.closest('[data-sonner-toast]:not([data-removed="true"])') ?? null
const undo = { label: 'Undo', onClick: () => {} }

beforeEach(async () => {
  vi.useFakeTimers()
  render(<AppToaster />)
  await wait(0)
})

afterEach(async () => {
  sonner.dismiss()
  await wait(1000)
  vi.useRealTimers()
})

describe('a message', () => {
  it('goes after 2.5 s, and after 6 s when it has Undo', async () => {
    toast('Downloaded')
    toast('Note deleted', { action: undo })
    await wait(2300)
    expect(shown('Downloaded')).not.toBeNull()
    await wait(500)
    expect(shown('Downloaded')).toBeNull()
    await wait(3000)
    expect(shown('Note deleted')).not.toBeNull()
    await wait(600)
    expect(shown('Note deleted')).toBeNull()
  })

  it('stops its time while the focus is on it, and then has what was left', async () => {
    toast('Note deleted', { action: undo })
    await wait(4000)
    const button = screen.getByRole('button', { name: 'Undo' })
    act(() => button.focus())
    await wait(20_000)
    expect(shown('Note deleted')).not.toBeNull()
    act(() => button.blur())
    await wait(1500)
    expect(shown('Note deleted')).not.toBeNull()
    await wait(900)
    expect(shown('Note deleted')).toBeNull()
  })

  it('stands whole beside one with Undo, and the same words show once', async () => {
    toast('Note deleted', { action: undo })
    toast('Already tidy')
    await wait(100)
    toast('Already tidy')
    await wait(100)
    const all = [...document.querySelectorAll('[data-sonner-toast]')]
    expect(all.map((el) => el.getAttribute('data-visible'))).toEqual(['true', 'true'])
  })
})

describe('a copy that worked', () => {
  it('shows a check mark on its button for 2 s, says so, and shows no message', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.resolve() } })
    render(<CommandField />)
    const button = screen.getByRole('button', { name: 'Copy command' })
    const icon = button.innerHTML
    fireEvent.click(button)
    await wait(100)
    expect(screen.getByText('Copied').getAttribute('aria-live')).toBe('polite')
    expect(button.innerHTML).not.toBe(icon)
    expect(document.querySelector('[data-sonner-toast]')).toBeNull()
    await wait(2000)
    expect(screen.queryByText('Copied')).toBeNull()
    expect(button.innerHTML).toBe(icon)
  })
})

describe('a message that is closed from the keyboard', () => {
  it('gives the focus to the one that stays, and after the last to where it was before', async () => {
    render(<button type="button">Before</button>)
    const before = screen.getByRole('button', { name: 'Before' })
    toast('Draft deleted', { action: undo })
    toast('Note deleted', { action: undo })
    await wait(100)
    act(() => before.focus())
    const press = async (words: string) => {
      const button = within(shown(words) as HTMLElement).getByRole('button', { name: 'Undo' })
      act(() => button.focus())
      fireEvent.keyDown(button, { key: 'Enter' })
      fireEvent.click(button)
      await left()
    }
    await press('Note deleted')
    expect(shown('Draft deleted')!.contains(document.activeElement)).toBe(true)
    await press('Draft deleted')
    expect(document.activeElement).toBe(before)
  })

  it('goes to the place before that, when the last one is gone by then', async () => {
    const page = (gone: boolean) => (
      <>
        <button type="button">Field</button>
        {!gone && <button type="button">Gone</button>}
      </>
    )
    const { rerender } = render(page(false))
    toast('Note deleted', { action: undo })
    await wait(100)
    act(() => screen.getByRole('button', { name: 'Field' }).focus())
    act(() => screen.getByRole('button', { name: 'Gone' }).focus())
    const button = screen.getByRole('button', { name: 'Undo' })
    act(() => button.focus())
    rerender(page(true))
    fireEvent.keyDown(button, { key: 'Enter' })
    fireEvent.click(button)
    await left()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Field' }))
  })
})

describe('the message of Copy prompt', () => {
  const copy = (written: boolean, toasterId?: string) =>
    act(() => copyPromptAndFiles(Promise.resolve(true), () => Promise.resolve(written), toasterId ? { toasterId } : {}))
  const inDialog = () => document.querySelector('[data-testid="dialog"] [data-sonner-toast]:not([data-removed="true"])')

  it('shows on the page after an error of it that was left open in the dialog, and takes the error away once the files are in', async () => {
    render(
      <div data-testid="dialog">
        <AppToaster id="how-to" />
      </div>,
    )
    await wait(0)
    await copy(false, 'how-to')
    await wait(100)
    expect(inDialog()).not.toBeNull()
    await copy(false)
    await left()
    expect(shown('Prompt copied. Could not add the agent files to .anatomy/.')).not.toBeNull()
    expect(inDialog()).toBeNull()
    await copy(true)
    await left()
    expect(shown('Prompt copied. Agent files added to .anatomy/.')).not.toBeNull()
    expect(shown('Prompt copied. Could not add the agent files to .anatomy/.')).toBeNull()
  })
})

describe('an error', () => {
  it('stays until it is closed, and a new message leaves it', async () => {
    toast.error('Could not load that example.')
    toast.error('Could not load that example.')
    await wait(60_000)
    toast('Downloaded')
    await wait(100)
    const all = [...document.querySelectorAll('[data-sonner-toast]')]
    expect(all.map((el) => el.getAttribute('data-visible'))).toEqual(['true', 'true'])
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await wait(500)
    expect(shown('Could not load that example.')).toBeNull()
  })

  it('is not written over by a new message with its ID, unless the user closed it', async () => {
    toast.error('Not saved.', { id: 'saved' })
    await wait(100)
    toast('Anatomy saves every change.', { id: 'saved' })
    await wait(100)
    expect(shown('Not saved.')).not.toBeNull()
    expect(shown('Anatomy saves every change.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    await left()
    toast('Anatomy saves every change.', { id: 'saved' })
    await wait(100)
    expect(shown('Anatomy saves every change.')).not.toBeNull()
  })

  it('that is put right goes, and a message that is no error stays', async () => {
    toast.error('Not saved.', { id: 'saved' })
    await wait(100)
    toast.clearError('saved')
    await left()
    expect(shown('Not saved.')).toBeNull()
    toast('Saved', { id: 'saved' })
    await wait(100)
    toast.clearError('saved')
    await wait(500)
    expect(shown('Saved')).not.toBeNull()
  })
})
