import { expect, test } from './test.ts'
import { allowStorageWrites, failASave, open } from './helpers.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'

type Box = { x: number; y: number; width: number; height: number }

const meets = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Every control and landmark of the top bar that is on screen. */
const barBoxes = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('header button, header [role="tablist"], header svg')]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height })),
  )

for (const width of [320, 360, 390, 760]) {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`the failed-save alert at ${width} px, ${scheme}`, () => {
      test.use({ viewport: { width, height: 844 }, hasTouch: true, colorScheme: scheme })

      test('floats in the notices, clear of the bar, with both ways out in reach', async ({ page }, testInfo) => {
        await open(page, REFUND)
        await failASave(page)
        const alert = page.getByRole('alert')
        await expect(alert.locator('xpath=ancestor::*[@data-notices]')).toHaveCount(1)
        await expect(page.getByRole('banner').getByRole('alert')).toHaveCount(0)

        const box = (await alert.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
        for (const other of await barBoxes(page)) expect(meets(box, other), JSON.stringify(other)).toBe(false)

        // The reason is on the screen for everyone, not only for a screen reader.
        await expect(alert.getByText('This browser is out of storage space.')).toBeVisible()
        const retry = alert.getByRole('button', { name: 'Try again' })
        const download = alert.getByRole('button', { name: 'Download a copy' })
        for (const button of [retry, download]) {
          await expect(button).toBeVisible()
          await expect(button).toBeInViewport({ ratio: 1 })
        }
        const started = page.waitForEvent('download')
        await download.tap()
        expect((await started).suggestedFilename()).toMatch(/\.json$/)
        await page.screenshot({ path: testInfo.outputPath(`alert-${width}-${scheme}.png`) })
      })
    })
  }
}

test.describe('the failed-save alert on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('is the only alert, and the bar has no save text', async ({ page }) => {
    await open(page, REFUND)
    await failASave(page)
    await expect(page.getByRole('alert')).toHaveCount(1)
    await expect(page.getByRole('banner')).not.toContainText('Not saved')
    await expect(page.getByRole('banner').getByText('Download a copy')).toBeHidden()
  })

  test('goes away when the save recovers, and focus lands on the map or the panel heading', async ({ page }) => {
    await open(page, REFUND)
    await failASave(page)
    await allowStorageWrites(page)
    await page.getByRole('alert').getByRole('button', { name: 'Try again' }).tap()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const el = document.activeElement
          if (!el || el === document.body) return 'body'
          return el.matches('.react-flow__node, .react-flow__edge, [data-unit] button, button[data-far-label], [aria-label="Sidebar"] h2') ? 'kept' : (el.outerHTML.slice(0, 80))
        }),
      )
      .toBe('kept')
  })

  test('keeps the parts of the map out from under it after the next framing', async ({ page }) => {
    await open(page, REFUND)
    await failASave(page)
    const alert = (await page.getByRole('alert').boundingBox())!
    await page.keyboard.press('Shift+1')
    await expect
      .poll(() =>
        page.evaluate(() => Math.min(...[...document.querySelectorAll('.react-flow__node-card')].map((n) => n.getBoundingClientRect().top))),
      )
      .toBeGreaterThanOrEqual(alert.y + alert.height)
  })
})

for (const width of [1100, 1440]) {
  test(`the failed-save alert stays in the top bar at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await open(page, REFUND)
    await failASave(page)
    await expect(page.getByRole('alert')).toHaveCount(1)
    await expect(page.getByRole('banner').getByRole('alert')).toHaveCount(1)
    await expect(page.locator('[data-notices]').getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('banner').getByRole('alert')).toContainText('Not saved')
  })
}
