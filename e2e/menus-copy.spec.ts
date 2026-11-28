/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Locator, Page } from '@playwright/test'
import { open } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { box, fontsReady, textLeft } from './geometry.ts'

/*
 * Slice 6 of the design pass: menus, popovers, and copy.
 * The Open menu holds one row rhythm, the Settings menu's, and one title edge across every group (D-3, D-4);
 * a Recent entry names its revision and the day it was saved, without this year's noise; Delete sits below Open and
 * says its consequence on hover; the Send popover's caption and button share one footer row, centers aligned (D-7);
 * and a connection in the command menu is titled by the connection, with the two parts it joins at the right, so the
 * row never reads "may this tool call run?: Agent loop to Permission check".
 *
 * One shipped example and the longest-text board, at a wide and a one-column width, with 1 px of tolerance: the panels
 * are a fixed width, so what must not be able to break the rules is the boards, not the viewport.
 */

const BOARDS = [
  { name: 'example', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'worst-text', file: 'e2e/fixtures/worst-text.board.json' },
] as const

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

const RECENT = 'section[aria-labelledby="open-saved"]'
const EXAMPLES = 'section[aria-labelledby="open-examples"]'

/** A measured value sits at `expected`, within 1 px: every defect this slice closes is a full pixel or more. */
function expectNear(actual: number, expected: number, what: string) {
  expect(Math.abs(actual - expected), `${what}: expected ${expected} within 1, measured ${actual}`).toBeLessThanOrEqual(1)
}

/** A popover opens with a short scale, so geometry is read once it stands still. */
const settled = (panel: Locator) => expect(panel).toHaveCSS('transform', 'none')

/** Opens the board file and waits for the browser to keep it, so the Open menu's Recent section lists it. */
async function openMenu(page: Page, file: string): Promise<Locator> {
  await open(page, file)
  await page.waitForTimeout(800)
  await page.getByRole('banner').getByRole('button', { name: /Local file/ }).click()
  const menu = page.getByRole('dialog', { name: 'Open' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('heading', { name: 'Recent' })).toBeVisible()
  await settled(menu)
  await fontsReady(page)
  return menu
}

/** The gap between the Settings menu's own rows: the reference rhythm for every menu. */
async function settingsRowGap(page: Page): Promise<number> {
  await page.getByRole('banner').getByRole('button', { name: 'Settings' }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await settled(menu)
  const first = await box(menu.getByRole('menuitemradio').nth(0))
  const second = await box(menu.getByRole('menuitemradio').nth(1))
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  return second.top - first.bottom
}

/** The color a token resolves to on this page, read from a probe so the formats compare equal. */
const tokenColor = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  }, token)

interface BoardFile {
  title: string
  components: { id: string; label: string }[]
  relationships: { id: string; from: string; to: string; label: string }[]
}

test('the Open menu keeps the Settings menu row rhythm, and every title shares one edge', async ({ page }) => {
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    // Every board this loop opens is kept in the browser, so the Recent section grows as it goes.
    const titles: string[] = []
    for (const board of BOARDS) {
      const json = JSON.parse(await readFile(board.file, 'utf8')) as BoardFile
      titles.push(json.title)
      await open(page, board.file)
      await page.waitForTimeout(800)
      const reference = await settingsRowGap(page)
      await page.getByRole('banner').getByRole('button', { name: /Local file/ }).click()
      const menu = page.getByRole('dialog', { name: 'Open' })
      await expect(menu).toBeVisible()
      await expect(menu.getByRole('heading', { name: 'Recent' })).toBeVisible()
      await settled(menu)
      await fontsReady(page)
      const where = `${size.name}: ${board.name}`

      // The rows that lead with an icon: Open folder, Open file, and Start screen. The folder row prints its shortcut,
      // so its name is a prefix, not a whole word.
      const iconRows = menu.getByRole('button', { name: /^Open (folder|file)|^Start screen/ })
      expect(await iconRows.count(), `${where}: icon rows`).toBeGreaterThanOrEqual(2)
      const firstTop = await box(iconRows.nth(0))
      const secondTop = await box(iconRows.nth(1))
      expectNear(secondTop.top - firstTop.bottom, reference, `${where}: the first two icon rows`)

      const recentItems = menu.locator(RECENT).locator('li')
      const recentCount = await recentItems.count()
      expect(recentCount, `${where}: recent entries`).toBeGreaterThanOrEqual(1)
      for (let i = 1; i < recentCount; i++)
        expectNear((await box(recentItems.nth(i))).top - (await box(recentItems.nth(i - 1))).bottom, reference, `${where}: recent rows ${i - 1} to ${i}`)

      const exampleRows = menu.locator(EXAMPLES).getByRole('button')
      for (let i = 1; i < (await exampleRows.count()); i++)
        expectNear((await box(exampleRows.nth(i))).top - (await box(exampleRows.nth(i - 1))).bottom, reference, `${where}: example rows ${i - 1} to ${i}`)

      // One title edge: the Recent entries take the menu's 20 px lead, so their titles sit where an icon row's text sits.
      const edge = await textLeft(iconRows.nth(0))
      for (const title of new Set(titles))
        expectNear(await textLeft(menu.locator(RECENT).getByText(title, { exact: true })), edge, `${where}: the recent title`)
      for (let i = 0; i < (await exampleRows.count()); i++)
        expectNear(await textLeft(exampleRows.nth(i).locator('span')), edge, `${where}: the example title`)
    }
  }
})

test('a recent board names its revision and the day it was saved, and leaves this year out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  const meta = menu.locator(RECENT).getByText(/^Revision \d+/)
  await expect(meta).toHaveText(/^Revision \d+ · saved [A-Z][a-z]{2} \d{1,2}$/)
})

