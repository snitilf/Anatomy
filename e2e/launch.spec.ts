import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import type { Page } from '@playwright/test'
import { ticketStore } from '../scripts/release/tickets.mjs'
import { expect, test } from './test.ts'

// The command `anatomy` writes a launch ticket into the app data folder and opens the page with it. Here the test is the command.
// The shared preview server takes no tickets, so this file starts one of its own, on the same build and a free port, with a
// temporary app data folder.
const FIXTURE = 'e2e/fixtures/url-shortener.board.json'
const USED = 'That link was used already, or is older than 5 minutes. Run anatomy again.'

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

async function stop() {
  const gone = new Promise((resolve) => server.once('exit', resolve))
  server.kill('SIGKILL')
  await gone
}

test.beforeAll(async () => {
  home = await mkdtemp(join(tmpdir(), 'anatomy-launch-home-'))
  code = await realpath(await mkdtemp(join(tmpdir(), 'anatomy-launch-code-')))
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
const notice = (page: Page) => page.getByRole('status', { name: 'Notice' })
const STOPPED = 'Anatomy stopped. Start it again and keep this page open.'

async function addNote(page: Page, text: string) {
  const panel = page.getByRole('complementary')
  await panel.getByRole('textbox', { name: /^Add a (note|question)$/ }).click()
  await panel.getByRole('radio', { name: 'Note' }).check()
  await panel.getByRole('textbox', { name: 'Add a note' }).fill(text)
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
}
const layerOf = (path: string) => readFile(join(path, '.anatomy', 'layer.json'), 'utf8').catch(() => '')

test('a ticket opens the board of its folder, leaves the address, and a reload opens the folder again', async ({ page }) => {
  const entries: string[] = []
  page.on('request', (request) => entries.push(request.url()))
  await launch(page, await project('shop', 'The shop'))
  await shows(page, 'The shop')
  expect(page.url()).toBe(`${origin}/`)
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
  await addNote(page, 'Kept in the folder')
  await expect.poll(() => layerOf(path)).toContain('Kept in the folder')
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

test('a ticket in a tab with notes that are not saved asks first, and the notes stay', async ({ page }) => {
  await launch(page, await project('unsaved', 'The unsaved project'))
  await shows(page, 'The unsaved project')
  const files = '**/__anatomy/bridge/file?*'
  await page.route(files, (route) => (route.request().method() === 'GET' ? route.continue() : route.fulfill({ status: 500, json: { error: 'io' } })))
  await addNote(page, 'Not on the disk yet')
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved.' })).toBeVisible()
  const ticket = await issue(await project('next', 'The next project'))
  const [question] = await Promise.all([page.waitForEvent('dialog'), page.evaluate((id) => void setTimeout(() => (location.hash = `open=${id}`)), ticket)])
  expect(question.type()).toBe('beforeunload')
  await question.dismiss()
  await expect(heading(page, 'The unsaved project')).toBeVisible()
  await expect(page.getByRole('complementary').getByText('Not on the disk yet').first()).toBeVisible()
  // The ticket is not spent: the user can still go.
  await page.unroute(files)
  page.on('dialog', (dialog) => void dialog.accept())
  await page.reload()
  await shows(page, 'The next project')
})

test('an example that the user opens in a tab with a folder is still there after a reload, and the other tab keeps its folder', async ({ context, page }) => {
  await launch(page, await project('left', 'The project that is left'))
  await shows(page, 'The project that is left')
  const other = await context.newPage()
  await launch(other, await project('stays', 'The project that stays'))
  await shows(other, 'The project that stays')
  await page.getByRole('banner').locator('[data-board-menu]').click()
  await page.getByRole('dialog', { name: 'Open' }).getByRole('button', { name: 'Anatomy itself' }).click()
  await shows(page, 'Anatomy: how a board becomes a map')
  await page.reload()
  await shows(page, 'Anatomy: how a board becomes a map')
  await other.reload()
  await shows(other, 'The project that stays')
})

test('a ticket that is no ticket leaves the address and is ignored', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (request) => asked.push(new URL(request.url()).pathname))
  await page.goto(`${origin}/#open=/etc/passwd`)
  await expect(page.getByRole('heading', { level: 1, name: 'See your project as a map.' })).toBeVisible()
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
  // The server may still write the agent files for the page that was left, so the folder is moved and not emptied.
  await rename(path, `${path}-away`)
  await page.goto(`${origin}/`)
  // The folder is also the remembered one, so the title of the start screen names it, and a notice would say the same twice.
  await expect(page.getByRole('heading', { level: 1, name: `Anatomy could not find the folder at ${path}.` })).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('anatomy:tab-folder'))).toBeNull()
})

