import { expect, test } from './test.ts'
import { open, settleMap } from './helpers.ts'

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
  // Focus has left the card, so the next Escape has nothing to select.
  await expect(page.locator('.react-flow__node:focus')).toHaveCount(0)
  await expect(page.locator('[data-map-focus]')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
})

test('Escape on a focused card that is not selected selects nothing, and Enter selects it', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const selected = page.locator('.react-flow__node-card.selected')
  await expect(selected).toHaveCount(0)
  await page.locator('.react-flow__node-card').first().focus()
  await expect(page.locator('.react-flow__node-card').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(selected).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(selected).toHaveCount(1)
})