test('Delete in Recent sits below Open, and says its consequence on hover', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  const recent = menu.locator(RECENT)
  const openBtn = recent.getByRole('button', { name: /^Open / })
  const deleteBtn = recent.getByRole('button', { name: /^Delete / })
  await expect(deleteBtn).toBeVisible()
  const color = (el: Locator) => el.evaluate((node) => getComputedStyle(node).color)

  // At rest it is a quiet word in the third color of ink, a step below Open's.
  expect(await deleteBtn.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  expect(await color(deleteBtn)).toBe(await tokenColor(page, '--fg-3'))
  expect(await color(openBtn)).not.toBe(await color(deleteBtn))

  // On hover it turns to the danger color.
  await deleteBtn.hover()
  await page.waitForTimeout(200)
  expect(await color(deleteBtn)).toBe(await tokenColor(page, '--danger'))
})

/** The every-state board with one note to send, opened from the stand-in repository folder, as controls.spec.ts sets it up. */
async function openWithItems(page: Page) {
  const AT = '2026-11-14T00:00:00.000Z'
  const { text, layer } = await everyState()
  const own = layer as unknown as Record<string, unknown>
  own.sent = undefined
  own.answers = []
  own.notes = [{ id: 'note-first0001', kind: 'note', text: 'A note to send', target: { type: 'board' }, targetFingerprint: 'x', createdAt: AT, updatedAt: AT }]
  own.marks = [{ id: 'mark-skip00001', kind: 'rect', x: 4200, y: 4200, width: 120, height: 80, createdAt: AT }]
  await seedFolder(page, text, own)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })).toBeVisible()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

test('the Send popover holds one footer row: caption left, button right, centers aligned', async ({ page }) => {
  await openWithItems(page)
  const trigger = page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    await trigger.click()
    const panel = page.getByRole('dialog', { name: 'Send to agent' })
    await expect(panel).toBeVisible()
    await settled(panel)
    const caption = panel.getByText('Writes .anatomy/feedback.json and copies a prompt.')
    const send = panel.getByRole('button', { name: 'Send', exact: true })
    const captionBox = await box(caption)
    const sendBox = await box(send)
    const panelBox = await box(panel)
    // One row: the two share their vertical center, the caption reads at the left edge of the content, the button answers at the right.
    expectNear(captionBox.top + captionBox.height / 2, sendBox.top + sendBox.height / 2, `${size.name}: the footer centers`)
    expectNear(captionBox.left, panelBox.left + 16, `${size.name}: the caption on the content edge`)
    expectNear(sendBox.right, panelBox.right - 16, `${size.name}: the button on the content edge`)
    // The 348 px of room between the popover's padding wraps the 51-character caption, at most to two lines.
    expect(captionBox.height, `${size.name}: the caption wraps to two lines at most`).toBeLessThanOrEqual(2 * 16 + 1)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
  }
})

test('a connection result is titled by the connection, with its ends at the right and no punctuation collision', async ({ page }) => {
  for (const size of WIDTHS) {
    for (const board of BOARDS) {
      await page.setViewportSize(size)
      const json = JSON.parse(await readFile(board.file, 'utf8')) as BoardFile
      const rel = json.relationships.find((r) => r.label.includes('may this')) ?? json.relationships[0]!
      const names = new Map(json.components.map((c) => [c.id, c.label]))
      const ends = `${names.get(rel.from) ?? rel.from} to ${names.get(rel.to) ?? rel.to}`
      await open(page, board.file)
      await page.keyboard.press('ControlOrMeta+k')
      const menu = page.getByRole('dialog', { name: 'Command menu' })
      await expect(menu).toBeVisible()
      await menu.getByRole('combobox').fill(rel.label)
      const option = menu.getByRole('option', { name: `${rel.label} ${ends}` })
      await expect(option).toBeVisible()
      expect(await option.textContent(), `${board.name}: no punctuation collision`).not.toContain('?:')
      // The ends sit at the right of the row, where every figure of the row system ends. The span is measured by its
      // box: on a board with unbreakable names the ends ellipsize inside it, and the box is the edge the reader sees.
      const rowBox = await box(option)
      expectNear((await box(option.getByText(ends, { exact: true }))).right, rowBox.right - 8, `${board.name}: the connection's ends`)
      await page.keyboard.press('Escape')
    }
  }
})

test("Tab walks the Open menu into Recent, Open before Delete", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  const inside = (el: Locator) => el.evaluate((node) => node === document.activeElement)
  const recentOpen = menu.locator(RECENT).getByRole('button', { name: /^Open / })
  const deleteBtn = menu.locator(RECENT).getByRole('button', { name: /^Delete / })

  // The menu's rows sit in a portal at the end of the page, so Tab walks the top bar before it reaches them.
  let openFocused = false
  let before = ''
  for (let i = 0; i < 80 && !openFocused; i++) {
    before = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.textContent ?? '')
    await page.keyboard.press('Tab')
    openFocused = await inside(recentOpen)
  }
  expect(openFocused, 'Tab reached the recent board\'s Open').toBe(true)
  expect(before, 'the row before it is the Open file row').toContain('Open file')
  await page.keyboard.press('Tab')
  expect(await inside(deleteBtn), 'and its Delete follows').toBe(true)
})

test('under reduced motion the Open menu opens at its end state', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  // Less motion keeps a fade, capped at 120 ms, so the end state arrives shortly after the open.
  await expect.poll(() => menu.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  expect(await menu.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
  // And the rows hold the slice's own rule at that end state: one title edge.
  expectNear(
    await textLeft(menu.locator(RECENT).getByText('How the Claude Code harness works', { exact: true })),
    await textLeft(menu.getByRole('button', { name: /^Open file$/ })),
    'the recent title at the shared edge',
  )
})
