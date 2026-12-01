import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { nextFrame, open, settleMap } from './helpers.ts'

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

test('Escape clears a clicked card, and a second Escape leaves nothing selected', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const cards = page.locator('.react-flow__node-card')
  const selected = page.locator('.react-flow__node-card.selected')
  await cards.first().click()
  await expect(selected).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  // Focus has left the card for the map itself, which a screen reader names.
  await expect(page.getByRole('application', { name: 'Map of the board' })).toBeFocused()
  await page.keyboard.press('Escape')
  await nextFrame(page)
  await expect(selected).toHaveCount(0)
  await page.keyboard.press('Escape')
  await nextFrame(page)
  await expect(selected).toHaveCount(0)
})

test('Escape on a focused card that is not selected selects nothing, and Enter selects it', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const card = page.locator('.react-flow__node-card').first()
  const selected = page.locator('.react-flow__node-card.selected')
  await expect(selected).toHaveCount(0)
  await card.focus()
  await page.keyboard.press('Escape')
  await nextFrame(page)
  await expect(selected).toHaveCount(0)
  await expect(card).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(selected).toHaveCount(1)
})

test('Escape clears a connection selected with Enter, and never selects one that has the focus', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const line = page.locator('.react-flow__edge').first()
  const selected = page.locator('.react-flow__edge.selected')
  await line.focus()
  await page.keyboard.press('Escape')
  await nextFrame(page)
  await expect(selected).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(selected).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  await expect(page.getByRole('application', { name: 'Map of the board' })).toBeFocused()
  await page.keyboard.press('Escape')
  await nextFrame(page)
  await expect(selected).toHaveCount(0)
})

test('Tab after Escape goes back to the card the focus came from', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const card = page.locator('.react-flow__node-card').last()
  await card.focus()
  await page.keyboard.press('Enter')
  await expect(card).toHaveClass(/\bselected\b/)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('application', { name: 'Map of the board' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(card).toBeFocused()
  await expect(card).not.toHaveClass(/\bselected\b/)
})

/** What the map shows while it holds the focus: the ring is drawn by the map's ::after, inset. */
const mapRing = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector('[data-map-focus]')
    if (!map) return ''
    const after = getComputedStyle(map, '::after')
    return `${after.boxShadow} ${after.outlineStyle}`
  })

test('the map shows a ring after Escape, and the ring goes with Tab', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const map = page.getByRole('application', { name: 'Map of the board' })
  const card = page.locator('.react-flow__node-card').last()
  await card.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(map).toBeFocused()
  await expect.poll(() => mapRing(page)).toMatch(/inset/)
  await expect.poll(() => map.evaluate((el) => matchMedia(':focus-visible').matches || el.matches(':focus-visible'))).toBe(true)
  await page.keyboard.press('Tab')
  await expect(card).toBeFocused()
  await expect.poll(() => mapRing(page)).not.toMatch(/inset/)
})

test('a click on empty map space draws no ring', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const map = page.getByRole('application', { name: 'Map of the board' })
  const pane = page.locator('.react-flow__pane')
  const box = (await pane.boundingBox())!
  await page.mouse.click(box.x + 6, box.y + box.height - 6)
  await expect.poll(() => mapRing(page)).not.toMatch(/inset/)
  await map.focus()
  await page.mouse.click(box.x + 6, box.y + box.height - 6)
  await expect.poll(() => mapRing(page)).not.toMatch(/inset/)
})
