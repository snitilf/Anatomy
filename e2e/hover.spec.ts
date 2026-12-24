/// <reference lib="dom" />
import type { Locator, Page } from '@playwright/test'
import { open, quiet, showSidebar } from './helpers.ts'
import { bareSpot } from './interaction.ts'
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
  const first = panel.getByRole('button').first()
  const before = (await first.boundingBox())!.y
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, 35)
    await quiet(first)
    expect(await lit(), `after ${i + 1} steps`).toBe(0)
  }
  expect((await first.boundingBox())!.y, 'the list did scroll').toBeLessThan(before - 100)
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

test('the pointer lights a row the same in every menu, and the keys light one row at a time', async ({ page }) => {
  await open(page, SHORTENER)
  const banner = page.getByRole('banner')
  const lit = async (row: Locator) => {
    const box = (await row.boundingBox())!
    await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 3 })
    return fill(row)
  }
  await page.locator('[data-board-menu]').click()
  const inOpen = await lit(
    page
      .getByRole('dialog', { name: 'Open' })
      .getByRole('button', { name: /Claude Code harness/ })
      .last(),
  )
  await page.keyboard.press('Escape')
  await banner.getByRole('button', { name: /^Help/ }).click()
  const inHelp = await lit(page.getByRole('menuitem').last())
  await page.keyboard.press('Escape')
  await banner.getByRole('button', { name: /^Search/ }).click()
  const options = page.getByRole('option')
  const inSearch = await lit(options.nth(3))
  expect(inHelp).toBe(inOpen)
  expect(inSearch).toBe(inOpen)
  expect(inOpen).not.toBe('rgba(0, 0, 0, 0)')

  // The keys take the mark over: it is stronger, and nothing stays lit under the pointer, however far the list scrolls.
  for (let i = 0; i < 14; i++) await page.keyboard.press('ArrowDown')
  await quiet(options.first())
  const fills = await options.evaluateAll((all) => all.map((el) => getComputedStyle(el, '::before').backgroundColor).filter((c) => c !== 'rgba(0, 0, 0, 0)'))
  expect(fills).toHaveLength(1)
  expect(fills[0]).not.toBe(inOpen)
  await expect(options.nth(17)).toHaveAttribute('data-selected', 'true')
})

test('Delete keeps its color under the pointer', async ({ page }) => {
  await open(page, SHORTENER)
  await page.keyboard.press('o')
  const at = await bareSpot(page)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 4 })
  await page.mouse.up()
  const button = page.getByTestId('inspector').getByRole('button', { name: 'Delete' })
  const ink = (el: Locator) => el.evaluate((node) => getComputedStyle(node).color)
  const rest = await ink(button)
  const quietGround = await ground(button)
  await button.hover()
  await expect.poll(() => ground(button)).not.toBe(quietGround)
  expect(await ink(button)).toBe(rest)
})
