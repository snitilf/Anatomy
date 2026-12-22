import { IDBFactory } from 'fake-indexeddb'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from '../App'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { keepAsLast } from '../test/keptBoard'
import { mapLoaded } from '../test/mapLoaded'
import { stubMatchMedia } from '../test/matchMedia'
import { MID } from '../app/useMid'

const realMatchMedia = window.matchMedia

/** The window below the wide layout, as the app reads it: the one media query that turns the sidebar into a drawer. */
function atMidWidth() {
  window.matchMedia = stubMatchMedia((query) => query === MID).matchMedia
}

// Each test starts with a browser that keeps nothing.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

afterEach(() => {
  window.matchMedia = realMatchMedia
})

/** The app, on the refund board that this browser kept from before. */
async function renderRefund() {
  await keepAsLast(refundRaw)
  render(<App />)
  await screen.findByTestId('inspector')
  await mapLoaded()
}

async function openMenu() {
  act(() => {
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
  })
  return within(await screen.findByRole('dialog', { name: 'Command menu' }))
}

describe('the command menu', () => {
  it('lists the drawing tools and their keys on a wide screen', async () => {
    await renderRefund()
    const menu = await openMenu()
    expect(menu.getByText('Tools')).toBeInTheDocument()
    expect(menu.getByRole('option', { name: /^Pen/ })).toBeInTheDocument()
    expect(menu.getByRole('option', { name: /^Circle/ })).toBeInTheDocument()
    expect(document.querySelectorAll('[cmdk-item] kbd').length).toBeGreaterThan(0)
  })

  it('lists the same tools and keys below the wide layout, where the sidebar is a drawer', async () => {
    atMidWidth()
    await renderRefund()
    const menu = await openMenu()
    expect(menu.getByText('Tools')).toBeInTheDocument()
    expect(menu.getByRole('option', { name: /^Pen/ })).toBeInTheDocument()
    expect(menu.getByRole('option', { name: /^Circle/ })).toBeInTheDocument()
    expect(document.querySelectorAll('[cmdk-item] kbd').length).toBeGreaterThan(0)
  })

  it('leaves Escape to an input method that is composing a word', async () => {
    await renderRefund()
    const field = (await openMenu()).getByRole('combobox')
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
    expect(screen.getByRole('dialog', { name: 'Command menu' })).toBeInTheDocument()
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument()
  })

  it('starts a drawing tool from its key below the wide layout', async () => {
    atMidWidth()
    await renderRefund()
    act(() => {
      fireEvent.keyDown(document.body, { key: 'p' })
    })
    expect(document.querySelector('[data-draw-surface]')).not.toBeNull()
  })
})