for (const [name, make] of [
  ['is gone', (path: string) => rm(path, { recursive: true, force: true })],
  ['is a loop of links', (path: string) => symlink(path, path)],
] as const) {
  test(`a good ticket for a folder that ${name} names the folder, and the tab keeps none`, async ({ page }) => {
    const path = join(code, `bad ${name}`)
    await make(path)
    await launch(page, path)
    await expect(notice(page)).toContainText(`Anatomy could not find the folder at ${path}.`)
    expect(await page.evaluate(() => sessionStorage.getItem('anatomy:tab-folder'))).toBeNull()
  })
}

test('a server that stops before it takes the ticket: the page opens the folder when the server is back', async ({ page }) => {
  const ticket = await issue(await project('late', 'The late project'))
  let stopped = false
  await page.route('**/__anatomy/bridge/ticket', async (route) => {
    if (!stopped) {
      stopped = true
      await stop()
    }
    await route.continue()
  })
  await page.goto(`${origin}/#open=${ticket}`)
  await expect(notice(page)).toContainText(STOPPED)
  await start()
  await shows(page, 'The late project')
  await expect(notice(page)).toHaveCount(0)
})

test('notes of a folder behind a link are not written into the folder that the link names after a restart', async ({ page }) => {
  const first = await project('linked-first', 'The first linked project')
  const second = await project('linked-second', 'The second linked project')
  const link = join(code, 'linked')
  await symlink(first, link)
  await launch(page, link)
  await shows(page, 'The first linked project')
  await addNote(page, 'ALPHA before')
  await expect.poll(() => layerOf(first)).toContain('ALPHA before')
  await stop()
  await rm(link)
  await symlink(second, link)
  await addNote(page, 'BRAVO while stopped')
  await expect(notice(page)).toContainText(STOPPED)
  await start()
  // The server is back, and the save is tried again and refused.
  await expect(notice(page)).toHaveCount(0)
  await expect(page.getByRole('alert').filter({ hasText: 'Not saved. Anatomy could not write to the folder.' })).toBeVisible()
  await expect(page.getByRole('complementary').getByText('BRAVO while stopped').first()).toBeVisible()
  expect(await layerOf(second)).toBe('')
  // The notes are written as soon as the link names the first folder again.
  await rm(link)
  await symlink(first, link)
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => layerOf(first)).toContain('BRAVO while stopped')
  expect(await layerOf(second)).toBe('')
})

// `picked-folder.layer.json` is what Anatomy wrote into a folder that was opened with the folder picker of the browser, while
// it had one: a note, a sticky note on the map, and the places of two cards, in version 2 of the layer. The command opens the
// same folder. The sticky note becomes a note with its words, and the file as it was is kept.
test('a folder that the folder picker worked in keeps every note, the words of a sticky note, and card places under the command', async ({ page }) => {
  const path = await project('picked')
  await cp(FIXTURE, join(path, '.anatomy', 'board.json'))
  const stored = await readFile('e2e/fixtures/picked-folder.layer.json', 'utf8')
  await writeFile(join(path, '.anatomy', 'layer.json'), stored)
  interface Words {
    id: string
    text: string
  }
  const old = JSON.parse(stored) as { positions: Record<string, { x: number; y: number }>; notes: Words[]; marks: Words[] }

  await launch(page, path)
  await shows(page, 'URL shortener: create and open a short link')
  const panel = page.getByRole('complementary')
  for (const { text } of [...old.notes, ...old.marks]) await expect(panel.getByText(text).first()).toBeVisible()
  expect(Object.keys(old.positions)).not.toHaveLength(0)
  for (const [id, { x, y }] of Object.entries(old.positions)) {
    await expect(page.locator(`.react-flow__node[data-id="${id}"]`)).toHaveCSS('transform', `matrix(1, 0, 0, 1, ${x}, ${y})`)
  }
  await expect
    .poll(async () => JSON.parse(await layerOf(path)) as object)
    .toMatchObject({
      schemaVersion: 3,
      positions: old.positions,
      notes: [...old.notes, ...old.marks.map(({ id, text }) => ({ id, text }))],
      marks: [],
    })
  const folder = join(path, '.anatomy', 'kept')
  const copies = (await readdir(folder)).filter((name) => name.startsWith('copy.'))
  expect(await Promise.all(copies.map((name) => readFile(join(folder, name), 'utf8')))).toEqual([stored])
})

