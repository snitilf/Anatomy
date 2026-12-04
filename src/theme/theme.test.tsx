import { act, fireEvent, render, screen } from '@testing-library/react'
import { SettingsMenu } from '../app/SettingsMenu'
import { press } from '../test/press'
import { Shellless } from '../test/Shellless'
import { AppStoreProvider } from '../app/AppStoreProvider'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMatchMedia } from '../test/matchMedia'
import { THEME_KEY, getThemeMode, initTheme, setThemeMode, useTheme } from './theme'

function Shown() {
  return <p>{useTheme()}</p>
}

const SYSTEM_DARK = '(prefers-color-scheme: dark)'
const realMatchMedia = window.matchMedia

/** Makes the system theme dark or light for the test, and returns the stub whose change listeners a test can fire. */
function setSystem(theme: 'light' | 'dark') {
  const stub = stubMatchMedia((query) => theme === 'dark' && query === SYSTEM_DARK)
  window.matchMedia = stub.matchMedia
  return stub
}

afterEach(() => {
  window.matchMedia = realMatchMedia
  window.localStorage.removeItem(THEME_KEY)
  setThemeMode('dark')
})

describe('theme', () => {
  it('starts in dark and stores nothing when no theme is chosen', () => {
    window.localStorage.removeItem(THEME_KEY)
    initTheme()
    expect(getThemeMode()).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem(THEME_KEY)).toBeNull()
  })

  it('starts in dark when the system theme is light', () => {
    setSystem('light')
    window.localStorage.removeItem(THEME_KEY)
    initTheme()
    expect(getThemeMode()).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('starts in dark when the stored value is not a theme', () => {
    window.localStorage.setItem(THEME_KEY, 'sepia')
    initTheme()
    expect(getThemeMode()).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('starts in dark when storage cannot be read', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      initTheme()
    } finally {
      read.mockRestore()
    }
    expect(getThemeMode()).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('applies and remembers a chosen theme', () => {
    render(<Shown />)
    act(() => setThemeMode('light'))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(window.localStorage.getItem(THEME_KEY)).toBe('light')
    expect(screen.getByText('light')).toBeInTheDocument()

    act(() => setThemeMode('dark'))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(window.localStorage.getItem(THEME_KEY)).toBe('dark')
    expect(screen.getByText('dark')).toBeInTheDocument()
  })

  it('stores the system choice as `system`, and follows the system theme', () => {
    setSystem('light')
    render(<Shown />)
    act(() => setThemeMode('dark'))
    act(() => setThemeMode('system'))
    expect(window.localStorage.getItem(THEME_KEY)).toBe('system')
    expect(getThemeMode()).toBe('system')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(screen.getByText('light')).toBeInTheDocument()
  })

  it('reads a stored choice on start', () => {
    window.localStorage.setItem(THEME_KEY, 'light')
    initTheme()
    expect(getThemeMode()).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')

    window.localStorage.setItem(THEME_KEY, 'dark')
    initTheme()
    expect(getThemeMode()).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('follows the system theme on start when `system` is stored', () => {
    window.localStorage.setItem(THEME_KEY, 'system')
    setSystem('light')
    initTheme()
    expect(getThemeMode()).toBe('system')
    expect(document.documentElement.dataset.theme).toBe('light')

    setSystem('dark')
    initTheme()
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('follows a change of the system theme live while the choice is system, and only then', () => {
    let systemDark = false
    const stub = stubMatchMedia((query) => systemDark && query === SYSTEM_DARK)
    window.matchMedia = stub.matchMedia
    render(<Shown />)
    act(() => setThemeMode('system'))
    expect(document.documentElement.dataset.theme).toBe('light')

    systemDark = true
    act(() => stub.fire())
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(screen.getByText('dark')).toBeInTheDocument()

    systemDark = false
    act(() => stub.fire())
    expect(document.documentElement.dataset.theme).toBe('light')

    // A chosen theme ignores the system.
    act(() => setThemeMode('dark'))
    act(() => stub.fire())
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
})

describe('theme color of the page', () => {
  const COLORS = { light: '#ffffff', dark: '#1a1a1a' }
  const metas = () => [...document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]

  beforeEach(() => {
    for (const meta of metas()) meta.remove()
    for (const [scheme, content] of Object.entries(COLORS)) {
      const meta = document.createElement('meta')
      meta.name = 'theme-color'
      meta.content = content
      meta.media = `(prefers-color-scheme: ${scheme})`
      document.head.append(meta)
    }
  })

  afterEach(() => {
    for (const meta of metas()) meta.remove()
  })

  it('follows a chosen theme, whatever the system theme is, so the bar of the browser matches the page', () => {
    act(() => setThemeMode('dark'))
    expect(metas().map((m) => m.content)).toEqual([COLORS.dark, COLORS.dark])
    act(() => setThemeMode('light'))
    expect(metas().map((m) => m.content)).toEqual([COLORS.light, COLORS.light])
  })

  it('takes the color of the system theme when the choice is the system theme', () => {
    window.matchMedia = stubMatchMedia(() => false).matchMedia
    act(() => setThemeMode('dark'))
    act(() => setThemeMode('system'))
    // The stub reports a light system theme.
    expect(metas().map((m) => m.content)).toEqual([COLORS.light, COLORS.light])
  })
})

describe('settings menu', () => {
  it('switches the theme from the settings menu', async () => {
    render(
      <AppStoreProvider>
        <Shellless>
          <SettingsMenu />
        </Shellless>
      </AppStoreProvider>,
    )
    press(screen.getByRole('button', { name: 'Settings' }))
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(getThemeMode()).toBe('dark')
  })
})
