import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Page } from '@playwright/test'
import { ticketStore } from '../scripts/release/tickets.mjs'
import { expect, test } from './test.ts'

// The command `anatomy` writes a launch ticket into the app data folder and opens the page with it. Here the test is the command.
// The shared preview server takes no tickets, so this file starts one of its own, on the same build and a free port, with a
// temporary app data folder. These tests run in a browser with a folder picker: a launched folder takes the bridge all the same.
const FIXTURE = 'e2e/fixtures/url-shortener.board.json'
const USED = 'That link was used already, or is older than 5 minutes. Run anatomy again.'

// The tests share one server from `beforeAll`, so they stay in one worker.
test.describe.configure({ mode: 'default' })

let server: ChildProcess
let origin: string
let home: string
let code: string

test.beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'anatomy-launch-home-'))
  code = await realpath(await mkdtemp(join(tmpdir(), 'anatomy-launch-code-')))
  // The lock of Vite keeps one preview server for a project, which the shared one is.
  server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', '0', '--bypass-lock'], {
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
})

test.afterAll(async () => {
  server?.kill()
  await rm(home, { recursive: true, force: true })
  await rm(code, { recursive: true, force: true })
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
const notice = (page: Page) => page.getByRole('status', { name: 'Notice' })

test('a ticket opens the board of its folder, leaves the address, and a reload opens the folder again', async ({ page }) => {
  const entries: string[] = []
  page.on('request', (request) => entries.push(request.url()))
  await launch(page, await project('shop', 'The shop'))
  await shows(page, 'The shop')
  expect(page.url()).toBe(`${origin}/`)
  expect(await page.evaluate(() => typeof window.showDirectoryPicker)).toBe('function')
  await page.reload()
  await shows(page, 'The shop')
  // The ticket is in the body of one request and in no address.
  expect(entries.filter((url) => /open=/.test(url.replace(/#.*/, '')))).toEqual([])
  expect(entries.filter((url) => url.endsWith('/ticket'))).toHaveLength(1)
})

test('the folder of the ticket takes notes, also when its name ends with a space', async ({ page }) => {
  const path = await project('shop ', 'A shop with a space')
  await launch(page, path)
  await shows(page, 'A shop with a space')
  const panel = page.getByRole('complementary')
  await panel.getByRole('textbox', { name: /^Add a (note|question)$/ }).click()
  await panel.getByRole('radio', { name: 'Note' }).check()
  await panel.getByRole('textbox', { name: 'Add a note' }).fill('Kept in the folder')
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect.poll(() => readFile(join(path, '.anatomy', 'layer.json'), 'utf8').catch(() => '')).toContain('Kept in the folder')
  await page.reload()
  await shows(page, 'A shop with a space')
})

test('a ticket beside the name of a view opens its folder as a ticket alone does', async ({ page }) => {
  await launch(page, await project('seen', 'The seen project'), '&overview')
  await shows(page, 'The seen project')
  expect(page.url()).toBe(`${origin}/`)
})

test('two tabs keep two folders over a reload, and so does a copy of a tab', async ({ context, page }) => {
  const shop = await project('one', 'The first project')
  const blog = await project('two', 'The second project')
  await launch(page, shop)
  await shows(page, 'The first project')
  const other = await context.newPage()
  await launch(other, blog)
  await shows(other, 'The second project')
  await page.reload()
  await shows(page, 'The first project')
  await other.reload()
  await shows(other, 'The second project')
  // `window.open` copies the storage of the tab, as Duplicate tab does.
  const [copy] = await Promise.all([context.waitForEvent('page'), page.evaluate(() => void window.open('/'))])
  await shows(copy, 'The first project')
})

test('a used ticket says so and opens nothing, and the other pages of the browser are not touched', async ({ context, page }) => {
  const ticket = await issue(await project('used', 'The used project'))
  await page.goto(`${origin}/#open=${ticket}`)
  await shows(page, 'The used project')
  const stranger = await context.browser()!.newContext()
  const second = await stranger.newPage()
  await second.goto(`${origin}/#open=${ticket}`)
  await expect(notice(second)).toContainText(USED)
  await expect(heading(second, 'The used project')).toHaveCount(0)
  expect(second.url()).toBe(`${origin}/`)
  await stranger.close()
})

test('an address with a ticket in a tab that is open opens its folder there', async ({ page }) => {
  await launch(page, await project('before', 'The project before'))
  await shows(page, 'The project before')
  // Only the part after `#` differs, so the browser loads nothing by itself.
  await launch(page, await project('after', 'The project after'))
  await shows(page, 'The project after')
  expect(page.url()).toBe(`${origin}/`)
})

test('a ticket that is no ticket leaves the address and is ignored', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (request) => asked.push(new URL(request.url()).pathname))
  await page.goto(`${origin}/#open=/etc/passwd`)
  await expect(page.getByText('Open a project folder to see its anatomy.')).toBeVisible()
  expect(page.url()).toBe(`${origin}/`)
  expect(asked).not.toContain('/__anatomy/bridge/ticket')
  await expect(notice(page)).toHaveCount(0)
})

test('a folder with no board leads to Copy prompt', async ({ page }) => {
  await launch(page, await project('empty'))
  await expect(page.getByText('empty has no board yet.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy prompt' }).first()).toBeVisible()
})

test('a folder that the tab had and that is gone is forgotten, and the page starts as usual', async ({ page }) => {
  const path = await project('gone', 'The gone project')
  await launch(page, path)
  await shows(page, 'The gone project')
  await page.goto('about:blank')
  await rm(path, { recursive: true })
  await page.goto(`${origin}/`)
  await expect(page.getByText('Open a project folder to see its anatomy.')).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('anatomy:tab-folder'))).toBeNull()
})
