import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from '../App'
import { commandMenuScript, onDemand } from './onDemand'

describe('a component that loads on demand', () => {
  it('opens the command menu in the same render as Cmd+K once its script has loaded, so no typed key is lost', async () => {
    await commandMenuScript.load()
    render(<App />)
    act(() => {
      fireEvent.keyDown(document.body, { key: 'k', metaKey: true })
    })
    expect(screen.getByRole('dialog', { name: 'Command menu' })).toBeInTheDocument()
  })

  it('tries the script again after a load that failed', async () => {
    let calls = 0
    const script = onDemand(() => {
      calls += 1
      return calls === 1 ? Promise.reject(new Error('Failed to fetch dynamically imported module')) : Promise.resolve(() => null)
    })
    expect(await script.load()).toBe(false)
    expect(script.loaded()).toBe(false)
    expect(await script.load()).toBe(true)
    expect(script.loaded()).toBe(true)
    expect(calls).toBe(2)
  })
})
