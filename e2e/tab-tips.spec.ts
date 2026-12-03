/// <reference lib="dom" />
import { open } from './helpers.ts'
import { expect, test } from './test.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'

for (const scheme of ['light', 'dark'] as const) {
  test(`the places show their name and keys on hover, in the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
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
      await expect(tip).toContainText(name)
      // The keys are keycaps, one per key: G, then M.
      await expect(tip.locator('kbd kbd')).toHaveText(keys)
    }
  })
}
