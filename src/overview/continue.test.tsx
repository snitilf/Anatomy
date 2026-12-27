/** The button of the Overview while a walkthrough is paused: it says which step, and leads back to it. */
import { IDBFactory } from 'fake-indexeddb'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { keepAsLast } from '../test/keptBoard'
import { mapLoaded } from '../test/mapLoaded'
import { press } from '../test/press'

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  })
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  })
})

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  window.history.replaceState(null, '', '/')
  window.localStorage.clear()
})

const refund = JSON.parse(refundRaw) as {
  scenarios: { title: string; steps: { caption: string }[] }[]
  components: { id: string }[]
}
// The second walkthrough, so the button is seen to name the one that is paused and not the first.
const [first, walk] = refund.scenarios as [(typeof refund.scenarios)[number], (typeof refund.scenarios)[number]]
const total = walk.steps.length

const START = 'Start the first walkthrough'
const bar = () => screen.getByRole('region', { name: `Walkthrough: ${walk.title}` })
const toOverview = async () => {
  press(within(screen.getByRole('navigation', { name: 'Places' })).getByRole('button', { name: 'Overview' }))
  return within(await screen.findByTestId('overview'))
}

/** The app on the refund board, at the second step of its second walkthrough. */
async function atStepTwo() {
  await keepAsLast(refundRaw)
  render(<App />)
  await screen.findByTestId('inspector')
  await mapLoaded()
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${walk.title}`) }))
  fireEvent.click(screen.getByRole('button', { name: `Start ${walk.title}` }))
  fireEvent.click(within(bar()).getByRole('button', { name: 'Next' }))
}

describe('Continue on the Overview', () => {
  it('says the step and the walkthrough, and goes back to the map at it, with the focus on Next', async () => {
    await atStepTwo()
    const page = await toOverview()
    expect(page.queryByRole('button', { name: START })).not.toBeInTheDocument()
    const button = page.getByRole('button', { name: `Continue, step 2 of ${total}` })
    expect(button.parentElement).toHaveTextContent(walk.title)
    expect(button.parentElement).not.toHaveTextContent(first.title)

    fireEvent.click(button)
    await waitFor(() => expect(screen.queryByTestId('overview')).not.toBeInTheDocument())
    expect(within(bar()).getByText(walk.steps[1]!.caption)).toBeInTheDocument()
    await waitFor(() => expect(within(bar()).getByRole('button', { name: 'Next' })).toHaveFocus())
  })

  it('lets go of the part that put the walkthrough aside', async () => {
    await atStepTwo()
    fireEvent.click(document.querySelector(`.react-flow__node[data-id="${refund.components[0]!.id}"]`)!)
    expect(within(bar()).getByRole('button', { name: 'Continue' })).toBeInTheDocument()

    fireEvent.click((await toOverview()).getByRole('button', { name: `Continue, step 2 of ${total}` }))
    await waitFor(() => expect(within(bar()).getByRole('button', { name: 'Next' })).toHaveFocus())
    expect(within(bar()).getByText(walk.steps[1]!.caption)).toBeInTheDocument()
    expect(document.querySelector('.react-flow__node.selected')).toBeNull()
  })

  it('is the start button again once the walkthrough is closed', async () => {
    await atStepTwo()
    fireEvent.click(within(bar()).getByRole('button', { name: 'Close walkthrough' }))
    const page = await toOverview()
    expect(page.getByRole('button', { name: START })).toBeInTheDocument()
    expect(page.queryByRole('button', { name: /^Continue/ })).not.toBeInTheDocument()
  })
})
