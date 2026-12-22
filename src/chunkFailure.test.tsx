import { IDBFactory } from 'fake-indexeddb'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../e2e/fixtures/refund-approval.board.json?raw'
import App from './App'
import { keepAsLast } from './test/keptBoard'
import { press } from './test/press'

// A script that cannot load, as when the local server has stopped.
vi.mock('./canvas/Canvas', () => {
  throw new Error('Failed to fetch dynamically imported module')
})
vi.mock('./app/HowToDialog', () => {
  throw new Error('Failed to fetch dynamically imported module')
})
vi.mock('./app/ShortcutsDialog', () => {
  throw new Error('Failed to fetch dynamically imported module')
})
vi.mock('./commands/CommandMenu', () => {
  throw new Error('Failed to fetch dynamically imported module')
})
vi.mock('./overview/OverviewPage', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

// Each test starts with a browser that keeps nothing.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

describe('a script that fails to load', () => {
  it('leaves the rest of the app working when the map cannot load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await keepAsLast(refundRaw)
    render(<App />)
    expect(await screen.findByTestId('inspector')).toBeInTheDocument()
    expect(await screen.findByText('The map could not load.')).toBeInTheDocument()
    expect(within(screen.getByTestId('inspector')).getByRole('heading', { name: (JSON.parse(refundRaw) as { title: string }).title })).toBeInTheDocument()
  })

  it('says so when the how-to dialog cannot load, and the app stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<App />)
    press(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'How to make a board' }))
    expect(await screen.findByText('The dialog could not load.')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('heading', { name: 'See your project as a map.' })).toBeInTheDocument())
    // The steps of the start page come with the same script: the examples stay without them.
    expect(screen.getByRole('button', { name: 'Anatomy itself' })).toBeInTheDocument()
  })

  it('says so when the command menu cannot load, and the app stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<App />)
    act(() => {
      fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
    })
    expect(await screen.findByText('The command menu could not load.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'See your project as a map.' })).toBeInTheDocument()
  })

  it('says so when the shortcut sheet cannot load, and the app stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<App />)
    act(() => {
      fireEvent.keyDown(document.body, { key: '?', shiftKey: true })
    })
    expect(await screen.findByText('The shortcut sheet could not load.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts', hidden: true })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'See your project as a map.' })).toBeInTheDocument()
  })

  it('says so in place of the Overview page when it cannot load, and the map is one tab away', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await keepAsLast(refundRaw)
    render(<App />)
    press(within(await screen.findByRole('navigation', { name: 'Places' })).getByRole('button', { name: 'Overview' }))
    expect(await screen.findByText('The page could not load.')).toBeInTheDocument()
    press(within(screen.getByRole('navigation', { name: 'Places' })).getByRole('button', { name: 'Map' }))
    await waitFor(() => expect(screen.queryByText('The page could not load.')).not.toBeInTheDocument())
  })
})
