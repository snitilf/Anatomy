/// <reference lib="dom" />
/**
 * The changes of a revision stay marked until the reader marks them seen: across a reload, and when the agent wrote the
 * revision while the app was closed.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { openStandInFolder, standInFileText, writeStandInFile, type FolderFile } from './helpers.ts'

const BOARD = 'e2e/fixtures/url-shortener.board.json'

const banner = (page: Page) => page.getByRole('status', { name: 'Revision update' })
const part = (page: Page, label: string) => page.getByRole('group', { name: new RegExp(`^${label}(,|$)`) })

/** Revision 2: a part and its connection added, a connection removed, and a summary changed. */
function revise(board: FolderFile) {
  const next = structuredClone(board)
  next.revision = 2
  const [anchor, summarized] = next.components
  // The last connection leaves, and the walkthrough steps that highlight it drop it.
  const gone = next.relationships.pop()!
  for (const scenario of next.scenarios as { steps: { highlight: string[] }[] }[])
    for (const step of scenario.steps) step.highlight = step.highlight.filter((id) => id !== gone.id)
  const { position: _p, lesson: _l, ...base } = anchor!
  next.components.push({ ...base, id: 'rate-limiter', label: 'Rate limiter', summary: 'Slows down a visitor who asks too often.' })
  next.relationships.push({ ...structuredClone(next.relationships[0]!), id: 'limit-line', from: base.id, to: 'rate-limiter', label: 'checks with' })
  summarized!.summary = `${summarized!.summary} It now retries once.`
  return { next, gone, summarized: summarized! }
}

/** What the reader still sees of the revision: the tags on the map, the banner, and the list of changes. */
async function expectMarked(page: Page, gone: { label: string }, summarized: { label: string }) {
  await expect(part(page, 'Rate limiter').getByText('New', { exact: true })).toBeVisible()
  await expect(part(page, summarized.label).getByText('Changed', { exact: true })).toBeVisible()
  await expect(banner(page)).toContainText('Revision 2:')
  await banner(page).getByRole('button', { name: 'Review' }).click()
  const list = page.getByRole('complementary').getByRole('region', { name: 'Changed in revision 2' })
  await expect(list).toContainText('Rate limiter')
  await expect(list).toContainText(summarized.label)
  await expect(list).toContainText(gone.label)
}

test.use({ viewport: { width: 1440, height: 900 } })

test('the tags and the change list of a revision survive a reload, until the changes are marked seen', async ({ page }) => {
  const board = await openStandInFolder(page, BOARD)
  const { next, gone, summarized } = revise(board)
  await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
  await expect(banner(page)).toContainText('Revision 2:', { timeout: 15_000 })
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()

  await page.reload()
  await expect(part(page, 'Rate limiter')).toBeVisible()
  await expectMarked(page, gone, { label: summarized.label })

  await page.reload()
  await expect(part(page, 'Rate limiter').getByText('New', { exact: true })).toBeVisible()

  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Mark changes seen')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-revision], [data-edge-revision]')).toHaveCount(0)
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()

  await page.reload()
  await expect(part(page, 'Rate limiter')).toBeVisible()
  await expect(page.locator('[data-revision], [data-edge-revision]')).toHaveCount(0)
  await expect(banner(page)).toHaveCount(0)
})

test('a revision written while the app was closed opens with its banner, tags, and change list', async ({ page }) => {
  const board = await openStandInFolder(page, BOARD)
  // The first open saves the board the reader has seen next to the layer.
  await expect.poll(() => standInFileText(page, 'layer.json')).toContain('"reviewed"')
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()

  // Leave the app, so nothing watches the folder, and write the revision as the agent would.
  await page.goto('/favicon.svg')
  const { next, gone, summarized } = revise(board)
  await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))

  await page.goto('/')
  await expect(part(page, 'Rate limiter')).toBeVisible()
  await expectMarked(page, gone, { label: summarized.label })
})
