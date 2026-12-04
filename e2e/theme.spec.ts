import { chooseTheme } from './helpers.ts'
import { expect, test } from './test.ts'

function parseRgb(raw: string): [number, number, number] {
  const m = raw.match(/rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/)
  if (!m) throw new Error(`Expected rgb() string, got: ${raw}`)
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function srgbToLinear(c: number): number {
  const s = c / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function rgbToOklch(r: number, g: number, b: number): { L: number; C: number; H: number } {
  const lr = srgbToLinear(r)
  const lg = srgbToLinear(g)
  const lb = srgbToLinear(b)
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb)
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb)
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s
  const b2 = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  const C = Math.hypot(a, b2)
  let H = (Math.atan2(b2, a) * 180) / Math.PI
  if (H < 0) H += 360
  return { L, C, H }
}

test.describe('light theme values and keyboard theme switch', () => {
  test('renders white raised cards on a neutral ground and switches themes by keyboard', async ({ page }) => {
    await chooseTheme(page, 'light')
    await page.goto('/')
    await page.getByRole('button', { name: /^Anatomy itself$/ }).click()
    const card = page.locator('[data-card]').first()
    await expect(card).toBeVisible()

    const lightColors = await page.evaluate(() => {
      const cardEl = document.querySelector('[data-card]') as HTMLElement | null
      const bgEl = document.querySelector('.react-flow') as HTMLElement | null
      const probe = document.createElement('div')
      probe.style.color = 'var(--yours)'
      probe.style.backgroundColor = 'var(--bg)'
      document.body.appendChild(probe)
      const styles = getComputedStyle(probe)
      const cardBg = cardEl ? getComputedStyle(cardEl).backgroundColor : ''
      const mapBg = bgEl ? getComputedStyle(bgEl).backgroundColor : styles.backgroundColor
      const yours = styles.color
      probe.remove()
      return {
        theme: document.documentElement.dataset.theme,
        cardBg,
        mapBg: mapBg === 'rgba(0, 0, 0, 0)' ? styles.backgroundColor : mapBg,
        yours,
      }
    })

    expect(lightColors.theme).toBe('light')
    const cardOklch = rgbToOklch(...parseRgb(lightColors.cardBg))
    const bgOklch = rgbToOklch(...parseRgb(lightColors.mapBg))
    const yoursOklch = rgbToOklch(...parseRgb(lightColors.yours))

    expect(cardOklch.L).toBeGreaterThanOrEqual(0.99)
    expect(cardOklch.L - bgOklch.L).toBeGreaterThanOrEqual(0.014)
    expect(bgOklch.C).toBeLessThanOrEqual(0.001)
    expect(cardOklch.C).toBeLessThanOrEqual(0.001)
    expect(yoursOklch.H).toBeGreaterThanOrEqual(235)
    expect(yoursOklch.H).toBeLessThanOrEqual(255)

    // Keyboard path: open Settings via keyboard and switch to Dark, then back to Light.
    const settingsButton = page.getByRole('button', { name: 'Settings' })
    await settingsButton.focus()
    await page.keyboard.press('Enter')
    const darkItem = page.getByRole('menuitemradio', { name: 'Dark' })
    await expect(darkItem).toBeVisible()
    await darkItem.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await settingsButton.focus()
    await page.keyboard.press('Enter')
    const lightItem = page.getByRole('menuitemradio', { name: 'Light' })
    await expect(lightItem).toBeVisible()
    await lightItem.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  })

  test('applies the light theme end state cleanly under reduced motion', async ({ page }) => {
    await chooseTheme(page, 'light')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    await page.getByRole('button', { name: /^Anatomy itself$/ }).click()
    const card = page.locator('[data-card]').first()
    await expect(card).toBeVisible()

    const cardBg = await card.evaluate((el) => getComputedStyle(el).backgroundColor)
    const cardOklch = rgbToOklch(...parseRgb(cardBg))
    expect(cardOklch.L).toBeGreaterThanOrEqual(0.97)
  })
})

test.describe('the default theme', () => {
  for (const system of ['light', 'dark'] as const) {
    test(`is dark on the start screen and on a board, with the ${system} system theme and nothing stored`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: system })
      await page.goto('/')
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
      expect(await page.evaluate(() => localStorage.getItem('anatomy:theme'))).toBeNull()
      await page.getByRole('button', { name: /^Anatomy itself$/ }).click()
      await expect(page.locator('[data-card]').first()).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    })
  }

  test('stores system when System is chosen, follows the system theme live, and keeps it after a reload', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('menuitemradio', { name: 'System' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await page.evaluate(() => localStorage.getItem('anatomy:theme'))).toBe('system')
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  })

  test('keeps a chosen light theme after a reload, with the system theme dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/')
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('menuitemradio', { name: 'Light' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(await page.evaluate(() => localStorage.getItem('anatomy:theme'))).toBe('light')
    await page.reload()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  })
})
