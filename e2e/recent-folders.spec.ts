import { spawn, type ChildProcess } from 'node:child_process'
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Page } from '@playwright/test'
import { ticketStore } from '../scripts/release/tickets.mjs'
import { expect, test } from './test.ts'

// The folders that were opened before are listed on the start screen. A folder opened by the command `anatomy` is one of them.
// The shared preview server takes no tickets, so this file starts one of its own, as launch.spec.ts does.
const FIXTURE = 'e2e/fixtures/url-shortener.board.json'

// The tests share one server from `beforeAll`, so they stay in one worker.
test.describe.configure({ mode: 'default' })

let server: ChildProcess
let origin: string
let home: string
let code: string

/** Starts a server, on the port that the one before it had. */
async function start() {
  const port = origin ? new URL(origin).port : '0'
  // The lock of Vite keeps one preview server for a project, which the shared one is.
  server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', port, '--strictPort', '--bypass-lock'], {
    env: { ...process.env, ANATOMY_HOME: home },
  })
  let out = ''
  origin = await new Promise<string>((resolve, reject) => {
    server.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString()
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(stripVTControlCharacters(out))
      if (found) resolve(found[0])
    })
    server.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    server.once('exit', () => reject(new Error(`the server stopped: ${out}`)))
  })
}

test.beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'anatomy-recent-home-'))
  code = await realpath(await mkdtemp(join(tmpdir(), 'anatomy-recent-code-')))
  await start()
})

// A test that stops the server and fails leaves none for the next one.
test.beforeEach(async () => {
  if (server.exitCode !== null || server.signalCode !== null) await start()
})

test.afterAll(async () => {
  server?.kill()
  for (const folder of [home, code]) await rm(folder, { recursive: true, force: true, maxRetries: 5 })
})

/** A project folder with the fixture board under a title of its own, or with no board. */
async function project(name: string, title?: string): Promise<string> {
  const path = join(code, name)
  await mkdir(join(path, '.anatomy'), { recursive: true })
  const board = join(path, '.anatomy', 'board.json')
  if (title === undefined) return path
  await cp(FIXTURE, board)
  const id = title.toLowerCase().replaceAll(' ', '-')
  await writeFile(board, JSON.stringify({ ...(JSON.parse(await readFile(FIXTURE, 'utf8')) as object), id, title }))
  return path
}

