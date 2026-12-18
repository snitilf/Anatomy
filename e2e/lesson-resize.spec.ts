import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Locator, Page } from '@playwright/test'
import { openStandInFolder, showSidebar, writeStandInFile } from './helpers.ts'

const DESKTOP = { width: 1440, height: 900 }
const NARROW = { width: 720, height: 450 }

async function openHarness(page: Page) {
  await page.setViewportSize(DESKTOP)
  await page.goto('/')
  await page.getByRole('button', { name: /^How the Claude Code harness works$/ }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

/** Picks Permission check from the command menu, so its details show in the sidebar. */
async function selectPart(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Permission check')
  await menu
    .getByRole('option', { name: /^Permission check/ })
    .first()
    .click()
}

/** The lesson row in the part's details, the way a visitor reaches it: pick the part, then the row. */
async function openFromPart(page: Page, show: (page: Page) => Promise<unknown> = openHarness): Promise<Locator> {
  await show(page)
  await selectPart(page)
  await page
    .getByTestId('inspector')
    .getByRole('button', { name: /^Approval gate/ })
    .click()
  const lesson = page.getByRole('dialog', { name: 'Approval gate' })
  await expect(lesson.getByRole('group', { name: 'Controls' })).toBeVisible()
  return lesson
}

/** The lesson row in Start here on the Overview page. The sidebar beside it leaves that list to the page. */
const overviewRow = (page: Page) =>
  page
    .getByTestId('overview')
    .getByRole('region', { name: 'Start here' })
    .getByRole('button', { name: /^Approval gate/ })

/** The lesson row on the Overview page, with the sidebar open beside it. */
async function openFromOverview(page: Page): Promise<Locator> {
  await openHarness(page)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await showSidebar(page)
  await overviewRow(page).click()
  const lesson = page.getByRole('dialog', { name: 'Approval gate' })
  await expect(lesson.getByRole('group', { name: 'Controls' })).toBeVisible()
  return lesson
}

const settled = (lesson: Locator) => expect(lesson.locator('.ag[data-settled="true"]')).toBeVisible({ timeout: 15_000 })

test('a lesson opened from a part stays open, with its state, across the width where the sidebar becomes a drawer and back', async ({ page }) => {
  const lesson = await openFromPart(page)
  await lesson.getByRole('button', { name: /^Approve/ }).click()
  await expect(lesson.getByText('v1 approved · sent none', { exact: true })).toBeVisible()
  await settled(lesson)

  await page.setViewportSize(NARROW)
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Approval gate' }).getByText('v1 approved · sent none', { exact: true })).toBeVisible()
  // The lesson is one live run: it is not built again, so it is not back at its start.
  await expect(page.getByRole('dialog', { name: 'Approval gate' }).locator('.ag')).toHaveCount(1)

  await page.setViewportSize(DESKTOP)
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Approval gate' }).getByText('v1 approved · sent none', { exact: true })).toBeVisible()
})

test('Escape after a resize closes the lesson, and the lesson row is in the drawer when it opens', async ({ page }) => {
  const lesson = await openFromPart(page)
  await lesson.getByRole('button', { name: /^Approve/ }).click()
  await page.setViewportSize(NARROW)
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toHaveCount(0)
  // The row is in the closed drawer, so focus goes to the control that shows it.
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeFocused()
  await showSidebar(page)
  await expect(page.getByTestId('inspector').getByRole('button', { name: /^Approval gate/ })).toBeVisible()
})

test('a resize back to the desktop width, then Escape, returns focus to the row in the sidebar', async ({ page }) => {
  const lesson = await openFromPart(page)
  await lesson.getByRole('button', { name: /^Approve/ }).click()
  await page.setViewportSize(NARROW)
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await page.setViewportSize(DESKTOP)
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toHaveCount(0)
  const row = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: /^Approval gate/ })
  await expect(row).toBeVisible()
  await expect(row).toBeFocused()
})

