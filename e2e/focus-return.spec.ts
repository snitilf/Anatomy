/// <reference lib="dom" />
/**
 * Focus never falls to the page after Escape in the note box, after the command menu closes, or after Dismiss on a notice.
 * It goes to the control that had it, then the selected card, then the map, and on the Overview to the page (D269).
 */
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, openStandInFolder, settleMap, showSidebar, viewport, writeStandInFile, type FolderFile } from './helpers.ts'

const BOARD = 'e2e/fixtures/url-shortener.board.json'

test.use({ viewport: { width: 1440, height: 900 } })

const map = (page: Page) => page.getByRole('application', { name: 'Map of the board' })
const selectedCard = (page: Page) => page.locator('.react-flow__node-card.selected')
const noteBox = (page: Page) => page.getByRole('complementary').getByRole('textbox', { name: /^Add a (note|question)$/ })
const bodyHasFocus = (page: Page) => page.evaluate(() => document.activeElement === document.body)
const revisionBanner = (page: Page) => page.getByRole('status', { name: 'Revision update' })
const problemBanner = (page: Page) => page.getByRole('status', { name: 'Board file problem' })

/** The next revision with one changed word, and a broken file after it, as the agent would leave them. */
async function arrive(page: Page, board: FolderFile & { revision: number }) {
  await writeStandInFile(page, 'board.json', JSON.stringify({ ...board, revision: 2, goal: `${(board as { goal?: string }).goal ?? ''} Again.` }))
  await expect(revisionBanner(page)).toBeVisible({ timeout: 15_000 })
}
async function breakFile(page: Page, board: FolderFile & { revision: number }) {
  const broken = structuredClone(board) as Record<string, unknown>
  delete broken.goal
  broken.revision = 3
  await writeStandInFile(page, 'board.json', JSON.stringify(broken))
  await expect(problemBanner(page)).toBeVisible({ timeout: 15_000 })
}

test.describe('Escape in the note box', () => {
  test('goes to the selected card, and the next Escape clears the selection and goes to the map', async ({ page }) => {
    await open(page, BOARD)
    await settleMap(page)
    await page.locator('.react-flow__node-card').first().click()
    await expect(selectedCard(page)).toHaveCount(1)
    const card = selectedCard(page)
    await noteBox(page).click()
    const before = await viewport(page)
    await page.keyboard.press('Escape')
    await expect(card).toBeFocused()
    expect(await viewport(page)).toBe(before)
    // Giving the focus to the card did not select anything new, and the key that works from a card is the next Escape.
    await page.keyboard.press('Escape')
    await expect(selectedCard(page)).toHaveCount(0)
    await expect(map(page)).toBeFocused()
  })

  test('goes to the map when no card is selected', async ({ page }) => {
    await open(page, BOARD)
    await settleMap(page)
    await expect(selectedCard(page)).toHaveCount(0)
    await noteBox(page).click()
    await page.keyboard.press('Escape')
    await expect(map(page)).toBeFocused()
    // The map takes Tab back to the card it last held, so it holds the focus for real.
    await page.keyboard.press('Tab')
    expect(await bodyHasFocus(page)).toBe(false)
  })

  test('goes to the heading of the sidebar beside the Overview', async ({ page }) => {
    await open(page, BOARD)
    await settleMap(page)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await showSidebar(page)
    const overview = page.getByTestId('overview')
    await overview.getByRole('navigation', { name: 'Overview' }).getByRole('button', { name: 'Walkthroughs' }).click()
    await noteBox(page).click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('complementary').getByRole('heading').first()).toBeFocused()
  })
})

test('the command menu opened from the note box gives focus back to the note box, with its text', async ({ page }) => {
  await open(page, BOARD)
  await settleMap(page)
  await page.locator('.react-flow__node-card').first().click()
  await noteBox(page).fill('Why a')
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeHidden()
  await expect(noteBox(page)).toBeFocused()
  // The key that only works from the box: it types there.
  await page.keyboard.type('s')
  await expect(noteBox(page)).toHaveValue('Why as')
})

test.describe('Dismiss on a notice', () => {
  const dismiss = (banner: ReturnType<typeof revisionBanner>) => banner.getByRole('button', { name: 'Dismiss' })

  test('goes to the first button of the next notice, then to the selected card, with no ring after the mouse', async ({ page }) => {
    const board = (await openStandInFolder(page, BOARD)) as FolderFile & { revision: number }
    await page.locator('.react-flow__node-card').first().click()
    await arrive(page, board)
    await breakFile(page, board)
    await dismiss(revisionBanner(page)).click()
    await expect(revisionBanner(page)).toHaveCount(0)
    await expect(dismiss(problemBanner(page))).toBeFocused()
    expect(await dismiss(problemBanner(page)).evaluate((el) => el.matches(':focus-visible'))).toBe(false)
    // The last notice goes, and the selected card has the focus. Its ring is drawn only for the keyboard.
    await dismiss(problemBanner(page)).click()
    await expect(problemBanner(page)).toHaveCount(0)
    const card = selectedCard(page)
    await expect(card).toBeFocused()
    expect(await card.evaluate((el) => el.matches(':focus-visible'))).toBe(false)
    await page.keyboard.press('Escape')
    await expect(selectedCard(page)).toHaveCount(0)
    await expect(map(page)).toBeFocused()
  })

  test('goes to the map when no card is selected', async ({ page }) => {
    const board = (await openStandInFolder(page, BOARD)) as FolderFile & { revision: number }
    await arrive(page, board)
    await dismiss(revisionBanner(page)).click()
    await expect(revisionBanner(page)).toHaveCount(0)
    await expect(map(page)).toBeFocused()
  })

  test('with the keyboard goes the same way, and the ring is drawn', async ({ page }) => {
    const board = (await openStandInFolder(page, BOARD)) as FolderFile & { revision: number }
    await arrive(page, board)
    await dismiss(revisionBanner(page)).focus()
    await page.keyboard.press('Enter')
    await expect(revisionBanner(page)).toHaveCount(0)
    await expect(map(page)).toBeFocused()
    expect(await map(page).evaluate((el) => el.matches(':focus-visible'))).toBe(true)
  })

  test('on the Overview goes to the page', async ({ page }) => {
    const board = (await openStandInFolder(page, BOARD)) as FolderFile & { revision: number }
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    const overview = page.getByTestId('overview')
    await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
    await breakFile(page, board)
    await dismiss(problemBanner(page)).click()
    await expect(problemBanner(page)).toHaveCount(0)
    await expect(overview).toBeFocused()
  })
})
