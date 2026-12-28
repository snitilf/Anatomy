import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'

const EXAMPLES = [
  { name: /^How Claude Code works$/, title: 'How Claude Code works' },
  { name: /^How Anatomy works$/, title: 'How Anatomy works' },
  { name: /^How a language model works$/, title: 'How a language model works' },
]

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })

test.describe('the examples load when the user opens one', () => {
  for (const example of EXAMPLES) {
    test(`opens ${example.title} with the network gone, because the boards load while the page is idle`, async ({ page, context }) => {
      await page.goto('/')
      await expect(page.getByRole('button', { name: example.name })).toBeVisible()
      // The page fetches the map and the three boards after its first paint. Go offline only when all four have arrived.
      await expect
        .poll(() =>
          page.evaluate(() => {
            const done = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter((e) => e.responseEnd > 0).map((e) => e.name)
            return [
              /\/Canvas-[^/]*\.js$/,
              /\/how-anatomy-works\.board-[^/]*\.js$/,
              /\/how-claude-code-works\.board-[^/]*\.js$/,
              /\/how-language-models-work\.board-[^/]*\.js$/,
            ].every((re) => done.some((n) => re.test(n)))
          }),
        )
        .toBe(true)
      await context.setOffline(true)
      await page.getByRole('button', { name: example.name }).click()
      await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
      await expect(sidebar(page).getByRole('heading', { level: 2, name: example.title })).toBeVisible()
    })
  }

  test('says so when a board cannot load, and stays on the start screen', async ({ page }) => {
    await page.route(/\/assets\/[^/]*board[^/]*\.js$/, (route) => route.abort())
    await page.goto('/')
    await page.getByRole('button', { name: EXAMPLES[0]!.name }).click()
    await expect(page.getByText(/could not load that example/i)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'See your project as a map.' })).toBeVisible()
  })
})