test('a lesson opened from the Overview stays open across the width where the sidebar becomes a drawer, and Escape returns to its row', async ({ page }) => {
  const lesson = await openFromOverview(page)
  await lesson.getByRole('button', { name: /^Approve/ }).click()
  await expect(lesson.getByText('v1 approved · sent none', { exact: true })).toBeVisible()
  await page.setViewportSize(NARROW)
  await expect(page.getByRole('dialog', { name: 'Approval gate' }).getByText('v1 approved · sent none', { exact: true })).toBeVisible()
  await page.setViewportSize(DESKTOP)
  await expect(page.getByRole('dialog', { name: 'Approval gate' }).getByText('v1 approved · sent none', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toHaveCount(0)
  const row = overviewRow(page)
  await expect(row).toBeVisible()
  await expect(row).toBeFocused()
})

test('a resize in the middle of a send keeps the dialog, and the send ends settled', async ({ page }) => {
  const lesson = await openFromPart(page)
  await lesson.getByRole('button', { name: /^Approve/ }).click()
  await settled(lesson)
  await lesson.getByRole('button', { name: /^Send/ }).click()
  await expect(lesson.locator('.ag[data-settled="false"]')).toBeVisible()
  await page.setViewportSize(NARROW)
  const after = page.getByRole('dialog', { name: 'Approval gate' })
  await expect(after).toBeVisible()
  await settled(after)
  await expect(after.locator('[data-part="outbox"]')).toHaveAttribute('data-version', '1')
  await expect(after.locator('[data-part="pin"][data-slot="1"]')).toHaveAttribute('data-pose', 'down')
  await expect(after.getByText('v1 approved · sent v1', { exact: true })).toBeVisible()
})

test('with the part selected first, the lesson opens from the sidebar beside the Overview and focus returns to it', async ({ page }) => {
  await openHarness(page)
  await selectPart(page)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await showSidebar(page)
  // Two rows open the lesson: the sidebar's lesson card, and the lesson row in Start here on the page.
  const openers = page.locator('[data-lesson-opener="permission-check"]')
  await expect(openers).toHaveCount(2)
  await page.getByTestId('inspector').locator('[data-lesson-opener="permission-check"]').click()
  const lesson = page.getByRole('dialog', { name: 'Approval gate' })
  await expect(lesson.getByRole('group', { name: 'Controls' })).toBeVisible()
  await page.setViewportSize(NARROW)
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toHaveCount(0)
  // Below the wide layout the sidebar is a drawer that starts shut, so its card cannot take focus and focus goes to the row on the page.
  await expect(overviewRow(page)).toBeFocused()
})

test('focus does not fall to the page when the desktop sidebar is hidden and the lesson closes there', async ({ page }) => {
  await openHarness(page)
  await page.getByRole('button', { name: 'Hide sidebar' }).click()
  await page.setViewportSize(NARROW)
  await selectPart(page)
  await page
    .getByTestId('inspector')
    .getByRole('button', { name: /^Approval gate/ })
    .click()
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await page.setViewportSize(DESKTOP)
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeFocused()
})

test('opening another board while the lesson is open closes it', async ({ page }) => {
  await openFromPart(page, async () => {
    await page.setViewportSize(DESKTOP)
    await openStandInFolder(page, 'src/examples/claude-code-harness.board.json')
  })
  // The folder takes another board as a later revision.
  const other = JSON.parse(await readFile('e2e/fixtures/url-shortener.board.json', 'utf8')) as object
  await writeStandInFile(page, 'board.json', JSON.stringify({ ...other, revision: 100 }))
  await expect(page.getByRole('dialog', { name: 'Approval gate' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: /URL shortener/i }).first()).toBeVisible()
})

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('a sent version is still sent, and settled, after the resize', async ({ page }) => {
    const lesson = await openFromPart(page)
    await lesson.getByRole('button', { name: /^Approve/ }).click()
    await lesson.getByRole('button', { name: /^Send/ }).click()
    await expect(lesson.getByText('v1 approved · sent v1', { exact: true })).toBeVisible()
    await page.setViewportSize(NARROW)
    const after = page.getByRole('dialog', { name: 'Approval gate' })
    await expect(after).toBeVisible()
    await expect(after.getByText('v1 approved · sent v1', { exact: true })).toBeVisible()
    await expect(after.locator('.ag[data-settled="true"]')).toBeVisible({ timeout: 600 })
    await expect(after.locator('[data-part="outbox"]')).toHaveAttribute('data-version', '1')
  })
})
