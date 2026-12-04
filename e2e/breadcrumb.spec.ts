import { expect, test } from './test.ts'
import { open, pickConnection, pickPart, settleMap, viewport } from './helpers.ts'
import type { Page } from '@playwright/test'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'

/** Where the selection sits: its group, its name, and the button that clears it. It is in the bar only while something is selected. */
const trail = (page: Page) => page.getByRole('navigation', { name: 'Selection' })
const here = (page: Page) => trail(page).locator('[aria-current="location"]')

test('the trail follows the selection: group, part, and the way back', async ({ page }) => {
  await open(page, REFUND)
  // With nothing selected the name of the board is at the left end of the bar and there is no trail.
  await expect(trail(page)).toHaveCount(0)
  await expect(page.getByRole('banner').locator('[data-board-menu]')).toContainText(/Refund approval/)
  await pickPart(page, 'policy-check')
  await expect(here(page)).toHaveText('Policy check')
  await expect(trail(page).getByRole('button', { name: 'Refund logic' })).toBeVisible()
  await expect(trail(page).getByRole('button', { name: 'Back to board' })).toBeVisible()
  // The trail is not a heading, and the sidebar header still offers a way back to the board.
  await expect(trail(page).getByRole('heading')).toHaveCount(0)
  await expect(page.getByTestId('inspector').getByRole('button', { name: 'Board' })).toBeVisible()
})

test('a connection has no group segment, and a link is named by its label', async ({ page }) => {
  await open(page, REFUND)
  await pickConnection(page, 'proposes a payout')
  await expect(here(page)).toHaveText('proposes a payout')
  await expect(trail(page).getByRole('button')).toHaveCount(2)
})

test('Back to board clears the selection, and Escape still does', async ({ page }) => {
  await open(page, REFUND)
  await pickPart(page, 'policy-check')
  await trail(page).getByRole('button', { name: 'Back to board' }).focus()
  await page.keyboard.press('Enter')
  await expect(trail(page)).toHaveCount(0)
  // Focus is not lost with the button: it returns to the card that was selected.
  await expect(page.locator('.react-flow__node-card[data-id="policy-check"]')).toBeFocused()
  await expect(page.getByTestId('inspector').getByRole('heading', { level: 2, name: /Refund approval/ })).toBeVisible()
  await pickPart(page, 'policy-check')
  await page.locator('.react-flow__node-card[data-id="policy-check"]').focus()
  await page.keyboard.press('Escape')
  await expect(trail(page)).toHaveCount(0)
})

test('the group segment frames the group and keeps the selection', async ({ page }) => {
  await open(page, SIXTY)
  await pickPart(page, 'c-2')
  const part = await here(page).textContent()
  expect(part).toBeTruthy()
  await page.keyboard.press('Shift+1')
  await settleMap(page)
  const before = await viewport(page)
  await trail(page).getByRole('button', { name: 'Backend' }).click()
  await expect.poll(() => viewport(page)).not.toBe(before)
  await expect(here(page)).toHaveText(part!)
})

test('Back to board says what it does, and how to do it from the keyboard', async ({ page }) => {
  await open(page, REFUND)
  await pickPart(page, 'policy-check')
  await trail(page).getByRole('button', { name: 'Back to board' }).hover()
  const tip = page.getByRole('tooltip')
  await expect(tip).toContainText('Back to board')
  await expect(tip).toContainText('Esc')
})

test('a one-letter part holds the least width of a name and no more', async ({ page }) => {
  await open(page, 'e2e/fixtures/worst-text.board.json')
  await pickPart(page, 'a')
  const width = await here(page).evaluate((el) => el.getBoundingClientRect().width)
  // It holds the least width of a name, which is 72, and not more.
  expect(width).toBe(72)
})

/*
 * The trail never spills out of the bar: the group gives way first and the part last, and when even that does not fit
 * the whole trail goes (data-tight="trail"), which the fold sweep in top-bar.spec.ts covers.
 */
const LAPTOPS = [
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
] as const

const GROUPED = [
  { name: 'example', file: 'src/examples/claude-code-harness.board.json', part: 'permission-check', group: 'The harness' },
  { name: 'worst-text', file: 'e2e/fixtures/worst-text.board.json', part: 'jp-1', group: '認証と課金' },
] as const

for (const size of LAPTOPS) {
  for (const board of GROUPED) {
    test(`at ${size.width} px the trail fits the bar on the ${board.name} board`, async ({ page }) => {
      await page.setViewportSize(size)
      await open(page, board.file)
      await pickPart(page, board.part)
      await page.evaluate(() => document.fonts.ready.then(() => undefined))
      // The fold settles a frame after the trail first lays out, so the check is retried until it holds.
      await expect
        .poll(() =>
          page.getByRole('banner').evaluate((bar) => {
            const nav = bar.querySelector('nav[aria-label="Selection"]')
            const start = bar.querySelector('[data-start]')
            const search = [...bar.querySelectorAll('button')].find((b) => b.textContent?.startsWith('Search') || b.getAttribute('aria-keyshortcuts'))
            if (!nav || !start || !search) return 'no trail'
            const room = search.getBoundingClientRect().left
            return nav.getBoundingClientRect().right <= room && start.scrollWidth <= start.clientWidth + 1 ? 'fits' : 'spills'
          }),
        )
        .not.toBe('spills')
    })
  }
}

test('at 1280 px the example board keeps the group and the part whole; the group gives way first when the room is short', async ({ page }) => {
  const [board] = GROUPED
  await page.setViewportSize(LAPTOPS[0])
  await open(page, board.file)
  await pickPart(page, board.part)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const whole = (el: Element) => el.scrollWidth <= el.clientWidth
  await expect.poll(() => trail(page).getByRole('button', { name: board.group }).evaluate(whole), { message: 'the group crumb is whole' }).toBe(true)
  await expect.poll(() => here(page).evaluate(whole), { message: 'the part crumb is whole' }).toBe(true)

  // At a narrower window the group is the one that is cut, not the part.
  await page.setViewportSize({ width: 1000, height: 768 })
  // One read of the page decides it. Reading the count and then the part in two steps races the fold: the trail can go
  // between them, and the part locator then waits for a crumb that is no longer in the page.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const nav = document.querySelector('nav[aria-label="Selection"]')
        const part = nav?.querySelector('[aria-current="location"]')
        if (!nav || !part || !nav.checkVisibility()) return 'folded'
        return part.scrollWidth <= part.clientWidth ? 'part whole' : 'part cut'
      }),
    )
    .not.toBe('part cut')
})
