import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { takeInHand } from '../app/inHand'
import { keepAsLast } from '../test/keptBoard'
import { mapLoaded } from '../test/mapLoaded'
import { COMMANDS } from './list'

const walk = (JSON.parse(refundRaw) as { scenarios: { title: string; steps: unknown[] }[] }).scenarios[0]!

async function renderRefund() {
  await keepAsLast(refundRaw)
  render(<App />)
  await screen.findByTestId('inspector')
  await mapLoaded()
}

/** Sends a key press where focus is. False when something took it. */
const key = (value: string, more: KeyboardEventInit = {}) => fireEvent.keyDown(document.activeElement ?? document.body, { key: value, ...more })

const sidebarButton = () => within(screen.getByRole('banner')).getByRole('button', { name: /^(Hide|Show) sidebar$/ })
const pen = () => screen.getByRole('button', { name: 'Pen' })
const walkthrough = () => screen.queryByRole('region', { name: `Walkthrough: ${walk.title}` })

function playWalkthrough() {
  const row = screen.getByRole('button', { name: new RegExp(`^${walk.title}`) })
  if (row.getAttribute('aria-expanded') !== 'true') fireEvent.click(row)
  fireEvent.click(screen.getByRole('button', { name: `Start ${walk.title}` }))
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a held key', () => {
  it('runs what does not step once', async () => {
    await renderRefund()
    key(']')
    expect(sidebarButton()).toHaveAccessibleName('Show sidebar')
    expect(key(']', { repeat: true })).toBe(false)
    expect(sidebarButton()).toHaveAccessibleName('Show sidebar')
  })

  it('takes one step of Escape, and repeats a command that steps', async () => {
    await renderRefund()
    playWalkthrough()
    key('ArrowRight')
    key('ArrowRight', { repeat: true })
    expect(screen.getByText(`3 / ${walk.steps.length}`)).toBeInTheDocument()
    key('Escape', { repeat: true })
    expect(walkthrough()).toBeInTheDocument()
  })

  it('does nothing for the first key of a sequence, which still waits for the second', async () => {
    await renderRefund()
    key('g')
    key('g', { repeat: true })
    key('o')
    expect(await screen.findByTestId('overview')).toBeInTheDocument()
  })
})

describe('who gets a key', () => {
  it('types a sequence on a Cyrillic layout', async () => {
    await renderRefund()
    key('п', { code: 'KeyG' })
    key('щ', { code: 'KeyO' })
    expect(await screen.findByTestId('overview')).toBeInTheDocument()
  })

  it('leaves a key to a composing input method', async () => {
    await renderRefund()
    expect(key(']', { isComposing: true })).toBe(true)
    expect(key(']', { keyCode: 229 })).toBe(true)
    expect(sidebarButton()).toHaveAccessibleName('Hide sidebar')
  })

  it('puts back what is in hand before anything else, also from a text field', async () => {
    await renderRefund()
    const cancel = vi.fn()
    const release = takeInHand(cancel)
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    expect(key('Escape')).toBe(false)
    expect(cancel).toHaveBeenCalledOnce()
    release()
    field.remove()
  })

  it('gives every key to a modal dialog, also while focus is on nothing', async () => {
    await renderRefund()
    key('?', { shiftKey: true })
    expect(await screen.findByRole('dialog')).toHaveAttribute('open')
    ;(document.activeElement as HTMLElement).blur()
    expect(key(']')).toBe(true)
    expect(key('k', { ctrlKey: true })).toBe(true)
    expect(sidebarButton()).toHaveAccessibleName('Hide sidebar')
    // Save alone is taken, or the browser would offer to save the page.
    expect(key('s', { ctrlKey: true })).toBe(false)
  })

  it('lets Escape go on once it has run a command, so what is under it closes too', async () => {
    await renderRefund()
    playWalkthrough()
    const heard = vi.fn()
    document.addEventListener('keydown', heard)
    expect(key('Escape')).toBe(false)
    document.removeEventListener('keydown', heard)
    expect(walkthrough()).not.toBeInTheDocument()
    expect(heard).toHaveBeenCalledOnce()
  })
})

describe('the button a key stands for', () => {
  it('shows the press for 150 ms, and a second press starts the time again', async () => {
    await renderRefund()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    key(']')
    expect(sidebarButton()).toHaveAttribute('data-pressed')
    act(() => void vi.advanceTimersByTime(100))
    key(']')
    act(() => void vi.advanceTimersByTime(100))
    expect(sidebarButton()).toHaveAttribute('data-pressed')
    act(() => void vi.advanceTimersByTime(50))
    expect(sidebarButton()).not.toHaveAttribute('data-pressed')
  })

  it('shows nothing when a click runs the command', async () => {
    await renderRefund()
    fireEvent.click(sidebarButton())
    expect(sidebarButton()).not.toHaveAttribute('data-pressed')
    fireEvent.click(pen())
    expect(pen()).not.toHaveAttribute('data-pressed')
    key('h')
    expect(screen.getByRole('button', { name: 'Hand' })).toHaveAttribute('data-pressed')
  })

  it('names a command of the list on every such button, with its keys for a screen reader', async () => {
    await renderRefund()
    // The tools leave the map while a walkthrough plays.
    expect(pen()).toHaveAttribute('data-command', 'tool.pen')
    expect(pen()).toHaveAttribute('aria-keyshortcuts', 'P')
    playWalkthrough()
    const buttons = [...document.querySelectorAll('button[data-command]')]
    const ids = buttons.map((b) => b.getAttribute('data-command'))
    const expected = ['menu', 'sidebar.toggle', 'shortcuts', 'view.map', 'view.overview', 'undo', 'zoom.in', 'zoom.reset', 'walkthrough.next']
    for (const id of expected) expect(ids).toContain(id)
    for (const button of buttons) {
      const command = COMMANDS.find((c) => c.id === button.getAttribute('data-command'))
      expect(command, button.outerHTML).toBeDefined()
      // A sequence has no form in `aria-keyshortcuts`.
      if (command?.keys?.[0]?.includes(' ') === false) expect(button).toHaveAttribute('aria-keyshortcuts')
    }
  })
})