const issue = (path: string) => ticketStore(home).issue(path)
const launch = async (page: Page, path: string, view = '') => page.goto(`${origin}/#open=${await issue(path)}${view}`)
const heading = (page: Page, title: string) => page.getByRole('heading', { name: title, level: 2 })
async function shows(page: Page, title: string) {
  await expect(heading(page, title)).toBeVisible()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

const main = (page: Page) => page.getByRole('main')
const recentList = (page: Page) => main(page).getByRole('region', { name: 'Recent folders' })

/** The start screen of a board that is open. */
async function toStart(page: Page) {
  await page.locator('[data-board-menu]').click()
  await page.getByRole('dialog', { name: 'Open' }).getByRole('button', { name: 'Start screen' }).click()
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
}

test('the folders that were opened are listed on the start screen, after a reload, and open with one click', async ({ page }) => {
  const shop = await project('shop', 'The shop')
  // A name with nowhere to break: its row may not push the buttons of the rows out of a small window.
  const long = await project('x'.repeat(140), 'The long name')
  const blog = await project('blog', 'The blog')
  await launch(page, long)
  await shows(page, 'The long name')
  await launch(page, shop)
  await shows(page, 'The shop')
  await launch(page, blog)
  await shows(page, 'The blog')
  await page.reload()
  await shows(page, 'The blog')
  await toStart(page)
  const rows = recentList(page).getByRole('listitem')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('blog')
  await expect(rows.nth(0)).toContainText(blog)
  await expect(rows.nth(1)).toContainText(shop)
  const wide = page.viewportSize()
  await page.setViewportSize({ width: 720, height: 450 })
  const ends = await recentList(page)
    .getByRole('button', { name: /^Open / })
    .evaluateAll((found) => found.map((button) => button.getBoundingClientRect().right))
  expect(ends).toHaveLength(3)
  for (const end of ends) expect(end).toBeLessThanOrEqual(720)
  if (wide) await page.setViewportSize(wide)
  await recentList(page).getByRole('button', { name: 'Open shop' }).click()
  await shows(page, 'The shop')
})

test('a folder that was removed says so in its row, and is taken out of the list on request', async ({ page }) => {
  const kept = await project('kept', 'The kept project')
  const lost = await project('lost', 'The lost project')
  await launch(page, lost)
  await shows(page, 'The lost project')
  await launch(page, kept)
  await shows(page, 'The kept project')
  await toStart(page)
  await expect(recentList(page).getByRole('listitem')).toHaveCount(2)
  // The folder goes while the page is open, so the list asks again when the start screen is back.
  await rm(lost, { recursive: true, force: true, maxRetries: 5 })
  await recentList(page).getByRole('button', { name: 'Open kept' }).click()
  await shows(page, 'The kept project')
  await toStart(page)
  const row = recentList(page).getByRole('listitem').filter({ hasText: 'lost' })
  await expect(row).toContainText(`Anatomy could not find the folder at ${lost}.`)
  await expect(row.getByRole('button', { name: 'Open lost' })).toHaveCount(0)
  await expect(main(page).getByText(/has no board yet/)).toHaveCount(0)
  await row.getByRole('button', { name: 'Remove from the list' }).click()
  await expect(recentList(page).getByRole('listitem')).toHaveCount(1)
  await recentList(page).getByRole('button', { name: 'Open kept' }).click()
  await shows(page, 'The kept project')
})

test('a folder that is gone when the page starts is said in place of "has no board yet"', async ({ page }) => {
  const gone = await project('vanishing', 'The vanishing project')
  await launch(page, gone)
  await shows(page, 'The vanishing project')
  await rm(gone, { recursive: true, force: true, maxRetries: 5 })
  await page.reload()
  await expect(main(page).getByRole('heading', { level: 1, name: `Anatomy could not find the folder at ${gone}.` })).toBeVisible()
  await expect(main(page).getByText('If you moved or renamed it, run anatomy in it again.')).toBeVisible()
  await expect(main(page).getByText(/has no board yet/)).toHaveCount(0)
})

test('two folders with one name show their paths and when each was opened', async ({ page }) => {
  const first = await project('one/shop', 'The first shop')
  const second = await project('two/shop', 'The second shop')
  await launch(page, first)
  await shows(page, 'The first shop')
  await launch(page, second)
  await shows(page, 'The second shop')
  await toStart(page)
  const rows = recentList(page).getByRole('listitem')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText(second)
  await expect(rows.nth(1)).toContainText(first)
  for (const row of await rows.all()) await expect(row).toContainText('Opened just now')
})

test('one folder that is named in two spellings is one entry', async ({ page }) => {
  const shop = await project('shop', 'The shop')
  await launch(page, `${shop}/`)
  await shows(page, 'The shop')
  await launch(page, shop)
  await shows(page, 'The shop')
  await toStart(page)
  await expect(recentList(page).getByRole('listitem')).toHaveCount(1)
  await expect(recentList(page).getByRole('listitem')).toContainText(shop)
  await expect(recentList(page).getByRole('listitem')).not.toContainText(`${shop}/`)
})

// The folder that closes may be the project folder itself, or one above it.
for (const closes of ['the folder itself', 'a folder above it'] as const) {
  test(`a folder that may not be read says so, and not that it could not be found (${closes})`, async ({ page }) => {
    const kept = await project('kept', 'The kept project')
    const closed = await project('closed/inside', 'The closed project')
    const shut = closes === 'the folder itself' ? closed : join(code, 'closed')
    await launch(page, closed)
    await shows(page, 'The closed project')
    await launch(page, kept)
    await shows(page, 'The kept project')
    await chmod(shut, 0o000)
    try {
      await toStart(page)
      const row = recentList(page).getByRole('listitem').filter({ hasText: 'inside' })
      await expect(row).toContainText(`Anatomy has no permission to read the folder at ${closed}.`)
      await expect(row).not.toContainText('could not find')
      // Open asks the server again, which says no again: the row keeps its words and its button.
      const [answer] = await Promise.all([
        page.waitForResponse((res) => res.url().endsWith('/__anatomy/bridge/open') && res.request().postData()?.includes(closed) === true),
        row.getByRole('button', { name: 'Open inside' }).click(),
      ])
      expect(answer.status()).toBe(403)
      expect(await answer.json()).toEqual({ error: 'denied' })
      await expect(row).toContainText('Anatomy has no permission to read the folder')
      await expect(row.getByRole('button', { name: 'Open inside' })).toBeVisible()
      await expect(main(page).getByText(/has no board yet/)).toHaveCount(0)
    } finally {
      await chmod(shut, 0o700)
    }
  })
}
