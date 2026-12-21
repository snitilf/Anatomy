/// <reference lib="dom" />
/**
 * Approve in the browser: one press acts at once with no dialog, a toast offers Undo, and Undo (the toast, or Cmd+Z in the
 * panel) brings back the changes, the round line and the footer. Fast presses leave one consistent state, the saved layer
 * holds the same notes as before, and a second window follows. Enter on a focused button acts once.
 */
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BrowserContext, Page, TestInfo } from '@playwright/test'
import { expect, test } from './test.ts'
import { openRemembered, openStandInFolder, reviewButton, settleMap, showReview, standInFileText, writeStandInFile, type FolderFile } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'

const BOARD = 'e2e/fixtures/url-shortener.board.json'
const SEEN = { timeout: 15_000 }

const panel = (page: Page) => page.getByRole('complementary')
const approve = (page: Page) => panel(page).getByRole('button', { name: 'Approve 3 changes' })
const changed = (page: Page) => panel(page).getByRole('region', { name: 'Changed in revision 2' })
const toast = (page: Page) => page.getByText('3 changes approved', { exact: true })
const undo = (page: Page) => page.locator('button[data-action]', { hasText: 'Undo' })

/** Revision 2 of the board: a part and its connection added, and a summary changed. Three changes. */
function revise(board: FolderFile): FolderFile {
  const next = structuredClone(board)
  next.revision = 2
  const [anchor, summarized] = next.components
  const { position: _p, ...base } = anchor!
  next.components.push({ ...base, id: 'rate-limiter', label: 'Rate limiter', summary: 'Slows down a visitor who asks too often.' })
  next.relationships.push({ ...structuredClone(next.relationships[0]!), id: 'limit-line', from: base.id, to: 'rate-limiter', label: 'checks with' })
  summarized!.summary = `${summarized!.summary} It now retries once.`
  return next
}

async function addNote(page: Page, text: string) {
  const side = panel(page)
  await side.getByRole('textbox', { name: /^Add a (note|question)$/ }).click()
  await side.getByRole('radio', { name: 'Note' }).check()
  await side.getByRole('textbox', { name: 'Add a note' }).fill(text)
  await side.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(side.getByText(text).first()).toBeVisible()
}

const savedNotes = async (page: Page) => {
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
  const text = await standInFileText(page, 'layer.json')
  return (JSON.parse(text ?? '{}') as { notes?: { id: string; text: string }[] }).notes?.map((n) => n.text).sort()
}

/** A board with a note of the user, and a revision with three changes, with the round in view. */
async function round(page: Page) {
  const board = await openStandInFolder(page, BOARD)
  await addNote(page, 'Keep this note')
  await expect.poll(() => savedNotes(page)).toEqual(['Keep this note'])
  await writeStandInFile(page, 'board.json', JSON.stringify(revise(board), null, 2))
  await expect(page.getByRole('status', { name: 'Revision update' })).toContainText('3 changes', SEEN)
  await showReview(page)
  await expect(approve(page)).toBeVisible()
}

test.use({ viewport: { width: 1440, height: 900 } })

test('Approve acts at once with no dialog, and a toast with Undo brings the round back', async ({ page }) => {
  await round(page)
  const sidebar = panel(page)
  await expect(sidebar.getByText('3 changes', { exact: true })).toBeVisible()
  await approve(page).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(toast(page)).toBeVisible()
  await expect(undo(page)).toBeVisible()
  // The changes, the footer and the round line are gone, and the head says so.
  await expect(changed(page)).toHaveCount(0)
  await expect(approve(page)).toHaveCount(0)
  await expect(sidebar.getByText('Nothing left to review.')).toBeVisible()
  await expect(reviewButton(page)).toHaveCount(0)

  await undo(page).click()
  await expect(changed(page)).toBeVisible()
  await expect(approve(page)).toBeVisible()
  await expect(sidebar.getByText('3 changes', { exact: true })).toBeVisible()
  await expect(sidebar.getByText('Nothing left to review.')).toHaveCount(0)
  await expect(reviewButton(page)).toHaveAccessibleName('Review 3 (3 changes)')
})

