/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { fitBoard, open, settle, toFar, zoomOf } from './helpers.ts'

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

test('the line around a group box keeps its width on screen from the far view to full size', async ({ page }) => {
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  const areas = page.locator('.react-flow__node-group-area [data-hue]')
  const seen: number[] = []
  const check = async () => {
    const zoom = await zoomOf(page)
    seen.push(zoom)
    // The width that the browser gives the border, after its own rounding, as large as the map draws it.
    const widths = await areas.evaluateAll((all) => all.map((area) => Number.parseFloat(getComputedStyle(area).borderTopWidth)))
    expect(widths.length).toBeGreaterThan(0)
    for (const width of widths) {
      expect(width * zoom, `at a zoom of ${zoom}`).toBeGreaterThanOrEqual(0.66)
      expect(width * zoom, `at a zoom of ${zoom}`).toBeLessThanOrEqual(1.4)
    }
  }
  await fitBoard(page)
  expect(await toFar(page)).toBe(true)
  await check()
  for (let step = 0; step < 20 && (await zoomOf(page)) < 0.99; step++) {
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await settle(page)
    await check()
  }
  // The way in passed the far view, the title level, where the line used to fall to half a pixel, and full size.
  expect(seen.some((zoom) => zoom < 0.45)).toBe(true)
  expect(seen.some((zoom) => zoom >= 0.45 && zoom < 0.67)).toBe(true)
  expect(seen.at(-1)).toBeGreaterThanOrEqual(0.99)
})
