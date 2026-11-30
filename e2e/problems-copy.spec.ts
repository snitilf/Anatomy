/// <reference lib="dom" />
/**
 * Errors that help: a board that does not open lists its shape problems and its dangling references in one pass, and one
 * button copies that list, with the paths, for the user's agent. The button sits in the panel without covering its words
 * or its other button.
 */
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import type { LooseJson } from '../src/util/json.ts'

const FOLDER_KEY = 'anatomy:test-folder'
const COPY = 'Copy problems for your agent'

/** A board with one problem of each kind: a missing field, a connection to a part that is not there, and a note about one. */
async function brokenBoard() {
  const board = JSON.parse(await readFile('e2e/fixtures/url-shortener.board.json', 'utf8')) as LooseJson
  delete board.goal
  board.relationships[0].to = 'creat-endpoint'
  board.items[0].about = 'ghost-part'
  return board
}

const openAsFile = async (page: Page, board: unknown) => {
  await page.goto('/')
  await page.getByLabel('Board file').setInputFiles({ name: 'shop.board.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(board)) })
}

const openAsFolder = async (page: Page, board: unknown, name = 'shop') => {
  await page.addInitScript(
    ([key, folder, text]) => {
      if (localStorage.getItem(key) === null)
        localStorage.setItem(key, JSON.stringify({ name: folder, files: { 'board.json': { text, lastModified: 1 } }, remembered: false }))
    },
    [FOLDER_KEY, name, JSON.stringify(board)] as const,
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
}

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())

const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** Every pair of these parts of the panel is apart, and every one is inside the panel. No sideways scroll. */
async function expectApart(panel: Locator, parts: Record<string, Locator>, where: string) {
  const box = (await panel.boundingBox())!
  const boxes = new Map<string, { x: number; y: number; width: number; height: number }>()
  for (const [name, part] of Object.entries(parts)) {
    await expect(part, `${where}: ${name} is shown`).toBeVisible()
    const b = (await part.boundingBox())!
    boxes.set(name, b)
    expect(b.x, `${where}: ${name} starts inside the panel`).toBeGreaterThanOrEqual(box.x - 0.5)
    expect(b.x + b.width, `${where}: ${name} ends inside the panel`).toBeLessThanOrEqual(box.x + box.width + 0.5)
  }
  const names = [...boxes.keys()]
  for (const [i, a] of names.entries()) {
    for (const b of names.slice(i + 1)) expect(overlap(boxes.get(a)!, boxes.get(b)!), `${where}: ${a} and ${b} overlap`).toBe(false)
  }
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth), `${where}: the panel does not scroll sideways`).toBeLessThanOrEqual(0)
}

const partsOf = (panel: Locator) => ({
  headline: panel.getByRole('heading'),
  count: panel.getByText(/^\d+ problems?$/),
  copy: panel.getByRole('button', { name: COPY }),
  dismiss: panel.getByRole('button', { name: 'Dismiss' }),
})

test.describe('copy the problems', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a board with a shape problem and two dangling references lists all three, and the button copies them with their paths', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openAsFile(page, await brokenBoard())
    const panel = page.getByRole('alert')
    await expect(panel.getByText('3 problems')).toBeVisible()
    await expect(panel.locator('code')).toHaveText(['goal', 'relationships[0].to', 'items[0].about'])

    await panel.getByRole('button', { name: COPY }).click()
    await expect(page.getByText('Problems copied')).toBeVisible()
    const text = await clipboard(page)
    const lines = text.split('\n')
    expect(lines[0]).toBe('Anatomy did not open shop.board.json. It has 3 problems:')
    expect(lines[2]).toMatch(/^1\. goal: /)
    expect(lines[3]).toMatch(
      /^2\. relationships\[0\]\.to: Relationship "r-form-to-create" points to "creat-endpoint", which is not a component on this board\. Did you mean "create-endpoint"\?$/,
    )
    expect(lines[4]).toMatch(/^3\. items\[0\]\.about: .*"ghost-part"/)
    expect(text).toContain('Fix them in the file, then open it again.')
    expect(text).not.toContain('watched folder')
  })

  test('for a board in the open folder the text names the folder and says the board reopens on save', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openAsFolder(page, await brokenBoard())
    const panel = page.getByRole('alert')
    await expect(panel.getByText('3 problems')).toBeVisible()
    await panel.getByRole('button', { name: COPY }).click()
    const text = await clipboard(page)
    expect(text.split('\n')[0]).toBe('Anatomy did not open .anatomy/board.json in the watched folder "shop". It has 3 problems:')
    expect(text).toContain('Fix them in that file and save it. Anatomy opens the board again by itself.')
  })

  test('the button is reached with the keyboard and works with Enter, and the end state is the same with reduced motion', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openAsFile(page, await brokenBoard())
    const panel = page.getByRole('alert')
    await expect(panel.getByText('3 problems')).toBeVisible()
    const copy = panel.getByRole('button', { name: COPY })
    await copy.focus()
    await expect(copy).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Problems copied')).toBeVisible()
    expect((await clipboard(page)).split('\n')[0]).toBe('Anatomy did not open shop.board.json. It has 3 problems:')
    // The panel stays, so the user can paste, then dismiss it.
    await expect(panel).toBeVisible()
    await page.keyboard.press('Shift+Tab')
    await expect(panel.getByRole('button', { name: COPY })).not.toBeFocused()
  })

  test('a file that is not JSON has the button too, and its text is the one problem', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await page.getByLabel('Board file').setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{ "format": ') })
    const panel = page.getByRole('alert')
    await panel.getByRole('button', { name: COPY }).click()
    const text = await clipboard(page)
    expect(text.split('\n')[0]).toBe('Anatomy did not open notes.json. It has 1 problem:')
    expect(text).toContain('1. The file is not valid JSON')
  })

  test('the count is the total when the list is capped, and the copied text says it', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.goto('/')
    await page.getByLabel('Board file').setInputFiles('e2e/fixtures/many-errors.board.json')
    const panel = page.getByRole('alert')
    const left = Number((await panel.getByText(/^\d+ more problems are not shown\.$/).textContent())!.split(' ')[0])
    expect(left).toBeGreaterThan(0)
    await expect(panel.getByText(`${25 + left} problems`, { exact: true })).toBeVisible()
    await panel.getByRole('button', { name: COPY }).click()
    expect((await clipboard(page)).split('\n')[0]).toBe(`Anatomy did not open many-errors.board.json. It has ${25 + left} problems. Here are the first 25:`)
  })

  test('a board that does open shows no such button', async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('Board file').setInputFiles('e2e/fixtures/url-shortener.board.json')
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await expect(page.getByRole('button', { name: COPY })).toHaveCount(0)
  })
})

