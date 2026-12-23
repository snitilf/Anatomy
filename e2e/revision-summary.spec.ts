/// <reference lib="dom" />
/**
 * A revision arrives: a banner says what the agent did and stays until the user acts, the tab title counts it, the
 * Send button waits for the agent, a changed part shows its words before and after, and a file that cannot be opened leaves
 * the open board alone with a quiet warning.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { type FolderFile, openStandInFolder, reviewButton, writeStandInFile } from './helpers.ts'

const BOARD = 'e2e/fixtures/url-shortener.board.json'

type BoardFile = FolderFile & { goal: string }

const writeFile = (page: Page, name: string, text: string) => writeStandInFile(page, name, text)

async function openFolder(page: Page, file = BOARD) {
  return (await openStandInFolder(page, file)) as BoardFile
}

const banner = (page: Page) => page.getByRole('status', { name: 'Revision update' })
const problem = (page: Page) => page.getByRole('status', { name: 'Board file problem' })

test.use({ viewport: { width: 1440, height: 900 } })

test('a changed part shows its words before and after in the details, until the changes are marked seen', async ({ page }) => {
  const board = await openFolder(page)
  const next = structuredClone(board)
  next.revision = 2
  const part = next.components[2]!
  const was = part.summary
  part.summary = `${was} It also logs the request.`
  next.goal = 'Turn a long link into a short one, and count the visits.'
  await writeFile(page, 'board.json', JSON.stringify(next, null, 2))
  await expect(banner(page)).toHaveText(/^2 changes/, { timeout: 15_000 })

  await page.getByRole('group', { name: new RegExp(`^${part.label}(,|$)`) }).click()
  const panel = page.getByRole('complementary')
  const change = panel.getByRole('region', { name: 'Changed in revision 2, before and after' })
  const summary = change.getByRole('group', { name: 'Summary' })
  await expect(summary).toContainText('Before')
  await expect(summary).toContainText(was)
  await expect(summary.locator('ins')).toHaveText('It also logs the request.')
  // The words that were added are underlined and the removed ones struck through, so the change reads without color.
  await expect(summary.locator('ins')).toHaveCSS('text-decoration-line', 'underline')

  // The board's own change shows at the top of the board view.
  await panel.getByRole('button', { name: 'Board' }).click()
  const goal = panel.getByRole('region', { name: 'Changed in revision 2, before and after' }).getByRole('group', { name: 'Goal' })
  await expect(goal.locator('ins')).toContainText('and count the visits')

  // Approve changes clears it.
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Approve changes')
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('region', { name: 'Changed in revision 2, before and after' })).toHaveCount(0)
  await expect(banner(page)).toHaveCount(0)
})

for (const size of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'small window', width: 640, height: 480 },
]) {
  test(`on the Overview at ${size.name} width, a file problem sits in the page and never covers the title or the goal`, async ({ page }) => {
    const board = await openFolder(page)
    await page.setViewportSize({ width: size.width, height: size.height })
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    const overview = page.getByTestId('overview')
    await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
    const broken = structuredClone(board) as Partial<BoardFile>
    delete broken.goal
    broken.revision = 2
    await writeFile(page, 'board.json', JSON.stringify(broken))
    await expect(problem(page)).toContainText('board.json has 1 problem, so revision 1 stays open.', { timeout: 15_000 })
    // It is part of the page, so it scrolls with the page, and its box is clear of the title and the goal.
    await expect(overview.getByRole('status', { name: 'Board file problem' })).toBeVisible()
    const note = (await problem(page).boundingBox())!
    for (const part of [overview.getByRole('heading', { level: 1 }), overview.locator('p').filter({ hasText: board.goal }).first()]) {
      const box = (await part.boundingBox())!
      const apart = note.y + note.height <= box.y + 0.5 || box.y + box.height <= note.y + 0.5
      expect(apart, `the notice (${note.y}, ${note.height}) and ${JSON.stringify(box)} overlap`).toBe(true)
    }
    // Dismiss closes it and the page closes up.
    await problem(page).getByRole('button', { name: 'Dismiss' }).click()
    await expect(problem(page)).toHaveCount(0)
    // On the map it floats as before, and the Overview does not carry a second copy.
    await writeFile(page, 'board.json', JSON.stringify({ ...broken, revision: 3 }))
    await expect(problem(page)).toHaveCount(1, { timeout: 15_000 })
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
    await expect(problem(page)).toHaveCount(1)
    await expect(overview).toHaveCount(0)
  })
}

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('the banner is at rest, and its Review button works from the keyboard', async ({ page }) => {
    const board = await openFolder(page)
    const next = structuredClone(board)
    next.revision = 2
    next.components[0]!.summary = 'A new summary of the form.'
    await writeFile(page, 'board.json', JSON.stringify(next, null, 2))
    await expect(banner(page)).toBeVisible({ timeout: 15_000 })
    const rest = await banner(page).evaluate((el) => ({
      opacity: Number(getComputedStyle(el).opacity),
      running: el.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length,
    }))
    expect(rest).toEqual({ opacity: 1, running: 0 })
    await banner(page).getByRole('button', { name: 'Review' }).focus()
    await page.keyboard.press('Enter')
    await expect(banner(page)).toHaveCount(0)
    await expect(reviewButton(page)).toHaveAttribute('aria-pressed', 'true')
  })
})
