/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open } from './helpers.ts'

/** What the browser paints behind the page and takes its own controls and scrollbars from. */
const look = (page: Page) =>
  page.evaluate(() => ({
    scheme: getComputedStyle(document.documentElement).colorScheme,
    ground: getComputedStyle(document.body).backgroundColor,
  }))

const DARK = { scheme: 'dark', ground: 'oklch(0.19 0.004 270)' }

// An older version could keep a choice of theme. It is ignored: there is one look.
for (const saved of [null, 'light', 'system']) {
  test(`opens in dark on a light system with ${saved ?? 'nothing'} saved, on the start screen and on a board`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
    await page.emulateMedia({ colorScheme: 'light' })
    if (saved) await page.addInitScript((value) => localStorage.setItem('anatomy:theme', value), saved)
    await page.goto('/')
    await expect(page.getByRole('button', { name: /^Anatomy itself$/ })).toBeVisible()
    expect(await look(page)).toEqual(DARK)
    await page.getByRole('button', { name: /^Anatomy itself$/ }).click()
    await expect(page.locator('[data-card]').first()).toBeVisible()
    expect(await look(page)).toEqual(DARK)
    expect(errors).toEqual([])
  })
}

test('the map keeps its dark look on a light system, and its background layer is the page ground', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await open(page, 'e2e/fixtures/refund-approval.board.json')
  const map = page.locator('.react-flow')
  await expect(map).toHaveCSS('color-scheme', 'dark')
  const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  await expect(page.locator('.react-flow__background')).toHaveCSS('background-color', ground)
})
