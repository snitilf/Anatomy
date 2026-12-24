/// <reference lib="dom" />
import type { Locator, Page } from '@playwright/test'
import { open, showSidebar } from './helpers.ts'
import { openStates } from './states.ts'
import { expect, test } from './test.ts'

/*
 * What the pointer and the keys light, and when. Which look a thing has under the pointer is in its style sheet; these are
 * the rules that hold for every look.
 */

test.use({ viewport: { width: 1440, height: 900 } })

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

const ground = (el: Locator) => el.evaluate((node) => getComputedStyle(node).backgroundColor)
const fill = (el: Locator) => el.evaluate((node) => getComputedStyle(node, '::before').backgroundColor)
const place = (page: Page, name: string) => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name })

test('a button that was clicked shows its press for Enter and Space, and no ring', async ({ page }) => {
  await open(page, SHORTENER)
  const button = page.getByRole('banner').getByRole('button', { name: /^(Show|Hide) sidebar$/ })
  await button.click()
  await page.mouse.move(400, 500)
  for (const key of ['Space', 'Enter']) {
    await page.keyboard.press('Shift')
    const rest = await ground(button)
    await page.keyboard.down(key)
    expect(await ground(button), `${key} is held`).not.toBe(rest)
    expect(await button.evaluate((node) => getComputedStyle(node).boxShadow), 'no ring').toBe('none')
    await page.keyboard.up(key)
    await expect.poll(() => ground(button), `${key} is let go`).toBe(rest)
  }
})

test('a list that scrolls under a still pointer lights nothing until the pointer moves', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 500 })
  await openStates(page)
  await showSidebar(page)
  const panel = page.getByTestId('inspector')
  const box = (await panel.boundingBox())!
  const at = { x: box.x + 60, y: box.y + box.height / 2 }
  await page.mouse.move(at.x, at.y)
  const lit = () =>
    panel.evaluate(
      (root) =>
        [...root.querySelectorAll('button')].filter((b) => {
          const s = getComputedStyle(b)
          const paint = [s.backgroundColor, s.color, s.textDecorationColor, getComputedStyle(b, '::before').backgroundColor].join()
          return b.matches(':hover') && paint !== b.dataset['rest']
        }).length,
    )
  // The looks at rest, read with the pointer away.
  await page.mouse.move(400, 300)
  await panel.evaluate((root) => {
    for (const b of root.querySelectorAll('button')) {
      const s = getComputedStyle(b)
      b.dataset['rest'] = [s.backgroundColor, s.color, s.textDecorationColor, getComputedStyle(b, '::before').backgroundColor].join()
    }
  })
  await page.mouse.move(at.x, at.y)
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, 35)
    await page.waitForTimeout(150)
    expect(await lit(), `after ${i + 1} steps`).toBe(0)
  }
})

test.describe('with a finger on a laptop that also has a pointer', () => {
  test.use({ hasTouch: true })

  test('a tap leaves nothing lit', async ({ page }) => {
    await open(page, SHORTENER)
    const overview = place(page, 'Overview')
    const rest = await ground(place(page, 'Map'))
    await overview.tap()
    await expect(overview).toHaveAttribute('aria-current', 'page')
    const map = place(page, 'Map')
    const quiet = await ground(map)
    await map.tap()
    await expect(map).toHaveAttribute('aria-current', 'page')
    expect(await ground(map), 'chosen').toBe(rest)
    await overview.tap()
    // Back on a button that is not chosen: a tap that went through the old one left its hover on.
    const search = page.getByRole('banner').getByRole('button', { name: /^Search/ })
    const before = await ground(search)
    await search.tap()
    await page.keyboard.press('Escape')
    await expect.poll(() => ground(search)).toBe(before)
    expect(quiet).toBe(before)
  })
})

test('a row that is no target does not light, and the buttons in it do', async ({ page }) => {
  await open(page, SHORTENER)
  await page.locator('[data-board-menu]').click()
  const menu = page.getByRole('dialog', { name: 'Open' })
  const button = menu.getByRole('button', { name: /^Open / }).first()
  const row = menu.locator('li', { has: button }).first()
  const rest = await fill(row)
  const box = (await row.boundingBox())!
  await page.mouse.move(box.x + 60, box.y + box.height / 2, { steps: 3 })
  expect(await fill(row)).toBe(rest)
  const quiet = await ground(button)
  await button.hover()
  await expect.poll(() => ground(button)).not.toBe(quiet)
})
