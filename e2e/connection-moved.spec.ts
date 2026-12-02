/// <reference lib="dom" />
import { open, pickConnection } from './helpers.ts'
import { expect, test } from './test.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'

for (const scheme of ['light', 'dark'] as const) {
  test(`names the moved end on its own line, in the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, REFUND)
    const inspector = page.getByRole('complementary', { name: 'Sidebar' })
    await pickConnection(page, 'proposes a payout')
    await expect(inspector.getByRole('heading', { name: 'proposes a payout', level: 2 })).toBeVisible()
    await inspector.getByRole('button', { name: 'To', exact: true }).click()
    await page.getByRole('option', { name: /Manager approval/ }).click()
    const to = inspector.getByRole('button', { name: 'To', exact: true })
    await expect(to).toContainText('Manager approval')
    // The old word and the strike-through are gone: "was" says both without color.
    await expect(inspector.getByText('moved', { exact: true })).toHaveCount(0)
    const was = inspector.locator('[data-was]')
    await expect(was).toHaveText('was Payout preview')
    await expect(was).toHaveCSS('text-decoration-line', 'none')
    // One line high, in the caption size, and under the new end.
    const box = (await was.boundingBox())!
    expect(box.height).toBeLessThanOrEqual(16.5)
    const end = (await to.boundingBox())!
    expect(box.y).toBeGreaterThanOrEqual(end.y + end.height - 1)
    // A name that fits the row alone is not cut.
    const clipped = await to.evaluate((el) => {
      const text = el.querySelector<HTMLElement>('span')!
      return text.scrollWidth > text.clientWidth
    })
    expect(clipped).toBe(false)
    await expect(inspector.getByRole('button', { name: 'Put back' })).toBeVisible()
  })
}