test('Cmd+Z with the focus in the panel brings the round back, as the toast does', async ({ page }) => {
  await round(page)
  await approve(page).click()
  await expect(approve(page)).toHaveCount(0)
  // The focus moved to the title of the panel, which is in the panel.
  await expect(panel(page).getByRole('heading', { level: 2, name: 'Review' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(changed(page)).toBeVisible()
  await expect(approve(page)).toBeVisible()
  await expect(reviewButton(page)).toHaveAccessibleName('Review 3 (3 changes)')
})

test('fast presses leave one consistent state, and the saved layer holds the notes it held before', async ({ page }) => {
  await round(page)
  const before = await savedNotes(page)
  await approve(page).dblclick()
  await expect(toast(page)).toHaveCount(1)
  await expect(approve(page)).toHaveCount(0)
  // Two quick presses on Undo: the second finds the toast gone, so it undoes nothing more.
  await undo(page).click({ clickCount: 2, delay: 20 })
  await expect(changed(page)).toBeVisible()
  await expect(approve(page)).toBeVisible()
  await expect(toast(page)).toHaveCount(0)
  expect(await savedNotes(page)).toEqual(before)
  // The same press again approves once more.
  await approve(page).click()
  await expect(changed(page)).toHaveCount(0)
  await expect(toast(page)).toHaveCount(1)
})

test('Enter on the focused footer button acts once, and the names a screen reader reads are the words', async ({ page }) => {
  await round(page)
  await approve(page).focus()
  await page.keyboard.press('Enter')
  await expect(approve(page)).toHaveCount(0)
  await expect(toast(page)).toHaveCount(1)
  await expect(undo(page)).toHaveCount(1)
  // One approve is one step: one Undo brings everything back, with the note still there.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(approve(page)).toBeVisible()
  expect(await savedNotes(page)).toEqual(['Keep this note'])
})

test('Reply opens one question on the part when Enter is pressed once, and Keep, Dismiss and Reply are named by their words', async ({ page }) => {
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await showReview(page)
  const card = panel(page).getByRole('region', { name: 'Answers' }).locator('li').filter({ hasText: 'Question the agent answered' })
  for (const name of ['Keep', 'Dismiss', 'Reply']) {
    await expect(card.getByRole('button', { name, exact: true })).toHaveAccessibleName(name)
    await expect(card.getByRole('button', { name, exact: true })).toHaveAccessibleDescription('Question the agent answered')
  }
  await card.getByRole('button', { name: 'Reply', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('textbox', { name: 'Add a question' })).toBeFocused()
  await expect(panel(page).getByRole('textbox', { name: /^Add a (note|question)$/ })).toHaveCount(1)
  // The answer still waits: Reply decides nothing.
  await showReview(page)
  await expect(card.getByRole('button', { name: 'Keep', exact: true })).toBeVisible()
})

/** Two windows on one folder on disk, through the bridge of the preview server. */
async function windows(context: BrowserContext, testInfo: TestInfo) {
  const project = testInfo.outputPath('project')
  await mkdir(join(project, '.anatomy'), { recursive: true })
  await cp(BOARD, join(project, '.anatomy', 'board.json'))
  const open = async (path?: string) => {
    const page = await context.newPage()
    if (path === undefined) await page.goto('/')
    else await openRemembered(page, path)
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await settleMap(page)
    return page
  }
  const first = await open(project)
  return { project, first, second: await open() }
}

test('Approve in one window clears the changes in the other', async ({ context }, testInfo) => {
  const { project, first, second } = await windows(context, testInfo)
  const file = join(project, '.anatomy', 'board.json')
  const board = JSON.parse(await readFile(file, 'utf8')) as FolderFile
  await writeFile(file, JSON.stringify(revise(board), null, 2))
  for (const page of [first, second]) {
    await expect(page.getByRole('status', { name: 'Revision update' })).toContainText('3 changes', SEEN)
    await showReview(page)
    await expect(changed(page)).toBeVisible()
  }
  await approve(first).click()
  await expect(changed(first)).toHaveCount(0)
  await expect(changed(second)).toHaveCount(0, SEEN)
  await expect(approve(second)).toHaveCount(0)
  await expect(panel(second).getByText('Nothing left to review.')).toBeVisible()
  await expect(reviewButton(second)).toHaveCount(0)
  // The layer on disk holds the approval once.
  const layer = JSON.parse(await readFile(join(project, '.anatomy', 'layer.json'), 'utf8')) as { reviewed?: { revision: number } }
  expect(layer.reviewed?.revision).toBe(2)
})

test('an answered note stays with its part, read only, after the agent adopted it', async ({ page }) => {
  const { text, layer } = await everyState()
  const notes = layer.notes as { id: string; text: string }[]
  const adopted = notes.find((n) => n.text === 'Note the agent adopted')!
  const answer = (layer.answers as { id: string; response: unknown }[]).find((a) => a.id === adopted.id)!
  await seedFolder(page, text, {
    ...layer,
    notes: notes.filter((n) => n !== adopted),
    answers: (layer.answers as { id: string }[]).filter((a) => a.id !== adopted.id),
    archive: [{ type: 'note', item: adopted, response: answer.response, archivedAt: '2026-11-14T00:00:00.000Z' }],
  })
  await page.goto('/')
  await page.getByRole('group', { name: /^Link store(,|$)/ }).click()
  const notesOfPart = panel(page).getByRole('region', { name: 'Notes' })
  await expect(notesOfPart).toBeVisible()
  await expect(notesOfPart.getByRole('button', { name: /^Notes/ })).toContainText('1')
  await expect(notesOfPart.getByText('Note the agent adopted', { exact: true })).toBeVisible()
  await expect(notesOfPart.getByText('The agent adopted it.', { exact: true })).toBeVisible()
  await expect(notesOfPart.getByText(/^You/)).toBeVisible()
  await expect(notesOfPart.getByText(/^Agent/)).toBeVisible()
  // Read only: nothing to edit or delete.
  await expect(notesOfPart.getByRole('button', { name: /^(Edit|Delete)/ })).toHaveCount(0)
  // The archive in Review lists it too, with its Restore.
  await showReview(page)
  await panel(page)
    .getByRole('region', { name: 'Archive' })
    .getByRole('button', { name: /^Archive/ })
    .click()
  await expect(panel(page).getByText('Note the agent adopted', { exact: true })).toHaveCount(1)
})
