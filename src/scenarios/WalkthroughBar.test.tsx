import { IDBFactory } from 'fake-indexeddb'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { openOnMap } from '../test/openOnMap'
import { keepAsLast } from '../test/keptBoard'
import { mapLoaded } from '../test/mapLoaded'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  })
})

const refund = JSON.parse(refundRaw) as {
  scenarios: { id: string; title: string; steps: { caption: string; highlight: string[] }[] }[]
  components: { id: string; label: string }[]
  relationships: { id: string; from: string; to: string }[]
}
const walk = refund.scenarios[0]!

/** The app, on the refund board that this browser kept from before. */
async function renderRefund() {
  await keepAsLast(refundRaw)
  const view = render(<App />)
  await screen.findByTestId('inspector')
  await mapLoaded()
  return view
}

/** A walkthrough starts in two steps: its row opens in place, and its Start button plays it. */
function startOf(title: string) {
  const row = screen.getByRole('button', { name: new RegExp(`^${title}`) })
  if (row.getAttribute('aria-expanded') !== 'true') fireEvent.click(row)
  return screen.getByRole('button', { name: `Start ${title}` })
}

function play() {
  const button = startOf(walk.title)
  button.focus()
  fireEvent.click(button)
  return button
}

const bar = () => screen.getByRole('region', { name: `Walkthrough: ${walk.title}` })

// Each test starts with a browser that keeps nothing.
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
})

