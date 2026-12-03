import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import App from '../App'
import { openBoardFile } from '../test/openFile'

// The map's script, held back until the test lets it arrive.
const { arrive, arrived } = vi.hoisted(() => {
  let arrive: () => void = () => undefined
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve
  })
  return { arrive, arrived }
})

vi.mock('../canvas/Canvas', async () => {
  await arrived
  return { Canvas: () => <div className="react-flow__node-card" data-testid="first-card" /> }
})

afterEach(() => {
  vi.useRealTimers()
})

it('shows the first card as soon as the map has loaded, with no wait after it', async () => {
  render(<App />)
  openBoardFile(refundRaw, 'refund-approval.board.json')
  expect(await screen.findByTestId('inspector')).toBeInTheDocument()
  expect(screen.queryByTestId('first-card')).toBeNull()

  // React holds back what a suspended tree reveals for a while after its script is there, so no timer may be needed.
  // `act` would flush that wait, so the script arrives outside it, the way it does in a browser.
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  env.IS_REACT_ACT_ENVIRONMENT = false
  try {
    vi.useFakeTimers()
    arrive()
    await vi.advanceTimersByTimeAsync(0)
    expect(screen.getByTestId('first-card')).toBeInTheDocument()
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = true
  }
})
