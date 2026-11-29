/// <reference lib="dom" />
/**
 * The shape of the Review tab (design pass, decision 1.5; ledger rows S-8 and S-9).
 * Each item sits in one group only, its actions are always in view, the user's words take the full width with the
 * status on the answer's line, and the panel's headings make an outline with no skipped level.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { box, expectEdge, expectNear, fontsReady, textLeft } from './geometry.ts'
import { everyState, RELINK_TEXT, seedFolder } from './states.ts'

const DECLINED = 'Note the agent declined'
const LONG_QUESTION = 'Does the loop stop after a failed tool call?'

/**
 * The every-state board, with two overlaps the review must not show twice: the declined note's part changed after it
 * was written (so it is answered and possibly outdated), and the note whose part left the board has an answer too.
 * The answered question is a 44-character question, which fits on one line at the panel's default width.
 */
async function openReview(page: Page, size = { width: 1440, height: 900 }) {
  await page.setViewportSize(size)
  const { text, layer } = await everyState()
  const notes = (layer.notes as Record<string, unknown>[]).map((n) => {
    if (n.text === DECLINED) return { ...n, targetFingerprint: 'stale' }
    if (n.text === 'Question the agent answered') return { ...n, text: LONG_QUESTION }
    return n
  })
  const relink = notes.find((n) => n.text === RELINK_TEXT)!
  const answers = [...layer.answers, { id: relink.id, response: { respondsTo: 'feedback-state01', status: 'answered', text: 'Attach it to the store.', changed: [] } }]
  await seedFolder(page, text, { ...layer, notes, answers })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  await sidebar.getByRole('tab', { name: /^Review/ }).click()
  await expect(sidebar.getByRole('region', { name: 'Answers' })).toBeVisible()
  await fontsReady(page)
  return sidebar
}

const answers = (sidebar: Locator) => sidebar.getByRole('region', { name: 'Answers' })
const itemOf = (sidebar: Locator, words: string) => answers(sidebar).locator('li').filter({ has: sidebar.page().getByText(words, { exact: true }) })

test('an item whose answer waits is listed once, under Answers, with its outdated or relinking line there', async ({ page }) => {
  const sidebar = await openReview(page)
  // The declined note and its answer appear once in the whole panel, and the outdated line sits in its Answers item.
  await expect(sidebar.getByText(DECLINED, { exact: true })).toHaveCount(1)
  await expect(sidebar.getByText('The agent declined it.', { exact: true })).toHaveCount(1)
  await expect(itemOf(sidebar, DECLINED)).toContainText('changed after you wrote this')
  await expect(itemOf(sidebar, DECLINED).getByRole('button', { name: 'Still true' })).toBeVisible()
  // The same for the note whose part left the board: once, under Answers, with the way to attach it there.
  await expect(sidebar.getByText(RELINK_TEXT, { exact: true })).toHaveCount(1)
  await expect(itemOf(sidebar, RELINK_TEXT)).toContainText('was removed')
  await expect(itemOf(sidebar, RELINK_TEXT).getByRole('button', { name: 'Attach to' })).toBeVisible()
  // The other groups keep only what is theirs: the outdated note with no answer, and the broken link.
  await expect(sidebar.getByRole('region', { name: 'Possibly outdated' }).locator('li')).toHaveCount(1)
  await expect(sidebar.getByRole('region', { name: 'Needs relinking' }).locator('li')).toHaveCount(1)
  // And the Review tab counts each decision once: four answers, one outdated note, one broken link.
  await expect(sidebar.getByRole('tab', { name: /^Review/ })).toHaveAccessibleName(/Review 6/)
})

test('Keep, Dismiss, and Reply are in view on every answer with no hover, at once under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sidebar = await openReview(page)
  await page.mouse.move(4, 4)
  const items = answers(sidebar).locator('li')
  const count = await items.count()
  expect(count).toBe(4)
  for (let i = 0; i < count; i++) {
    for (const name of ['Keep', 'Dismiss', 'Reply']) {
      const action = items.nth(i).getByRole('button', { name })
      await expect(action).toBeVisible()
      expect(await action.evaluate((el) => getComputedStyle(el.parentElement!).opacity), `${name} on item ${i + 1}`).toBe('1')
      expect(await action.evaluate((el) => getComputedStyle(el).opacity), `${name} on item ${i + 1}`).toBe('1')
    }
  }
})

for (const size of [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const) {
  test(`the answers keep one rhythm and two edges at ${size.name}`, async ({ page }) => {
    const sidebar = await openReview(page, size)
    const region = await box(answers(sidebar))
    const items = answers(sidebar).locator('li')
    const count = await items.count()

    for (let i = 0; i < count; i++) {
      const item = items.nth(i)
      const row = item.locator('[data-review-item]')
      const words = row.locator('span[id]')
      const wordsBox = await box(words)
      const where = `${size.name}, item ${i + 1}`
      // The user's words start on the panel's edge and may use its whole width: no status column at their right.
      expectEdge(await textLeft(words), region.left, `${where}: the words`)
      expectNear(wordsBox.right, region.right, `${where}: the words' right edge`)
      // The status word, the answer, and the first action all start one lead in from the words.
      const status = item.getByText(/^(Answered|Adopted|Declined)$/)
      expectEdge(await textLeft(status), region.left + 20, `${where}: the status word`)
      expectEdge(await textLeft(item.getByText(/^(The agent \w+ it|Attach it to the store)\.$/)), region.left + 20, `${where}: the answer`)
      expectEdge(await textLeft(item.getByRole('button', { name: 'Keep' })), region.left + 20, `${where}: Keep`)
      // Items are 16 apart.
      if (i > 0) expectNear((await box(item)).top - (await box(items.nth(i - 1))).bottom, 16, `${where}: the gap to the item before`)
    }

    // A 44-character question stays on one line.
    const question = itemOf(sidebar, LONG_QUESTION).getByText(LONG_QUESTION, { exact: true })
    expect((await box(question)).height, 'the question takes one line').toBeLessThanOrEqual(21)
  })
}

test('the Review headings make an outline with no skipped level, and a count is not part of a heading name', async ({ page }) => {
  const sidebar = await openReview(page)
  const levels = await sidebar.evaluate((el) => [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1])))
  expect(levels[0], 'the panel starts with an h2').toBe(2)
  for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!, `heading ${i + 1} after heading ${i}`).toBeLessThanOrEqual(1)
  await expect(sidebar.getByRole('heading', { level: 2, name: 'Review', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('heading', { level: 3, name: 'Possibly outdated', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('heading', { level: 3, name: 'Answers', exact: true })).toBeVisible()
  // The count is still shown beside the name.
  await expect(sidebar.getByRole('region', { name: 'Answers' }).getByRole('button', { name: /^Answers/ })).toContainText('4')
})

test('J moves to the next answer, and Keep is one Tab from it', async ({ page }) => {
  const sidebar = await openReview(page)
  const rows = answers(sidebar).locator('[data-review-item]')
  await page.keyboard.press('j')
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press('j')
  const row = rows.nth(1)
  await expect(row).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(answers(sidebar).locator('li').nth(1).getByRole('button', { name: 'Keep' })).toBeFocused()
})
