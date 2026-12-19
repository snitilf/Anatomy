/// <reference lib="dom" />
/**
 * A half-written note is never lost: it stays with what it is about, across panels, pages, reloads, and revisions, and
 * Review shows that it waits.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, openStandInFolder, pickPart, writeStandInFile, type FolderFile } from './helpers.ts'

const BOARD = 'e2e/fixtures/refund-approval.board.json'
const WORDS = 'half a thought about this'

const sidebar = (page: Page) => page.getByTestId('inspector')
const field = (page: Page) => sidebar(page).getByRole('textbox', { name: /^Add a (note|question)/ })
const card = (page: Page, id: string) => page.locator(`.react-flow__node-card[data-id="${id}"]`)
const places = (page: Page, name: 'Map' | 'Overview') => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name })

/** Selects a part by its card on the map. */
async function choose(page: Page, id: string) {
  await card(page, id).click()
  await expect(card(page, id)).toHaveClass(/selected/)
}

/** A revision that changes one summary, so the Review tab has something to show. */
function revise(board: FolderFile, revision: number): string {
  const next = structuredClone(board)
  next.revision = revision
  next.components[0]!.summary = `${next.components[0]!.summary} Changed in revision ${revision}.`
  return JSON.stringify(next, null, 2)
}

test.use({ viewport: { width: 1440, height: 900 } })

test('the words stay with their part when another part is shown', async ({ page }) => {
  await open(page, BOARD)
  await pickPart(page, 'policy-check')
  await field(page).fill(WORDS)
  await choose(page, 'payout-preview')
  await expect(field(page)).toHaveValue('')
  await choose(page, 'policy-check')
  await expect(field(page)).toHaveValue(WORDS)
})

test('the words stay when Review is opened', async ({ page }) => {
  const board = await openStandInFolder(page, BOARD)
  await writeStandInFile(page, 'board.json', revise(board, 2))
  await expect(page.getByRole('status', { name: 'Revision update' })).toBeVisible({ timeout: 15_000 })
  await pickPart(page, 'policy-check')
  await field(page).fill(WORDS)
  await sidebar(page)
    .getByRole('tab', { name: /^Review/ })
    .click()
  await sidebar(page).getByRole('tab', { name: 'Details' }).click()
  await expect(field(page)).toHaveValue(WORDS)
})

test('the words stay when the Overview is shown', async ({ page }) => {
  await open(page, BOARD)
  await pickPart(page, 'policy-check')
  await field(page).fill(WORDS)
  await places(page, 'Overview').click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await places(page, 'Map').click()
  await expect(page.getByTestId('overview')).toHaveCount(0)
  // The part is still the one shown, so an empty field means the words are gone.
  await expect(sidebar(page).getByRole('heading', { level: 2, name: 'Policy check' })).toBeVisible()
  await expect(field(page)).toHaveValue(WORDS)
})

test('the words stay with their step when the walkthrough moves on', async ({ page }) => {
  await open(page, BOARD)
  await sidebar(page)
    .getByRole('button', { name: /Approve and pay/ })
    .click()
  const bar = page.getByRole('region', { name: 'Walkthrough: Approve and pay' })
  await bar.getByRole('button', { name: 'Next' }).click()
  await field(page).fill(WORDS)
  await bar.getByRole('button', { name: 'Next' }).click()
  await expect(field(page)).toHaveValue('')
  await bar.getByRole('button', { name: 'Previous' }).click()
  await expect(field(page)).toHaveValue(WORDS)
})

test('the words are there after a reload', async ({ page }) => {
  await open(page, BOARD)
  await pickPart(page, 'policy-check')
  await field(page).fill(WORDS)
  await page.reload()
  await pickPart(page, 'policy-check')
  await expect(field(page)).toHaveValue(WORDS)
})

test('the words stay when a new revision arrives while typing', async ({ page }) => {
  const board = await openStandInFolder(page, BOARD)
  await pickPart(page, 'policy-check')
  await field(page).fill(WORDS)
  await writeStandInFile(page, 'board.json', revise(board, 2))
  await expect(page.getByRole('status', { name: 'Revision update' })).toBeVisible({ timeout: 15_000 })
  await expect(field(page)).toHaveValue(WORDS)
})

test('a note that is being changed keeps the new words while another part is shown', async ({ page }) => {
  await open(page, BOARD)
  await pickPart(page, 'policy-check')
  await field(page).fill('first words')
  await field(page).press('ControlOrMeta+Enter')
  await sidebar(page).getByRole('button', { name: 'Edit note' }).click()
  await sidebar(page).getByRole('textbox', { name: 'Edit note' }).fill(WORDS)
  await choose(page, 'payout-preview')
  await choose(page, 'policy-check')
  await expect(sidebar(page).getByRole('textbox', { name: 'Edit note' })).toHaveValue(WORDS)
})

test('a note that is being changed keeps the new words over a reload', async ({ page }) => {
  await open(page, BOARD)
  await pickPart(page, 'policy-check')
  await field(page).fill('first words')
  await field(page).press('ControlOrMeta+Enter')
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
  await sidebar(page).getByRole('button', { name: 'Edit note' }).click()
  await sidebar(page).getByRole('textbox', { name: 'Edit note' }).fill(WORDS)
  await page.reload()
  await pickPart(page, 'policy-check')
  await expect(sidebar(page).getByRole('textbox', { name: 'Edit note' })).toHaveValue(WORDS)
})

test('a note written on a step is about that step, and leads back to it', async ({ page }) => {
  await open(page, BOARD)
  const start = sidebar(page).getByRole('button', { name: /Approve and pay/ })
  await start.click()
  const bar = page.getByRole('region', { name: 'Walkthrough: Approve and pay' })
  await bar.getByRole('button', { name: 'Next' }).click()
  await field(page).fill(WORDS)
  await field(page).press('ControlOrMeta+Enter')
  await bar.getByRole('button', { name: 'Next' }).click()
  await sidebar(page)
    .getByRole('button', { name: /on Approve and pay, step 2/ })
    .click()
  await expect(sidebar(page).getByRole('heading', { name: /Notes on step 2/ })).toBeVisible()
})
