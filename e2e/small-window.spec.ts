/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { open, settleMap } from './helpers.ts'

/*
 * A small desktop window, and a window at 200% browser zoom, which is 720 px wide on a 1440 px screen.
 * Below 1100 px the sidebar is a drawer over the map at every width, with the same tools and shortcuts as the wide layout.
 */

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SMALL = [
  { width: 720, height: 450 },
  { width: 640, height: 480 },
] as const

/** The page never scrolls sideways: nothing sticks out of the window. */
async function expectNoSideScroll(page: Page, what: string) {
  const over = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth)
  expect(over, `${what}: the page is no wider than the window`).toBeLessThanOrEqual(0)
}

test('at 720x450 the sidebar is a drawer over the map, and the toolbar draws', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 })
  await open(page, REFUND)
  await settleMap(page)
  const toolbar = page.getByRole('toolbar', { name: 'Whiteboard tools' })
  await expect(toolbar).toBeVisible()

  // The drawer is shut at first and opens on a selected part.
  const sidebar = page.getByTestId('inspector')
  await expect(sidebar).toHaveAttribute('data-drawer', '')
  await expect(sidebar).not.toHaveAttribute('data-open', 'true')
  await page.locator('.react-flow__node-card').first().click()
  await expect(sidebar).toHaveAttribute('data-open', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(sidebar).not.toHaveAttribute('data-open', 'true')

  // A pen stroke from the toolbar.
  await toolbar.getByRole('button', { name: 'Pen' }).click()
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  const map = (await page.locator('.react-flow').boundingBox())!
  const start = { x: map.x + 60, y: map.y + map.height - 120 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let i = 1; i <= 20; i++) await page.mouse.move(start.x + i * 5, start.y + Math.sin(i / 4) * 20)
  await page.mouse.up()
  await expect(page.locator('[data-mark]')).toHaveCount(1)
})

for (const size of SMALL) {
  test(`at ${size.width}x${size.height} no screen scrolls sideways`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.goto('/')
    await expect(page.getByRole('button', { name: /^How the Claude Code harness/ })).toBeVisible()
    await expectNoSideScroll(page, 'the start screen')

    await open(page, REFUND)
    await settleMap(page)
    await expectNoSideScroll(page, 'the map')
    await page.locator('.react-flow__node-card').first().click()
    await expect(page.getByTestId('inspector')).toHaveAttribute('data-open', 'true')
    await expectNoSideScroll(page, 'the map with the drawer')

    await page.getByRole('tab', { name: 'Overview' }).click()
    await expect(page.getByTestId('overview')).toBeVisible()
    await expectNoSideScroll(page, 'the Overview')

    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible()
    await expectNoSideScroll(page, 'the command menu')
  })
}

test('a saved sidebar state from before the phone layout went away still loads', async ({ page }) => {
  await page.addInitScript(() =>
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, width: 400, sheet: 2, groups: { notes: false } })),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await settleMap(page)
  // The docked sidebar was saved shut: it stays shut, and opens with its key.
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeVisible()
  await page.keyboard.press(']')
  await expect(page.getByTestId('inspector')).toBeVisible()
  await page.setViewportSize({ width: 720, height: 450 })
  await expect(page.getByTestId('inspector')).toHaveAttribute('data-drawer', '')
})
