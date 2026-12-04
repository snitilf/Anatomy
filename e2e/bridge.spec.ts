import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { ticketStore } from '../scripts/release/tickets.mjs'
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
  /** A token of a later run. It is as long as a real one. */
  const NEXT = 'b'.repeat(64)
  const STOPPED = 'Anatomy stopped. Start it again and keep this page open.'

  /** The server as this page sees it. It stays up for the tests that run next to this one, so a stop and a restart are played. */
  async function server(page: Page) {
    const token = (await page.locator('meta[name="anatomy-bridge"]').getAttribute('content'))!
    let run: 'first' | 'stopped' | 'second' = 'first'
    await page.route('**/__anatomy/bridge/**', async (route) => {
      if (run === 'first') return route.continue()
      if (run === 'stopped') return route.abort()
      const sent = route.request().headers()['x-anatomy-bridge']
      // The second run knows only its own token, which is the real one behind another name.
      const known = sent === NEXT ? token : 'a-token-of-the-first-run'
      return route.continue({ headers: { ...route.request().headers(), 'x-anatomy-bridge': known } })
    })
    await page.route('/', async (route) => {
      if (run === 'first' || route.request().resourceType() !== 'fetch') return route.continue()
      if (run === 'stopped') return route.abort()
      const response = await route.fetch()
      return route.fulfill({ response, body: (await response.text()).replace(token, NEXT) })
    })
    return { stop: () => void (run = 'stopped'), restart: () => void (run = 'second') }
  }

  async function withServer(page: Page, testInfo: TestInfo) {
    const { project } = await makeProject(testInfo)
    await openByPath(page, project)
    await opened(page)
    const layer = join(project, '.anatomy', 'layer.json')
    await addNote(page, 'ALPHA before')
    await expect.poll(() => diskText(layer)).toContain('ALPHA before')
    return { layer, run: await server(page) }
  }
  const notice = (page: Page) => page.getByRole('status', { name: 'Notice' })
  const notSaved = (page: Page) => page.getByRole('alert').filter({ hasText: 'Not saved' })

  test('what the user adds while the server is stopped is written when it is back, with no reload', async ({ page }, testInfo) => {
    const { layer, run } = await withServer(page, testInfo)
    run.stop()
    await addNote(page, 'BRAVO while stopped')
    await expect(notice(page)).toContainText(STOPPED)
    await expect(notSaved(page).getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(await diskText(layer)).not.toContain('BRAVO while stopped')
    run.restart()
    await expect.poll(() => diskText(layer)).toContain('BRAVO while stopped')
    await expect(page.getByText('Anatomy is back. Your work is saved.')).toBeVisible()
    await expect(notice(page)).toHaveCount(0)
    await expect(notSaved(page)).toHaveCount(0)
    await page.reload()
    await opened(page)
    await expect(page.getByRole('complementary').getByText('BRAVO while stopped').first()).toBeVisible()
  })

  test('a restart that the page never saw is silent', async ({ page }, testInfo) => {
    const { layer, run } = await withServer(page, testInfo)
    run.restart()
    await addNote(page, 'BRAVO after')
    await expect.poll(() => diskText(layer)).toContain('BRAVO after')
    await expect(notice(page)).toHaveCount(0)
    await expect(notSaved(page)).toHaveCount(0)
  })

  test('a failed save has room in a narrow top bar', async ({ page }, testInfo) => {
    const { run } = await withServer(page, testInfo)
    run.stop()
    await addNote(page, 'BRAVO while stopped')
    await expect(notSaved(page)).toBeVisible()
    await page.setViewportSize({ width: 1024, height: 768 })
    const bar = page.getByRole('banner')
    const name = bar.locator('[data-board-menu]')
    const left = (await name.boundingBox())!
    const right = (await notSaved(page).boundingBox())!
    const search = (await bar.getByRole('button', { name: 'Search' }).boundingBox())!
    // The notice has its own room: after the places, before Search, and the bar does not scroll.
    expect(left.x + left.width).toBeLessThanOrEqual(right.x)
    expect(right.x + right.width).toBeLessThanOrEqual(search.x)
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    run.restart()
    await expect(notSaved(page)).toBeHidden()
    await expect(name).toContainText('URL shortener: create and open a short link')
  })

  test('a page that closes with unsaved work asks first', async ({ page }, testInfo) => {
    const { run } = await withServer(page, testInfo)
    run.stop()
    await addNote(page, 'BRAVO while stopped')
    await expect(notSaved(page)).toBeVisible()
    const asked = page.waitForEvent('dialog')
    await page.close({ runBeforeUnload: true })
    const dialog = await asked
    expect(dialog.type()).toBe('beforeunload')
    await dialog.dismiss()
    await expect(page.getByRole('complementary').getByText('BRAVO while stopped').first()).toBeVisible()
  })
})

