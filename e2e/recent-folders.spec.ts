import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Page } from '@playwright/test'
import { ticketStore } from '../scripts/release/tickets.mjs'
import { expect, test } from './test.ts'

// The folders that were opened before are cards on the home page. A folder opened by the command `anatomy` is one of them.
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
const recentList = (page: Page) => main(page).getByRole('region', { name: 'Your maps' })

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
