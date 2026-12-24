/// <reference lib="dom" />
import { open } from './helpers.ts'
import { expect, test } from './test.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'

test('the places show their keys on hover, and their name only once the bar has folded it away', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  for (const [name, keys] of [
    ['Map', ['G', 'M']],
    ['Overview', ['G', 'O']],
  ] as const) {
    await page.mouse.move(0, 400)
    const tab = page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name, exact: true })
    await expect(tab).not.toHaveAttribute('title', /.+/)
    await tab.hover()
    const tip = page.getByRole('tooltip')
    await expect(tip).toBeVisible()
    // The keys are keycaps, one per key: G, then M. The name stands on the button, so the tooltip does not repeat it.
    await expect(tip.locator('kbd kbd')).toHaveText(keys)
    await expect(tip).not.toContainText(name)
    // A bar with no room for the words leaves the icon alone, and the tooltip says the name again.
    await page.mouse.move(0, 400)
    await page.locator('[data-top-bar]').evaluate((bar) => (bar.dataset['tight'] = 'labels'))
    await tab.hover()
    await expect(tip).toContainText(name)
    await page.locator('[data-top-bar]').evaluate((bar) => delete bar.dataset['tight'])
  }
})
