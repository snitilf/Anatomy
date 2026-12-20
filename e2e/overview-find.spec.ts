import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { nextFrame, open } from './helpers.ts'
import type { Locator, Page } from '@playwright/test'

/**
 * Find in page reaches everything that is on the Overview. What is folded (the connections behind "Show all", a closed group,
 * the lists of Scope) stays in the page as `hidden="until-found"`, and a match opens the fold it is in.
 */

const ANATOMY = 'src/examples/anatomy.board.json'

interface Board {
  components: { id: string; label: string; group?: string }[]
  relationships: { id: string; label: string }[]
  scope: { includes: string[]; excludes: string[] }
}

const board = async (): Promise<Board> => JSON.parse(await readFile(ANATOMY, 'utf8')) as Board

async function toOverview(page: Page) {
  await open(page, ANATOMY)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  return page.getByTestId('overview')
}

/**
 * What the browser's find does for a hit inside `until-found` content: it fires `beforematch` on that element, then shows it.
 * `window.find` does not do this, and a test cannot press Cmd+F, so the test sends the event itself.
 */
const found = (target: Locator) => target.evaluate((el) => el.closest('[hidden="until-found"]')?.dispatchEvent(new Event('beforematch', { bubbles: true })))

const folded = (target: Locator) => target.evaluate((el) => el.closest('[hidden="until-found"]') !== null)

/** The browser knows the value: the content is skipped but not removed, which is what lets find in page search it. */
const searchable = (target: Locator) =>
  target.evaluate((el) => {
    const box = el.closest('[hidden="until-found"]')
    if (!box) return false
    const style = getComputedStyle(box)
    return style.contentVisibility === 'hidden' && style.display !== 'none'
  })

test('a connection behind Show all is in the page and folded until found', async ({ page }) => {
  const overview = await toOverview(page)
  const last = (await board()).relationships.at(-1)!
  const row = overview.locator(`[data-row="conn:${last.id}"]`)
  await expect(row).toHaveCount(1)
  expect(await folded(row)).toBe(true)
  expect(await searchable(row)).toBe(true)
  await expect(row).toBeHidden()
  const more = overview.locator('[data-section="connections"]').getByRole('button', { name: /^Show all \d+$/ })
  await expect(more).toHaveAttribute('aria-expanded', 'false')
})

test('a match in a folded connection shows all of them, and the link says so', async ({ page }) => {
  const overview = await toOverview(page)
  const last = (await board()).relationships.at(-1)!
  const row = overview.locator(`[data-row="conn:${last.id}"]`)
  await found(row)
  await expect(overview.locator('[data-section="connections"]').getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toBeVisible()
  // The state follows: Show less folds them again.
  await overview.locator('[data-section="connections"]').getByRole('button', { name: 'Show less' }).click()
  await expect(row).toBeHidden()
  expect(await folded(row)).toBe(true)
})

test('the lists of Scope are folded until found, and a match opens the list it is in', async ({ page }) => {
  const overview = await toOverview(page)
  const { scope } = await board()
  const scopeSection = overview.locator('[data-section="scope"]')
  const head = scopeSection.locator('[data-scope="excludes"]').getByRole('button', { expanded: false })
  await expect(head).toHaveCount(1)
  const item = scopeSection.getByText(scope.excludes[0]!, { exact: true })
  await expect(item).toHaveCount(1)
  expect(await folded(item)).toBe(true)
  expect(await searchable(item)).toBe(true)
  await found(item)
  await expect(scopeSection.locator('[data-scope="excludes"]').getByRole('button', { expanded: true })).toHaveCount(1)
  await expect(item).toBeVisible()
  // The other list was not asked for.
  await expect(scopeSection.locator('[data-scope="covers"]').getByRole('button', { expanded: false })).toHaveCount(1)
})

test('a closed group keeps its rows in the page, and a match opens the group', async ({ page }) => {
  const overview = await toOverview(page)
  const { components } = await board()
  const part = components.find((c) => c.group === 'marking')!
  const row = overview.locator(`[data-row="part:${part.id}"]`)
  const head = overview.locator('[data-section="parts"] [data-head="marking"]')
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await expect(row).toHaveCount(1)
  await expect(row).toBeHidden()
  expect(await folded(row)).toBe(true)
  expect(await searchable(row)).toBe(true)
  await found(row)
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toBeVisible()
})

test('a closed question group keeps its rows in the page, and a match opens the group', async ({ page }) => {
  const overview = await toOverview(page)
  const heads = overview.locator('[data-section="open"] [data-head]')
  const head = heads.first()
  const rows = overview.locator('[data-section="open"] [data-row]')
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  const row = rows.first()
  await expect(row).toBeHidden()
  expect(await searchable(row)).toBe(true)
  await found(row)
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toBeVisible()
})

test('folded rows are not reached by the arrow keys or the Tab key', async ({ page }) => {
  const overview = await toOverview(page)
  const rows = overview.locator('[data-section="connections"] [data-row]')
  const visible = rows.filter({ visible: true })
  const count = await visible.count()
  expect(count).toBeGreaterThan(1)
  await visible.last().focus()
  await page.keyboard.press('ArrowDown')
  await nextFrame(page)
  const where = await page.evaluate(() => {
    const el = document.activeElement
    return {
      folded: el?.closest('[hidden="until-found"], [inert]') !== null,
      row: el?.getAttribute('data-row') ?? '',
      section: el?.closest('[data-section]')?.getAttribute('data-section'),
    }
  })
  expect(where.folded).toBe(false)
  expect(where.section).not.toBe('connections')
  // A folded row is never the Tab stop.
  const stops = await rows.evaluateAll((els) => els.filter((el) => el.getAttribute('tabindex') === '0' && el.closest('[hidden="until-found"], [inert]')).length)
  expect(stops).toBe(0)
})

test('a row that was folded is the Tab stop once its fold is open', async ({ page }) => {
  const overview = await toOverview(page)
  const last = (await board()).relationships.at(-1)!
  const row = overview.locator(`[data-row="conn:${last.id}"]`)
  await found(row)
  await expect(row).toBeVisible()
  await row.focus()
  await expect(row).toBeFocused()
  await expect(row).toHaveAttribute('tabindex', '0')
})