describe('walkthroughs', () => {
  it('lists the walkthroughs in the overview, with a step count', async () => {
    await renderRefund()
    const panel = screen.getByTestId('inspector')
    expect(within(panel).getByRole('heading', { name: /^Walkthroughs/ })).toBeInTheDocument()
    for (const s of refund.scenarios) expect(within(panel).getByText(s.title)).toBeInTheDocument()
    expect(within(panel).getByText(`${walk.steps.length} steps`)).toBeInTheDocument()
  })

  it('plays from the overview and shows step 1 with its caption', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    expect(player.getByText(walk.steps[0]!.caption)).toBeInTheDocument()
    expect(player.getByText(walk.steps[0]!.caption)).toHaveAttribute('aria-live', 'polite')
    // The controls name their keys in their tooltips, and Previous is off at the first step.
    expect(player.getByRole('button', { name: 'Previous' })).toHaveAttribute('aria-disabled', 'true')
  })

  it('shows the step as "1 / 5", says it in words to a screen reader, and has no line about nothing running', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    const total = walk.steps.length
    expect(player.getByText(`1 / ${total}`)).toHaveAttribute('aria-hidden', 'true')
    expect(player.getByText(`Step 1 of ${total}`)).toHaveClass('sr-only')
    // The step number is announced when it changes.
    expect(player.getByText(`Step 1 of ${total}`).closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    expect(player.queryByText('Teaching sequence. Nothing runs.')).not.toBeInTheDocument()
    fireEvent.click(player.getByRole('button', { name: 'Next' }))
    expect(player.getByText(`2 / ${total}`)).toBeInTheDocument()
    expect(player.getByText(`Step 2 of ${total}`)).toBeInTheDocument()
  })

  it('has no button named Close, and closes from Close walkthrough', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    expect(player.queryByRole('button', { name: /^Close$/ })).not.toBeInTheDocument()
    fireEvent.click(player.getByRole('button', { name: 'Close walkthrough' }))
    expect(screen.queryByRole('region', { name: /^Walkthrough:/ })).not.toBeInTheDocument()
  })

  it('tells the map it covers the bottom of it, so the camera keeps the parts of a step above it', async () => {
    await renderRefund()
    play()
    expect(bar()).toHaveAttribute('data-covers-map')
  })

  it('offers the next walkthrough on the last step, and plays it with focus on Next', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    const after = refund.scenarios[1]!
    // Not before the last step.
    expect(player.queryByRole('button', { name: /^Next: / })).not.toBeInTheDocument()
    for (let step = 1; step < walk.steps.length; step++) fireEvent.click(player.getByRole('button', { name: 'Next' }))
    const offer = player.getByRole('button', { name: `Next: ${after.title}` })
    // Done stays the main button, in its place.
    expect(player.getByRole('button', { name: 'Done' })).toBeInTheDocument()
    offer.focus()
    fireEvent.click(offer)
    const next = screen.getByRole('region', { name: `Walkthrough: ${after.title}` })
    expect(within(next).getByText(`Step 1 of ${after.steps.length}`)).toBeInTheDocument()
    expect(within(next).getByText(after.steps[0]!.caption)).toBeInTheDocument()
    await waitFor(() => expect(within(next).getByRole('button', { name: 'Next' })).toHaveFocus())
    // Its row is the open one now and stays open, so closing gives the focus to the Start in it, not to the gone offer.
    fireEvent.click(within(next).getByRole('button', { name: 'Close walkthrough' }))
    await waitFor(() => expect(screen.getByRole('button', { name: `Start ${after.title}` })).toHaveFocus())
  })

  it('gives focus back to the open row of the list where the first walkthrough started, even when a click on the next walkthrough does not focus it', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    const after = refund.scenarios[1]!
    for (let step = 1; step < walk.steps.length; step++) fireEvent.click(player.getByRole('button', { name: 'Next' }))
    // Safari and Firefox do not focus a button on a mouse click, and a click on the map takes focus out of the bar.
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(document.activeElement).toBe(document.body)
    fireEvent.click(player.getByRole('button', { name: `Next: ${after.title}` }))
    const next = screen.getByRole('region', { name: `Walkthrough: ${after.title}` })
    await waitFor(() => expect(within(next).getByRole('button', { name: 'Next' })).toHaveFocus())
    fireEvent.click(within(next).getByRole('button', { name: 'Close walkthrough' }))
    await waitFor(() => expect(screen.getByRole('button', { name: `Start ${after.title}` })).toHaveFocus())
  })

  it('offers nothing after the last walkthrough of the board', async () => {
    await renderRefund()
    const last = refund.scenarios[refund.scenarios.length - 1]!
    const button = startOf(last.title)
    fireEvent.click(button)
    const player = within(screen.getByRole('region', { name: `Walkthrough: ${last.title}` }))
    for (let step = 1; step < last.steps.length; step++) fireEvent.click(player.getByRole('button', { name: 'Next' }))
    expect(player.getByRole('button', { name: 'Done' })).toBeInTheDocument()
    expect(player.queryByRole('button', { name: /^Next: / })).not.toBeInTheDocument()
    // The title of the walkthrough stays in its place.
    expect(player.getByText(last.title)).toBeInTheDocument()
  })

  it('moves with Next, Previous, and the arrow keys, and stops at both ends', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    fireEvent.click(player.getByRole('button', { name: 'Next' }))
    expect(player.getByText(`Step 2 of ${walk.steps.length}`)).toBeInTheDocument()
    expect(player.getByText(walk.steps[1]!.caption)).toBeInTheDocument()
    fireEvent.click(player.getByRole('button', { name: 'Previous' }))
    expect(player.getByText(`Step 1 of ${walk.steps.length}`)).toBeInTheDocument()
    fireEvent.click(player.getByRole('button', { name: 'Previous' }))
    expect(player.getByText(`Step 1 of ${walk.steps.length}`)).toBeInTheDocument()

    fireEvent.keyDown(bar(), { key: 'ArrowRight' })
    fireEvent.keyDown(bar(), { key: 'ArrowRight' })
    expect(player.getByText(`Step 3 of ${walk.steps.length}`)).toBeInTheDocument()
    fireEvent.keyDown(bar(), { key: 'ArrowLeft' })
    expect(player.getByText(`Step 2 of ${walk.steps.length}`)).toBeInTheDocument()
    for (let i = 0; i < 10; i++) fireEvent.keyDown(bar(), { key: 'ArrowRight' })
    expect(player.getByText(`Step ${walk.steps.length} of ${walk.steps.length}`)).toBeInTheDocument()
  })

  it('moves focus into the player on start, and Escape closes it and returns focus to Play', async () => {
    await renderRefund()
    const button = play()
    await waitFor(() => expect(bar().contains(document.activeElement)).toBe(true))
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: /^Walkthrough:/ })).not.toBeInTheDocument()
    await waitFor(() => expect(button).toHaveFocus())
  })

  it('keeps the tooltip shut for the focus that starts a walkthrough, and shows it for a later keyboard focus', async () => {
    await renderRefund()
    play()
    const next = within(bar()).getByRole('button', { name: 'Next' })
    await waitFor(() => expect(next).toHaveFocus())
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)))
    })
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    // The same button, focused later from the keyboard, shows its tooltip: the key, because the name stands on the button.
    act(() => next.blur())
    fireEvent.keyDown(document.body, { key: 'Tab' })
    act(() => next.focus())
    expect(await screen.findByRole('tooltip')).toHaveTextContent(/^→$/)
  })

  it('names the main button Next on every step but the last', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    for (let step = 1; step < walk.steps.length; step++) {
      expect(player.getByRole('button', { name: 'Next' })).toHaveTextContent('Next')
      expect(player.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument()
      fireEvent.click(player.getByRole('button', { name: 'Next' }))
    }
    expect(player.getByText(`Step ${walk.steps.length} of ${walk.steps.length}`)).toBeInTheDocument()
  })

  it('names the last step button Done, and it closes the walkthrough', async () => {
    await renderRefund()
    const start = play()
    const player = within(bar())
    for (let step = 1; step < walk.steps.length; step++) fireEvent.click(player.getByRole('button', { name: 'Next' }))
    expect(player.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument()
    const done = player.getByRole('button', { name: 'Done' })
    // It is a live button, not a dimmed one, and it keeps the focus that Next had.
    expect(done).not.toHaveAttribute('aria-disabled')
    fireEvent.click(done)
    expect(screen.queryByRole('region', { name: /^Walkthrough:/ })).not.toBeInTheDocument()
    await waitFor(() => expect(start).toHaveFocus())
  })

  it('keeps the arrow key at the end of the walkthrough, so only Done closes it', async () => {
    await renderRefund()
    play()
    for (let i = 0; i < walk.steps.length + 3; i++) fireEvent.keyDown(bar(), { key: 'ArrowRight' })
    expect(within(bar()).getByText(`Step ${walk.steps.length} of ${walk.steps.length}`)).toBeInTheDocument()
    expect(within(bar()).getByRole('button', { name: 'Done' })).toBeInTheDocument()
  })

  it('keeps Previous as an icon button and Close as the Esc key cap, and both name themselves', async () => {
    await renderRefund()
    play()
    const player = within(bar())
    expect(player.getByRole('button', { name: 'Previous' })).toHaveTextContent('')
    expect(player.getByRole('button', { name: 'Close walkthrough' })).toHaveTextContent('Esc')
    // Moving forward turns Previous on.
    fireEvent.click(player.getByRole('button', { name: 'Next' }))
    expect(player.getByRole('button', { name: 'Previous' })).not.toHaveAttribute('aria-disabled')
  })

  it('marks the highlighted parts and dims the others', async () => {
    const { container } = await renderRefund()
    expect(container.querySelector('[data-highlighted]')).toBeNull()
    expect(container.querySelector('[data-dimmed]')).toBeNull()
    play()
    const lit = new Set(walk.steps[0]!.highlight)
    const parts = refund.components.map((c) => c.id)
    const marked = [...container.querySelectorAll<HTMLElement>('[data-id]')].filter((el) => parts.includes(el.dataset.id ?? ''))
    expect(marked.length).toBe(parts.length)
    for (const el of marked) {
      const card = el.querySelector('[data-highlighted], [data-dimmed]')
      if (lit.has(el.dataset.id ?? '')) expect(card).toHaveAttribute('data-highlighted', 'true')
      else expect(card).toHaveAttribute('data-dimmed', 'true')
    }
    fireEvent.click(within(bar()).getByRole('button', { name: 'Next' }))
    // The step lights the parts it names and both ends of the connections it follows.
    const next = new Set(walk.steps[1]!.highlight)
    for (const id of next) {
      const r = refund.relationships.find((x) => x.id === id)
      if (r) {
        next.add(r.from)
        next.add(r.to)
      }
    }
    for (const el of marked) {
      const card = el.querySelector('[data-highlighted], [data-dimmed]')
      expect(card?.hasAttribute('data-highlighted')).toBe(next.has(el.dataset.id ?? ''))
    }
    fireEvent.click(within(bar()).getByRole('button', { name: 'Close walkthrough' }))
    expect(container.querySelector('[data-highlighted]')).toBeNull()
  })
})