test.describe('notes from a safety copy', () => {
  // The preview server keeps no safety copies, so these tests start the release server on the same build, on a free port, with a
  // temporary app data folder. They share it, so they stay in one worker.
  test.describe.configure({ mode: 'default' })
  let server: ChildProcess
  let origin: string
  let home: string
  let stage: string

  test.beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), 'anatomy-copies-home-'))
    stage = await mkdtemp(join(tmpdir(), 'anatomy-copies-server-'))
    for (const file of await readdir('scripts/release')) if (file.endsWith('.mjs')) await cp(join('scripts/release', file), join(stage, file))
    await symlink(resolve('dist'), join(stage, 'dist'), 'dir')
    server = spawn(process.execPath, ['serve.mjs', '0'], { cwd: stage, env: { ...process.env, ANATOMY_HOME: home } })
    let out = ''
    origin = await new Promise<string>((done, fail) => {
      server.stdout?.on('data', (chunk: Buffer) => {
        out += chunk.toString()
        const found = /http:\/\/127\.0\.0\.1:\d+/.exec(out)
        if (found) done(found[0])
      })
      server.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
      server.once('exit', () => fail(new Error(`the server stopped: ${out}`)))
    })
  })

  test.afterAll(async () => {
    server?.kill()
    for (const folder of [home, stage]) if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 5 })
  })

  const notice = (page: Page) => page.getByRole('status', { name: 'Notice' })

  async function openOnServer(page: Page, path: string) {
    await page.goto(`${origin}/`)
    await page.getByRole('button', { name: 'Open folder' }).click()
    await page.getByLabel('Folder path').fill(path)
    await page.getByLabel('Folder path').press('Enter')
    await opened(page)
  }

  test('brings a note back with one click after layer.json was deleted', async ({ page }, testInfo) => {
    const { project } = await makeProject(testInfo)
    const layer = join(project, '.anatomy', 'layer.json')
    await openOnServer(page, project)
    await addNote(page, 'ECHO kept by the server')
    await expect.poll(() => diskText(layer)).toContain('ECHO kept by the server')
    await rm(layer)
    await page.reload()
    await opened(page)
    await expect(notice(page)).toContainText("Notes for this board were found in Anatomy's safety copies, from ")
    await notice(page).getByRole('button', { name: 'Bring them back' }).click()
    await expect(page.getByRole('complementary').getByText('ECHO kept by the server').first()).toBeVisible()
    await expect.poll(() => diskText(layer)).toContain('ECHO kept by the server')
    await expect(notice(page)).toHaveCount(0)
  })

  test('offers the notes of another checkout of the same board', async ({ page, context }, testInfo) => {
    const { project: main } = await makeProject(testInfo)
    const second = testInfo.outputPath('second-checkout')
    await mkdir(join(second, '.anatomy'), { recursive: true })
    await cp(FIXTURE, join(second, '.anatomy', 'board.json'))
    await openOnServer(page, main)
    await addNote(page, 'FOXTROT in the main checkout')
    await expect.poll(() => diskText(join(main, '.anatomy', 'layer.json'))).toContain('FOXTROT in the main checkout')
    await page.close()
    // The command opens the second checkout with a launch ticket in a new tab, as `anatomy` in its folder does.
    const tab = await context.newPage()
    await tab.goto(`${origin}/#open=${await ticketStore(home).issue(second)}`)
    await expect(tab.getByRole('complementary')).toContainText(`Watching ${basename(second)}/.anatomy/board.json`)
    await expect(notice(tab)).toHaveText(new RegExp(`Notes for this board exist in another folder: ${escape(await realpath(main))}\\.`))
    await notice(tab).getByRole('button', { name: 'Copy them here' }).click()
    await expect.poll(() => diskText(join(second, '.anatomy', 'layer.json'))).toContain('FOXTROT in the main checkout')
  })
})

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
