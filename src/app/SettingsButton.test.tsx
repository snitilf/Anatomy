import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { press } from '../test/press'

/**
 * Each test gets fresh app modules, so the Settings menu script has not loaded yet. Testing Library and React are packages,
 * which a module reset leaves alone, so the rendered tree still uses the one React.
 */
async function mount() {
  const [{ SettingsButton }, { Shellless }, { AppStoreProvider }, { settingsMenuScript }] = await Promise.all([
    import('./SettingsButton'),
    import('../test/Shellless'),
    import('./AppStoreProvider'),
    import('./onDemand'),
  ])
  render(
    <AppStoreProvider>
      <Shellless>
        <SettingsButton />
      </Shellless>
    </AppStoreProvider>,
  )
  return { script: settingsMenuScript, button: () => screen.getByRole('button', { name: 'Settings' }) }
}

beforeEach(() => {
  vi.resetModules()
})

describe('the Settings button', () => {
  it('opens the menu when it is pressed before the menu script has loaded', async () => {
    const { script, button } = await mount()
    expect(script.loaded()).toBe(false)
    const standIn = button()
    press(standIn)
    expect(await screen.findByRole('menuitem', { name: /^Keyboard shortcuts/ })).toBeInTheDocument()
    expect(button()).not.toBe(standIn)
    expect(button()).toHaveAttribute('aria-expanded', 'true')
  })

  it('keeps the button that has the focus when the script arrives, and hands over once the focus leaves', async () => {
    const { script, button } = await mount()
    const standIn = button()
    act(() => standIn.focus())
    await act(() => script.load())
    expect(button()).toBe(standIn)
    expect(standIn).toHaveFocus()
    act(() => standIn.blur())
    expect(button()).not.toBe(standIn)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('keeps the button under the pointer when the script arrives, and hands over once the pointer leaves', async () => {
    const { script, button } = await mount()
    const standIn = button()
    fireEvent.pointerEnter(standIn)
    await act(() => script.load())
    expect(button()).toBe(standIn)
    fireEvent.pointerLeave(standIn)
    expect(button()).not.toBe(standIn)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })
})