// `localhost` is the same server at another address, and a browser keeps the work of each address apart.
const localhost = () => origin.replace('127.0.0.1', 'localhost')

/** Puts a board and its layer into the store of the address `localhost`, as a page there saved them. A picture runs no script of the app. */
async function keptAtLocalhost(page: Page, file: string, work: object) {
  const board = JSON.parse(await readFile(file, 'utf8')) as { id: string }
  const empty = { positions: {}, sizes: {}, notes: [], marks: [], archive: [], answers: [], kept: [] }
  const layer = { format: 'anatomy-layer', schemaVersion: 3, boardId: board.id, ...empty, ...work }
  await page.goto(`${localhost()}/favicon.svg`)
  await page.evaluate(
    ([board, layer]) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('anatomy', 1)
        request.onupgradeneeded = () => {
          for (const store of ['boards', 'layers', 'meta']) request.result.createObjectStore(store)
        }
        request.onsuccess = () => {
          const tx = request.result.transaction(['boards', 'layers', 'meta'], 'readwrite')
          tx.objectStore('boards').put({ board, savedAt: '2026-12-01T10:00:00.000Z' }, board.id)
          tx.objectStore('layers').put(layer, board.id)
          tx.objectStore('meta').put({ mode: 'file', boardId: board.id }, 'lastOpened')
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    [board, layer] as const,
  )
}

const EXAMPLE = 'src/examples/anatomy.board.json'
const EXAMPLE_TITLE = 'Anatomy: how a board becomes a map'
const NOTE = {
  id: 'note-atlocalhost1',
  kind: 'note',
  text: 'Kept at localhost',
  target: { type: 'board' },
  targetFingerprint: '10b42b6a16666d',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
}
const AT_LOCALHOST = 'The address localhost keeps its own work.'

test('the address localhost leads to 127.0.0.1, and its ticket still opens the project', async ({ page }) => {
  await page.goto(`${localhost()}/#open=${await issue(await project('local', 'The project from localhost'))}`)
  await shows(page, 'The project from localhost')
  expect(page.url()).toBe(`${origin}/`)
  await page.goto(`${localhost()}/`)
  await expect(page).toHaveURL(`${origin}/`)
  await shows(page, 'The project from localhost')
})

test('an example that was only looked at does not hold the page at localhost', async ({ page }) => {
  await keptAtLocalhost(page, EXAMPLE, {})
  await page.goto(`${localhost()}/`)
  await expect(page).toHaveURL(`${origin}/`)
})

test('work that the browser keeps at localhost holds the page there, which says so and leads on', async ({ page }) => {
  await keptAtLocalhost(page, EXAMPLE, { notes: [NOTE] })
  const ticket = await issue(await project('held', 'The held project'))
  await page.goto(`${localhost()}/#open=${ticket}`)
  await expect(page.getByRole('heading', { level: 1, name: AT_LOCALHOST })).toBeVisible()
  await expect(page.getByRole('button', { name: `Download ${EXAMPLE_TITLE}` })).toBeVisible()
  expect(new URL(page.url()).origin).toBe(localhost())
  // The ticket was not spent here, so the way on still opens the project.
  await page.getByRole('link', { name: 'Go to 127.0.0.1' }).click()
  await shows(page, 'The held project')
  expect(page.url()).toBe(`${origin}/`)
  // The work is where it was, and once the user removes it the address leads on.
  await page.goto(`${localhost()}/`)
  await page.getByRole('button', { name: `Open ${EXAMPLE_TITLE}` }).click()
  await expect(page.getByRole('region', { name: 'Notes' }).getByText(NOTE.text)).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: `Delete ${EXAMPLE_TITLE}` }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('button', { name: `Delete ${EXAMPLE_TITLE}` })).toHaveCount(0)
  await page.reload()
  await expect(page).toHaveURL(`${origin}/`)
})

test('the plain address in a browser that does not know the project says how to get back to it', async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(`${origin}/`)
  await expect(page.getByRole('heading', { level: 1, name: 'See your project as a map.' })).toBeVisible()
  await expect(page.getByTestId('start-steps').getByRole('listitem').first()).toContainText('In the project folder.')
  await page.getByRole('button', { name: 'Copy command' }).click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('anatomy')
  // Nothing of a project is told without a ticket.
  await expect(page.getByRole('heading', { name: 'Your maps' })).toHaveCount(0)
  await expect(page.getByRole('main').locator('[data-card]')).toHaveCount(0)
})
