import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './test.ts'
import type { Page, TestInfo } from '@playwright/test'

// The page takes the folder bridge when the browser has no folder picker, so this file removes the picker in every engine.
// No test here sets TEST_FOLDER_KEY: the e2e build has no stand-in folder without it, so the app calls the bridge.
const FIXTURE = 'e2e/fixtures/url-shortener.board.json'
const BOARD_TITLE = 'URL shortener: create and open a short link'

interface Board {
  revision: number
  components: { id: string; label: string; position?: unknown; lesson?: unknown }[]
  relationships: { id: string; from: string; to: string; label: string }[]
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker
  })
})

/** A project folder with the fixture board in `.anatomy/board.json`. */
async function makeProject(testInfo: TestInfo): Promise<{ project: string; board: string }> {
  const project = testInfo.outputPath('project')
  await mkdir(join(project, '.anatomy'), { recursive: true })
  const board = join(project, '.anatomy', 'board.json')
  await cp(FIXTURE, board)
  return { project, board }
}

async function openByPath(page: Page, path: string) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await page.getByLabel('Folder path').fill(path)
  await page.getByLabel('Folder path').press('Enter')
}

async function opened(page: Page) {
  await expect(page.getByRole('heading', { name: BOARD_TITLE, level: 2 })).toBeVisible()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

async function addNote(page: Page, text: string) {
  const panel = page.getByRole('complementary')
  await panel.getByRole('textbox', { name: /^Add a (note|question)$/ }).click()
  await panel.getByRole('radio', { name: 'Note' }).check()
  await panel.getByRole('textbox', { name: 'Add a note' }).fill(text)
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.getByText(text).first()).toBeVisible()
}

const diskText = async (path: string) => readFile(path, 'utf8').catch(() => '')

test('opens a project by its path and shows the board', async ({ page }, testInfo) => {
  const { project } = await makeProject(testInfo)
  await openByPath(page, project)
  await opened(page)
})

test('saves a note to layer.json in the project', async ({ page }, testInfo) => {
  const { project } = await makeProject(testInfo)
  await openByPath(page, project)
  await opened(page)
  const text = `Check the short code length ${testInfo.workerIndex}`
  await addNote(page, text)
  await expect.poll(() => diskText(join(project, '.anatomy', 'layer.json'))).toContain(text)
})

test('opens a new revision that the agent writes to board.json', async ({ page }, testInfo) => {
  const { project, board } = await makeProject(testInfo)
  await openByPath(page, project)
  await opened(page)
  const next = JSON.parse(await readFile(FIXTURE, 'utf8')) as Board
  next.revision += 1
  // One new part and one new connection, so the update has something to say.
  const anchor = next.components[0]!
  const { position: _position, lesson: _lesson, ...base } = anchor
  next.components.push({ ...base, id: 'added-in-revision', label: 'Added in revision' })
  next.relationships.push({ ...structuredClone(next.relationships[0]!), id: 'added-line', from: anchor.id, to: 'added-in-revision', label: 'hands over to' })
  await writeFile(board, JSON.stringify(next))
  await expect(page.getByRole('status', { name: 'Revision update' })).toContainText(`Revision ${next.revision}:`, { timeout: 15_000 })
})

test('a reload opens the same folder with no dialog', async ({ page }, testInfo) => {
  const { project } = await makeProject(testInfo)
  await openByPath(page, project)
  await opened(page)
  await page.reload()
  await opened(page)
  await expect(page.getByRole('dialog', { name: 'Open folder' })).toHaveCount(0)
})

test('a missing path and the path of a file are refused with a reason', async ({ page }, testInfo) => {
  const { project, board } = await makeProject(testInfo)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  const field = page.getByLabel('Folder path')
  await field.fill(join(project, 'nothing-here'))
  await field.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('No folder at that path.')
  await expect(field).toHaveValue(join(project, 'nothing-here'))
  await field.fill(board)
  await field.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('That path is a file, not a folder.')
  await field.fill('relative/path')
  await field.press('Enter')
  await expect(page.getByRole('alert')).toHaveText('Type the full path.')
})

test('Send to agent writes feedback.json in the project', async ({ page }, testInfo) => {
  const { project } = await makeProject(testInfo)
  await openByPath(page, project)
  await opened(page)
  const text = `Is the short code unique? ${testInfo.workerIndex}`
  await addNote(page, text)
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Send to agent/ })
    .click()
  const popover = page.getByRole('dialog', { name: 'Send to agent' })
  await popover.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(popover.getByText(/^Sent \d+ items?$/)).toBeVisible()
  await expect.poll(() => diskText(join(project, '.anatomy', 'feedback.json'))).toContain(text)
})

test('every request of the page goes to 127.0.0.1, and no console error is left but the missing files', async ({ page }, testInfo) => {
  const hosts = new Set<string>()
  page.on('request', (request) => {
    const url = request.url()
    if (url.startsWith('data:') || url.startsWith('blob:')) return
    hosts.add(new URL(url).hostname)
  })
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    // The bridge answers 404 to a stat of a file that is not there yet, and Chrome and WebKit log each one. Firefox logs none.
    const missingFile =
      /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/.test(message.text()) &&
      new URL(message.location().url, 'http://127.0.0.1').pathname === '/__anatomy/bridge/stat'
    if (!missingFile) errors.push(`${message.text()} ${message.location().url}`)
  })
  page.on('pageerror', (error) => errors.push(error.message))
  const { project } = await makeProject(testInfo)
  await openByPath(page, project)
  await opened(page)
  await addNote(page, 'A note for the request check')
  await expect.poll(() => diskText(join(project, '.anatomy', 'layer.json'))).toContain('A note for the request check')
  expect([...hosts]).toEqual(['127.0.0.1'])
  expect(errors).toEqual([])
})

test.describe('a server that restarted', () => {
  /** The server makes a new token when it starts, so a page served before that sends a token it no longer knows. */
  async function restartServer(page: Page) {
    await page.route('**/__anatomy/bridge/**', (route) =>
      route.continue({ headers: { ...route.request().headers(), 'x-anatomy-bridge': 'a-token-of-the-old-run' } }),
    )
  }

  test('the next save tells the user once to reload, and Send says the same', async ({ page }, testInfo) => {
    const { project } = await makeProject(testInfo)
    await openByPath(page, project)
    await opened(page)
    await addNote(page, 'Saved before the restart')
    await expect.poll(() => diskText(join(project, '.anatomy', 'layer.json'))).toContain('Saved before the restart')
    await restartServer(page)
    await addNote(page, 'Written after the restart')
    const notice = page.getByRole('status', { name: 'Notice' })
    await expect(notice).toHaveText(/Anatomy was restarted\. Reload this page\./)
    await expect(page.getByRole('alert').filter({ hasText: 'Not saved' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
    // Dismissed once, it stays dismissed: the failed Send below does not bring it back.
    await notice.getByRole('button', { name: 'Dismiss' }).click()
    await page
      .getByRole('banner')
      .getByRole('button', { name: /^Send to agent/ })
      .click()
    const popover = page.getByRole('dialog', { name: 'Send to agent' })
    await popover.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(popover.getByRole('alert')).toHaveText('Anatomy was restarted. Reload this page.')
    await expect(notice).toHaveCount(0)
    expect(await diskText(join(project, '.anatomy', 'layer.json'))).not.toContain('Written after the restart')
  })
})
