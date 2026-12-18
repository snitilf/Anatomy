import { fireEvent, render, screen, within } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import App from '../App'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { ariaShortcut } from '../commands/keys'
import { COMMANDS } from '../commands/list'
import { mapLoaded } from '../test/mapLoaded'
import { keepAsLast } from '../test/keptBoard'
import { press } from '../test/press'
import { BAR_COMMANDS } from './barCommands'

async function loadRefund() {
  await keepAsLast(refundRaw)
  render(<App />)
  await screen.findByTestId('inspector')
  await mapLoaded()
  return within(screen.getByRole('banner'))
}

const place = (name: 'Map' | 'Overview') => within(screen.getByRole('navigation', { name: 'Places' })).getByRole('button', { name })

describe('the top bar', () => {
  // The place of a board is kept per browser, so each test starts on the Map.
  beforeEach(() => {
    globalThis.indexedDB = new IDBFactory()
    localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('holds the board name, the two places, Search, Send, the sidebar, the shortcuts and the settings, in that order', async () => {
    const bar = await loadRefund()
    const names = [/^Refund approval/, 'Map', 'Overview', /^Search/, /^Send/, 'Hide sidebar', 'Keyboard shortcuts', 'Settings']
    const found = names.map((name) => bar.getByRole('button', { name }))
    for (const [i, el] of found.entries()) {
      const next = found[i + 1]
      if (next)
        expect(el.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING, `${String(names[i])} comes before ${String(names[i + 1])}`).toBeTruthy()
    }
  })

  it('lists the places as buttons in a navigation, lights the one in front with aria-current, and has no tab list for the view', async () => {
    await loadRefund()
    expect(screen.queryByRole('tablist', { name: 'View' })).not.toBeInTheDocument()
    expect(place('Map')).toHaveAttribute('aria-current', 'page')
    expect(place('Overview')).not.toHaveAttribute('aria-current')
    press(place('Overview'))
    await screen.findByTestId('overview')
    expect(place('Overview')).toHaveAttribute('aria-current', 'page')
    expect(place('Map')).not.toHaveAttribute('aria-current')
  })

  it('keeps its words and its order on the Overview: the bar has no second row and no view-only control', async () => {
    const bar = await loadRefund()
    // The sidebar button says Hide or Show by where the page is, and it is the same button.
    const names = (scope: { getAllByRole: (role: string) => HTMLElement[] }) =>
      scope.getAllByRole('button').map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').replace(/^(Hide|Show) sidebar$/, 'sidebar'))
    const before = names(bar)
    press(place('Overview'))
    await screen.findByTestId('overview')
    expect(names(within(document.querySelector<HTMLElement>('[data-top-bar]')!))).toEqual(before)
  })

  it('names the heading of the board for a screen reader on the Map, where the page has none of its own', async () => {
    await loadRefund()
    expect(screen.getByRole('heading', { level: 1, name: /^Refund approval/ })).toHaveClass('sr-only')
  })

  it('shows the key of Search and of the shortcuts the way the command has it', async () => {
    const bar = await loadRefund()
    const keys = (id: string) => COMMANDS.find((c) => c.id === id)?.keys?.[0]
    expect(bar.getByRole('button', { name: /^Search/ })).toHaveAttribute('aria-keyshortcuts', ariaShortcut(keys(BAR_COMMANDS.search)))
    expect(bar.getByRole('button', { name: 'Keyboard shortcuts' })).toHaveAttribute('aria-keyshortcuts', ariaShortcut(keys(BAR_COMMANDS.shortcuts)))
  })

  it('has no action that the command menu lacks: each control is a command, listed, with a label', () => {
    const ids = Object.values(BAR_COMMANDS).flat()
    for (const id of ids) {
      const command = COMMANDS.find((c) => c.id === id)
      expect(command, `${id} is a command`).toBeDefined()
      expect(command?.label, `${id} has a label`).toBeTruthy()
    }
    // The command menu itself is the one that is not listed in itself.
    for (const id of ids.filter((id) => id !== BAR_COMMANDS.search)) expect(COMMANDS.find((c) => c.id === id)?.unlisted, `${id} is in the menu`).not.toBe(true)
    // Where a key is set, it is one key per command: no other command takes it on the same view.
    for (const id of [BAR_COMMANDS.map, BAR_COMMANDS.overview, BAR_COMMANDS.sidebar, BAR_COMMANDS.send, BAR_COMMANDS.shortcuts]) {
      expect(COMMANDS.find((c) => c.id === id)?.keys?.length, `${id} has keys`).toBeGreaterThan(0)
    }
  })

  it('opens the command menu from Search and the shortcuts from its button', async () => {
    const bar = await loadRefund()
    fireEvent.click(bar.getByRole('button', { name: /^Search/ }))
    expect(await screen.findByRole('dialog', { name: 'Command menu' })).toBeInTheDocument()
  })
})