describe('Escape on the map', () => {
  it('gives focus to the map, not back to a card, when the button that had it disappears', async () => {
    const { container } = await renderRefund()
    const card = container.querySelector<HTMLElement>('.react-flow__node[data-id="payout-preview"]')
    expect(card).not.toBeNull()
    card!.focus()
    fireEvent.focus(card!)
    await openOnMap('Manager approval')
    const panel = screen.getByTestId('inspector')
    const back = within(screen.getByRole('navigation', { name: 'Where you are' })).getByRole('button', { current: 'location' })
    back.focus()
    fireEvent.keyDown(back, { key: 'Escape' })
    await waitFor(() => expect(within(panel).getByRole('heading', { name: /Refund approval/ })).toBeInTheDocument())
    await waitFor(() => expect(container.querySelector('[data-map-focus]')).toHaveFocus())
  })

  it('gives focus to the map when no card had it', async () => {
    const { container } = await renderRefund()
    await openOnMap('Manager approval')
    const back = within(screen.getByRole('navigation', { name: 'Where you are' })).getByRole('button', { current: 'location' })
    back.focus()
    fireEvent.keyDown(back, { key: 'Escape' })
    await waitFor(() => expect(container.querySelector('[data-map-focus]')).toHaveFocus())
  })
})

describe('the focus that starts a walkthrough', () => {
  it('shows no ring after the pointer or after Enter, and shows it to someone who moves the focus with Tab', async () => {
    await renderRefund()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    const next = () => within(bar()).getByRole('button', { name: 'Next' })
    const asked = () => focus.mock.calls[focus.mock.contexts.lastIndexOf(next())]?.[0]
    const start = startOf(walk.title)
    fireEvent.pointerDown(start)
    fireEvent.click(start)
    expect(asked()).toEqual({ preventScroll: true, focusVisible: false })
    fireEvent.keyDown(next(), { key: 'Escape' })
    const again = startOf(walk.title)
    fireEvent.keyDown(again, { key: 'Enter' })
    fireEvent.click(again)
    expect(asked()).toEqual({ preventScroll: true, focusVisible: false })
    fireEvent.keyDown(next(), { key: 'Escape' })
    fireEvent.keyDown(document.body, { key: 'Tab' })
    const third = startOf(walk.title)
    fireEvent.keyDown(third, { key: 'Enter' })
    fireEvent.click(third)
    expect(asked()).toEqual({ preventScroll: true, focusVisible: true })
    focus.mockRestore()
  })
})
