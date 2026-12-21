import 'fake-indexeddb/auto'
import { render, screen } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import App from '../App'
import { boardMenu } from '../test/boardMenu'
import { keepAsLast } from '../test/keptBoard'
import { press } from '../test/press'

// The lists of the Open menu and the panel of Send to agent load on their own, as when the local server has stopped.
vi.mock('./OpenMenuLists', () => {
  throw new Error('Failed to fetch dynamically imported module')
})
vi.mock('./SendPanel', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  sessionStorage.clear()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

async function openBoard() {
  await keepAsLast(refundRaw)
  render(<App />)
  await screen.findByTestId('inspector')
}

describe('a menu of the top bar that fails to load', () => {
  it('says so for the Open menu, closes it, and the board stays', async () => {
    await openBoard()
    press(boardMenu())
    expect(await screen.findByText('The Open menu could not load.')).toBeInTheDocument()
    expect(boardMenu()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('inspector')).toBeInTheDocument()
  })

  it('says so for the Send panel, closes it, and the board stays', async () => {
    await openBoard()
    const button = screen.getByRole('button', { name: /^Send to agent/ })
    press(button)
    expect(await screen.findByText('The Send to agent panel could not load.')).toBeInTheDocument()
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByTestId('inspector')).toBeInTheDocument()
  })
})
