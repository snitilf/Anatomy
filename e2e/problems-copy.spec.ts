/// <reference lib="dom" />
/**
 * Errors that help: a board that does not open lists its shape problems and its dangling references in one pass, and one
 * button copies that list, with the paths, for the user's agent. The button sits in the panel without covering its words
 * or its other button.
 */
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { standInFolder, writeStandInFile } from './helpers.ts'
import { expect, test } from './test.ts'
import type { LooseJson } from '../src/util/json.ts'

const COPY = 'Copy for your agent'

/** A board with one problem of each kind: a missing field, a connection to a part that is not there, and a note about one. */
async function brokenBoard() {
  const board = JSON.parse(await readFile('e2e/fixtures/url-shortener.board.json', 'utf8')) as LooseJson
  delete board.goal
  board.relationships[0].to = 'creat-endpoint'
  board.items[0].about = 'ghost-part'
  return board
}

const openAsFolder = (page: Page, board: unknown, name = 'shop') => standInFolder(page, JSON.stringify(board), name)

const HEADLINE = 'Anatomy did not open .anatomy/board.json in the watched folder "shop".'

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
    await openAsFolder(page, await brokenBoard())
    const panel = page.getByRole('alert')
    await expect(panel.getByText('3 problems')).toBeVisible()
    await expect(panel.locator('code')).toHaveText(['goal', 'relationships[0].to', 'items[0].about'])

    await panel.getByRole('button', { name: COPY }).click()
    await expect(page.getByText('Copied', { exact: true })).toBeAttached()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    const text = await clipboard(page)
    const lines = text.split('\n')
    expect(lines[0]).toBe(`${HEADLINE} It has 3 problems:`)
    expect(lines[2]).toMatch(/^1\. goal: /)
    expect(lines[3]).toMatch(
      /^2\. relationships\[0\]\.to: Relationship "r-form-to-create" points to "creat-endpoint", which is not a component on this board\. Did you mean "create-endpoint"\?$/,
    )
    expect(lines[4]).toMatch(/^3\. items\[0\]\.about: .*"ghost-part"/)
    expect(text).toContain('Fix them in that file and save it. Anatomy opens the board again by itself.')
  })

  test('the button is reached with the keyboard and works with Enter, and the end state is the same with reduced motion', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openAsFolder(page, await brokenBoard())
    const panel = page.getByRole('alert')
    await expect(panel.getByText('3 problems')).toBeVisible()
    const copy = panel.getByRole('button', { name: COPY })
    await copy.focus()
    await expect(copy).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByText('Copied', { exact: true })).toBeAttached()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)
    expect((await clipboard(page)).split('\n')[0]).toBe(`${HEADLINE} It has 3 problems:`)
    // The panel stays, so the user can paste, then dismiss it.
    await expect(panel).toBeVisible()
    await page.keyboard.press('Shift+Tab')
    await expect(panel.getByRole('button', { name: COPY })).not.toBeFocused()
  })

  test('a file that is not JSON has the button too, and its text is the one problem', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await standInFolder(page, '{ "format": ', 'shop')
    const panel = page.getByRole('alert')
    await panel.getByRole('button', { name: COPY }).click()
    const text = await clipboard(page)
    expect(text.split('\n')[0]).toBe(`${HEADLINE} It has 1 problem:`)
    expect(text).toContain('1. The file is not valid JSON')
  })

  test('the count is the total when the list is capped, and the copied text says it', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await standInFolder(page, await readFile('e2e/fixtures/many-errors.board.json', 'utf8'), 'shop')
    const panel = page.getByRole('alert')
    const left = Number((await panel.getByText(/^\d+ more problems are not shown\.$/).textContent())!.split(' ')[0])
    expect(left).toBeGreaterThan(0)
    await expect(panel.getByText(`${25 + left} problems`, { exact: true })).toBeVisible()
    await panel.getByRole('button', { name: COPY }).click()
    expect((await clipboard(page)).split('\n')[0]).toBe(`${HEADLINE} It has ${25 + left} problems. Here are the first 25:`)
  })

  test('a board that does open shows no such button', async ({ page }) => {
    await standInFolder(page, await readFile('e2e/fixtures/url-shortener.board.json', 'utf8'), 'shop')
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await expect(page.getByRole('button', { name: COPY })).toHaveCount(0)
  })
})

for (const size of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mid', width: 1024, height: 768 },
  { name: 'at 200% zoom', width: 720, height: 450 },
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

    // One problem. A reload reads the folder as it is now.
    await writeStandInFile(page, 'board.json', '[]')
    await page.reload()
    await expect(panel.getByText('1 problem')).toBeVisible()
    await expectApart(panel, partsOf(panel), `${size.name} with one problem`)

    // Many problems: the list scrolls under the head, and the button stays in view.
    // The long name has had its turn: this headline is as short as that of an ordinary folder.
    await writeStandInFile(page, 'board.json', await readFile('e2e/fixtures/many-errors.board.json', 'utf8'))
    await page.evaluate(() => {
      const stored = JSON.parse(localStorage.getItem('anatomy:test-folder')!) as { name: string }
      localStorage.setItem('anatomy:test-folder', JSON.stringify({ ...stored, name: 'shop' }))
    })
    await page.reload()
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

test('the notice stands in the page of the project, under what is wrong and above the rest, and the title stays where it is', async ({ page }) => {
  const many = await readFile('e2e/fixtures/many-errors.board.json', 'utf8')
  const long = await brokenBoard()
  long['a-key-that-the-format-does-not-know-'.repeat(12)] = 1
  const main = page.getByRole('main')
  const heading = main.getByRole('heading', { level: 1, name: 'The board of shop cannot be read.' })
  const panel = page.getByRole('alert')
  const examples = main.getByRole('region', { name: 'Examples' })
  await openAsFolder(page, long)
  for (const [name, text] of Object.entries({ long: JSON.stringify(long), many, one: '[]' })) {
    const count = { long: '4 problems', many: '90 problems', one: '1 problem' }[name]!
    // The file is written again under the open page, which shows what is wrong with it now.
    const before = await heading.boundingBox()
    if (name !== 'long') await writeStandInFile(page, 'board.json', text)
    await expect(panel.getByText(count, { exact: true })).toBeVisible()
    if (name !== 'long') expect((await heading.boundingBox())!.y, `${name}: the title stays`).toBe(before!.y)
    for (const [width, height] of [
      [1440, 900],
      [1211, 800],
      [900, 800],
      [720, 450],
    ] as const) {
      await page.setViewportSize({ width, height })
      const [t, p, e] = [(await heading.boundingBox())!, (await panel.boundingBox())!, (await examples.boundingBox())!]
      const where = `${name} at ${width}`
      expect(t.y, `${where}: the title is in view`).toBeGreaterThanOrEqual(0)
      expect(p.y, `${where}: the notice is under the title`).toBeGreaterThanOrEqual(t.y + t.height)
      expect(e.y, `${where}: the examples are under the notice`).toBeGreaterThanOrEqual(p.y + p.height)
      expect(p.x, `${where}: the notice starts where the title does`).toBeCloseTo(t.x, 0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    }
    await page.setViewportSize({ width: 1211, height: 800 })
  }
  await writeStandInFile(page, 'board.json', await readFile('e2e/fixtures/url-shortener.board.json', 'utf8'))
  await expect(page.locator('.react-flow__node-card').first()).toBeAttached()
  await expect(panel).toHaveCount(0)
})
