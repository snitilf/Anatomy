import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import App from '../App'
import { press } from '../test/press'

// The Settings menu script cannot load, as when the local server has stopped.
vi.mock('./SettingsMenu', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

describe('a Settings menu that fails to load', () => {
  it('says so, keeps the button, and the app stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(<App />)
    const button = screen.getByRole('button', { name: 'Settings' })
    press(button)
    expect(await screen.findByText('The Settings menu could not load.')).toBeInTheDocument()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Settings' })).toBe(button)
    expect(screen.getByRole('heading', { name: 'Open a project folder to see its anatomy.' })).toBeInTheDocument()
  })
})
