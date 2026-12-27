import { execFileSync } from 'node:child_process'
import { cp, mkdir, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { BrowserContext, Page, TestInfo } from '@playwright/test'
import { cardTransform, drag, grabbable, nextFrame, openRemembered, settleMap, viewport } from './helpers.ts'
import { openBoardNotes } from '../src/test/boardNotes.ts'
import { expect, test } from './test.ts'

// Two windows on one folder on disk, through the bridge of the preview server.
const FIXTURE = 'e2e/fixtures/url-shortener.board.json'
/** A window looks at the folder every two seconds, and a slow machine needs longer. */
const SEEN = { timeout: 15_000 }

const panel = (page: Page) => page.getByRole('complementary')
const notes = (page: Page) => panel(page).getByRole('region', { name: 'Notes' })
const composer = (page: Page) => panel(page).getByRole('textbox', { name: /^Add a (note|question)$/ })

async function windows(context: BrowserContext, testInfo: TestInfo) {
  await context.addInitScript(openBoardNotes)
  const project = testInfo.outputPath('project')
  await mkdir(join(project, '.anatomy'), { recursive: true })
  await cp(FIXTURE, join(project, '.anatomy', 'board.json'))
  const open = async (path?: string) => {
    const page = await context.newPage()
    if (path === undefined) await page.goto('/')
    else await openRemembered(page, path)
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await settleMap(page)
    return page
  }
  const file = join(project, '.anatomy', 'layer.json')
  const onDisk = async () => {
    const text = await readFile(file, 'utf8').catch(() => '{"notes":[]}')
    return (JSON.parse(text) as { notes: { text: string }[] }).notes.map((n) => n.text).sort()
  }
  const first = await open(project)
  // The folder is remembered, so the second window opens it by itself.
  return { file, onDisk, first, second: await open() }
}

async function addNote(page: Page, text: string) {
  await composer(page).click()
  await panel(page).getByRole('radio', { name: 'Note' }).check()
  await composer(page).fill(text)
  await panel(page).getByRole('button', { name: 'Add', exact: true }).click()
}

async function bothShow(pages: Page[], texts: string[]) {
  for (const page of pages) for (const text of texts) await expect(notes(page).getByText(text)).toBeVisible(SEEN)
}

const savedIn = (page: Page) => expect(page.locator('[data-save-state="saved"]')).toBeAttached(SEEN)

test('a note of one window shows in the other with no reload, in both directions', async ({ context }, testInfo) => {
  const { first, second, onDisk } = await windows(context, testInfo)
  await addNote(first, 'From window one')
  await bothShow([first, second], ['From window one'])
  await addNote(second, 'From window two')
  await bothShow([first, second], ['From window one', 'From window two'])
  await expect.poll(onDisk).toEqual(['From window one', 'From window two'])
  for (const page of [first, second]) await savedIn(page)
})

test('two notes written at the same moment show in both windows and in the file', async ({ context }, testInfo) => {
  const { first, second, onDisk } = await windows(context, testInfo)
  await Promise.all([first, second].map((page) => composer(page).click()))
  await composer(first).fill('From window one')
  await composer(second).fill('From window two')
  await Promise.all([first, second].map((page) => panel(page).getByRole('button', { name: 'Add', exact: true }).click()))
  await bothShow([first, second], ['From window one', 'From window two'])
  await expect.poll(onDisk).toEqual(['From window one', 'From window two'])
  for (const page of [first, second]) await savedIn(page)
})

test('a file that was deleted comes back with the next note, and holds the notes of both windows', async ({ context }, testInfo) => {
  const { first, second, file, onDisk } = await windows(context, testInfo)
  await addNote(first, 'From window one')
  await bothShow([second], ['From window one'])
  await rm(file)
  await addNote(second, 'From window two')
  await expect.poll(onDisk).toEqual(['From window one', 'From window two'])
  await bothShow([first, second], ['From window one', 'From window two'])
})

test('a note that comes in moves nothing, and leaves the words that are being typed', async ({ context }, testInfo) => {
  const { first, second } = await windows(context, testInfo)
  await addNote(first, 'A first note')
  await bothShow([second], ['A first note'])
  const typing = composer(second)
  await typing.fill('Half a thou')
  // The caret is in the middle of the words.
  await typing.press('ArrowLeft')
  await typing.press('ArrowLeft')
  const look = async () => ({
    view: await viewport(second),
    composer: await typing.boundingBox(),
    map: await second.locator('.react-flow').boundingBox(),
    focused: await typing.evaluate((el) => document.activeElement === el),
    caret: await typing.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
    words: await typing.inputValue(),
    selected: await second.locator('.react-flow__node.selected').evaluateAll((all) => all.map((n) => n.getAttribute('data-id'))),
    scroll: await second.evaluate(() => [window.scrollX, window.scrollY]),
  })
  const before = await look()
  await addNote(first, 'The note that comes in')
  await bothShow([second], ['The note that comes in'])
  await settleMap(second)
  expect(await look()).toEqual(before)
  await second.keyboard.type('!')
  await expect(typing).toHaveValue('Half a th!ou')
})

test('a card in hand stays in hand while a note and the move of another card come in', async ({ context }, testInfo) => {
  const { first, second, file } = await windows(context, testInfo)
  const [dx, dy] = [60, 40]
  const spot = await grabbable(second, { dx, dy })
  await second.mouse.move(spot.x, spot.y)
  await second.mouse.down()
  for (let i = 1; i <= 8; i++) {
    await second.mouse.move(spot.x + (dx * i) / 8, spot.y + (dy * i) / 8)
    await nextFrame(second)
  }
  const held = { card: await cardTransform(second, spot.id), view: await viewport(second) }
  const others = first.locator('.react-flow__node-card')
  const other = (await others.evaluateAll((all, id) => all.map((n) => n.getAttribute('data-id')!).find((x) => x !== id), spot.id))!
  const was = await cardTransform(second, other)
  await first.locator(`.react-flow__node-card[data-id="${other}"]`).click()
  // Move mode: M picks the part up, the arrows move it, and Enter drops it and saves it.
  await first.keyboard.press('m')
  for (let i = 0; i < 4; i++) await first.keyboard.press('Shift+ArrowDown')
  await first.keyboard.press('Enter')
  await addNote(first, 'The note that comes in')
  await expect.poll(() => cardTransform(second, other), SEEN).not.toBe(was)
  expect({ card: await cardTransform(second, spot.id), view: await viewport(second) }).toEqual(held)
  await second.mouse.up()
  await expect
    .poll(async () => Object.keys((JSON.parse(await readFile(file, 'utf8')) as { positions: object }).positions))
    .toEqual(expect.arrayContaining([spot.id, other]))
  await expect.poll(() => cardTransform(first, spot.id), SEEN).toBe(await cardTransform(second, spot.id))
})

test('a window that nobody has touched yet keeps its view when the other window moves a card', async ({ context }, testInfo) => {
  const { first, second } = await windows(context, testInfo)
  const before = await viewport(second)
  await addNote(first, 'The note that comes in')
  await bothShow([second], ['The note that comes in'])
  // The card lands in view of the other window, so the content it shows is still all in view. A card that lands out of its view
  // is another case: the view then comes back inside the limits (32 px past the content), as any view does.
  const spot = await grabbable(first, { dx: -60, dy: 60 })
  const was = await cardTransform(second, spot.id)
  // The window that is dragged in is the one in front, as under a hand. A page behind another draws no frames, and the drag waits for them.
  await first.bringToFront()
  await drag(first, spot, -60, 60)
  await expect.poll(() => cardTransform(second, spot.id), SEEN).not.toBe(was)
  await settleMap(second)
  expect(await viewport(second)).toBe(before)
})

test('an older layer.json that git puts back keeps the notes of the open page as a copy, with a notice', async ({ context }, testInfo) => {
  const { first, second, file, onDisk } = await windows(context, testInfo)
  const project = join(file, '..', '..')
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: project, stdio: 'pipe' })
  await addNote(first, 'Written before the commit')
  await expect.poll(onDisk).toEqual(['Written before the commit'])
  await bothShow([first, second], ['Written before the commit'])
  for (const page of [first, second]) await savedIn(page)
  git('init', '-q')
  git('add', '-f', '.anatomy/layer.json')
  git('commit', '-q', '-m', 'the layer')
  await addNote(first, 'Written after the commit')
  await expect.poll(onDisk).toEqual(['Written after the commit', 'Written before the commit'])
  await bothShow([first, second], ['Written after the commit'])
  // The file goes back to the version of the commit, which no window saved.
  git('checkout', '--', '.anatomy/layer.json')
  await expect.poll(onDisk).toEqual(['Written before the commit'])
  for (const page of [first, second]) await expect(notes(page).getByText('Written after the commit')).toBeHidden(SEEN)
  const kept = join(project, '.anatomy', 'kept')
  await expect.poll(async () => (await readdir(kept).catch(() => [])).filter((name) => name.startsWith('copy.'))).toHaveLength(1)
  const [copy] = (await readdir(kept)).filter((name) => name.startsWith('copy.'))
  const text = await readFile(join(kept, copy!), 'utf8')
  expect(text).toContain('Written after the commit')
  expect(text).toContain('Written before the commit')
  await expect(first.getByText(/Another program changed layer\.json\. Your earlier notes are kept as kept\/copy\.[0-9a-f]{16}\.json\./)).toBeVisible(SEEN)
})