for (const size of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 1024, height: 768 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'narrow phone', width: 320, height: 640 },
]) {
  test(`${size.name}: the button does not cover the headline, the count, or Dismiss, with one problem, many, and long names`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    const longFolder = 'a-folder-with-a-very-long-name-that-has-no-break-in-it-at-all-'.repeat(2)
    const long = await brokenBoard()
    long.relationships[0].to = `${'a-very-long-id-'.repeat(4)}end`.slice(0, 64)
    await openAsFolder(page, long, longFolder)
    const panel = page.getByRole('alert')
    await expect(panel.getByText('3 problems')).toBeVisible()
    await expectApart(panel, partsOf(panel), `${size.name} with long names`)

    // One problem.
    await page.getByRole('button', { name: 'Dismiss' }).click()
    await page.getByLabel('Board file').setInputFiles({ name: 'x'.repeat(90) + '.json', mimeType: 'application/json', buffer: Buffer.from('[]') })
    await expect(panel.getByText('1 problem')).toBeVisible()
    await expectApart(panel, partsOf(panel), `${size.name} with one problem`)

    // Many problems: the list scrolls under the head, and the button stays in view.
    await page.getByRole('button', { name: 'Dismiss' }).click()
    await page.getByLabel('Board file').setInputFiles('e2e/fixtures/many-errors.board.json')
    await expect(panel.getByText(/^\d+ problems$/)).toBeVisible()
    await expectApart(panel, partsOf(panel), `${size.name} with many problems`)
    await panel.evaluate((el) => (el.scrollTop = el.scrollHeight))
    await expectApart(panel, partsOf(panel), `${size.name} with many problems, scrolled`)
    await expect(panel.getByRole('button', { name: COPY })).toBeInViewport()
    const head = (await panel.getByRole('heading').boundingBox())!
    expect(head.y).toBeGreaterThanOrEqual((await panel.boundingBox())!.y)
    // The page itself does not scroll sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  })
}

test('at phone width the file name in the headline breaks after a slash, not inside a word', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await openAsFolder(page, await brokenBoard())
  const title = page.getByRole('alert').getByRole('heading')
  await expect(title).toContainText('shop/.anatomy/board.json')
  const breaks = await title
    .locator('span')
    .first()
    .evaluate((el) => {
      const node = el
      const text = node.textContent ?? ''
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      const tops: { char: string; top: number }[] = []
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const data = (t as Text).data
        for (let i = 0; i < data.length; i++) {
          const range = document.createRange()
          range.setStart(t, i)
          range.setEnd(t, i + 1)
          const rect = range.getClientRects()[0]
          if (rect) tops.push({ char: data[i]!, top: Math.round(rect.top) })
        }
      }
      const ends: string[] = []
      for (let i = 1; i < tops.length; i++) if (tops[i]!.top > tops[i - 1]!.top + 4) ends.push(tops[i - 1]!.char)
      return { text, ends }
    })
  expect(breaks.text).toBe('shop/.anatomy/board.json')
  expect(breaks.ends.every((c) => c === '/')).toBe(true)
})
