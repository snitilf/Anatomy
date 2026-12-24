/// <reference lib="dom" />
import { cardCenter, open, tokenColor } from './helpers.ts'
import { expect, test } from './test.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'

test.describe(`the edge of a card under the pointer`, () => {
  test('takes the ink of the far tile hover edge, and goes back at rest', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, REFUND)
    await page.keyboard.press('Shift+Digit0')
    const card = page.locator('.react-flow__node[data-id="policy-check"] [data-card]')
    await page.mouse.move(0, 0)
    const rest = await card.evaluate((el) => getComputedStyle(el).borderTopColor)
    const at = (await cardCenter(page, 'policy-check'))!
    await page.mouse.move(at.x, at.y)
    await expect(card).toHaveCSS('border-top-color', await tokenColor(page, '--fg-3'))
    expect(rest).not.toBe(await tokenColor(page, '--fg-3'))
    await expect(card).toHaveCSS('border-top-width', '1px')
    await page.mouse.move(0, 0)
    await expect(card).toHaveCSS('border-top-color', rest)
  })

  test('leaves the edge of a selected card as it is', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, REFUND)
    await page.keyboard.press('Shift+Digit0')
    const at = (await cardCenter(page, 'policy-check'))!
    await page.mouse.click(at.x, at.y)
    const card = page.locator('.react-flow__node[data-id="policy-check"] [data-card]')
    await expect(card).toHaveAttribute('data-selected', 'true')
    await page.mouse.move(at.x + 1, at.y + 1)
    await expect(card).toHaveCSS('border-top-color', await tokenColor(page, '--accent'))
  })
})
