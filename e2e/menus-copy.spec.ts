/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Locator, Page } from '@playwright/test'
import { open } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { box, fontsReady, rested, textBox, textLeft } from './geometry.ts'

/*
 * Menus, popovers, and copy.
 * The Open menu holds one row rhythm, the Help menu's, and one title edge across every group (D-3, D-4);
 * it takes the width of its longest row, between 320 and 560 px, so a Recent title keeps one line and is cut with an
 * ellipsis when it cannot (Map 5); a Recent entry names its revision and the day it was saved, without this year's
 * noise; Delete sits below Open and says its consequence on hover; the Send popover's caption and button share one footer
 * row, centers aligned (D-7); and a connection in the command menu is titled by the connection, with the two parts it
 * joins at the right, so the row never reads "may this tool call run?: Agent loop to Permission check".
 *
 * One shipped example and the longest-text board, at a wide and a one-column width, with 1 px of tolerance: what must
 * not be able to break the rules is the boards, not the viewport, whatever width the menu takes from its longest row.
 */

const BOARDS = [
  { name: 'example', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'worst-text', file: 'e2e/fixtures/worst-text.board.json' },
] as const

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

// The Recent meta spells its day in English and counts the year in local time, so the browser's are pinned here.
test.use({ locale: 'en-US', timezoneId: 'America/New_York' })

const RECENT = 'section[aria-labelledby="open-saved"]'
const EXAMPLES = 'section[aria-labelledby="open-examples"]'

/** A measured value sits at `expected`, within 1 px: every defect these checks catch is a full pixel or more. */
function expectNear(actual: number, expected: number, what: string) {
  expect(Math.abs(actual - expected), `${what}: expected ${expected} within 1, measured ${actual}`).toBeLessThanOrEqual(1)
}

/** A row rhythm matches its reference exactly, within the 0.5 px of rounding: a 1 px hairline is a different rhythm. */
function expectSame(actual: number, expected: number, what: string) {
  expect(Math.abs(actual - expected), `${what}: expected ${expected}, measured ${actual}`).toBeLessThanOrEqual(0.5)
}

/** A popover eases open and follows its anchor, so geometry is read once its box has come to rest. */
const settled = (panel: Locator) => rested(panel)

/**
 * Opens the Open menu and waits until the browser has kept every one of `titles`: the save lands a moment after a
 * board opens, and the Recent section lists it as soon as it does, with the menu open or not.
 */
async function openMenuWith(page: Page, titles: readonly string[]): Promise<Locator> {
  await page.getByRole('banner').locator('[data-board-menu]').click()
  const menu = page.getByRole('dialog', { name: 'Open' })
  await expect(menu).toBeVisible()
  for (const title of titles) await expect(menu.locator(RECENT).getByText(title, { exact: true })).toBeVisible()
  await settled(menu)
  await fontsReady(page)
  return menu
}

/** Opens the board file, then the Open menu once its Recent section lists the board. */
async function openMenu(page: Page, file: string): Promise<Locator> {
  const { title } = JSON.parse(await readFile(file, 'utf8')) as BoardFile
  await open(page, file)
  return openMenuWith(page, [title])
}

/** The gap between the Help menu's own rows: the reference rhythm for every menu. */
async function helpRowGap(page: Page): Promise<number> {
  await page.getByRole('banner').getByRole('button', { name: 'Help' }).click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  await settled(menu)
  const first = await box(menu.getByRole('menuitem').nth(0))
  const second = await box(menu.getByRole('menuitem').nth(1))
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

test('the Open menu keeps the Help menu row rhythm, and every title shares one edge', async ({ page }) => {
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    // Every board this loop opens is kept in the browser, so the Recent section grows as it goes.
    const titles: string[] = []
    for (const board of BOARDS) {
      const json = JSON.parse(await readFile(board.file, 'utf8')) as BoardFile
      titles.push(json.title)
      await open(page, board.file)
      const reference = await helpRowGap(page)
      const menu = await openMenuWith(page, titles)
      const where = `${size.name}: ${board.name}`

      const recentItems = menu.locator(RECENT).locator('li')
      const recentCount = await recentItems.count()
      expect(recentCount, `${where}: recent entries`).toBeGreaterThanOrEqual(1)
      for (let i = 1; i < recentCount; i++)
        expectSame((await box(recentItems.nth(i))).top - (await box(recentItems.nth(i - 1))).bottom, reference, `${where}: recent rows ${i - 1} to ${i}`)

      const exampleRows = menu.locator(EXAMPLES).getByRole('button')
      for (let i = 1; i < (await exampleRows.count()); i++)
        expectSame((await box(exampleRows.nth(i))).top - (await box(exampleRows.nth(i - 1))).bottom, reference, `${where}: example rows ${i - 1} to ${i}`)

      // One title edge: the Recent entries take the menu's 20 px lead, so their titles sit where an icon row's text sits.
      const edge = await textLeft(menu.getByRole('button', { name: /^Start screen/ }))
      for (const title of new Set(titles))
        expectNear(await textLeft(menu.locator(RECENT).getByText(title, { exact: true })), edge, `${where}: the recent title`)
      for (let i = 0; i < (await exampleRows.count()); i++) expectNear(await textLeft(exampleRows.nth(i).locator('span')), edge, `${where}: the example title`)
    }
  }
})

test('a recent board names its revision and the day it was saved, and leaves this year out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  const meta = menu.locator(RECENT).getByText(/^Revision \d+/)
  await expect(meta).toHaveText(/^Revision \d+ · saved [A-Z][a-z]{2} \d{1,2}$/)
})

/** A board whose title reaches the 120 character limit of the format, so the Open menu meets its widest row. */
const LONG_TITLE_FILE = 'e2e/fixtures/worst-text.board.json'

/** The leading every row's text takes, read from the element itself: one line of a title is exactly this tall. */
const leading = (el: Locator) => el.evaluate((node) => Number.parseFloat(getComputedStyle(node).lineHeight))

test('a recent title keeps one line, with Open and Delete beside it on the row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, 'src/examples/anatomy.board.json')
  const recent = menu.locator(RECENT)
  const title = recent.getByText('Anatomy: how a board becomes a map', { exact: true })
  expectSame((await box(title)).height, await leading(title), 'the title is one line')
  await title.hover()
  await page.waitForTimeout(700)
  await expect(page.getByRole('tooltip'), 'a name that is not cut has no tooltip').toHaveCount(0)
  expectSame(
    (await box(recent.getByRole('button', { name: /^Open / }))).top,
    (await box(recent.getByRole('button', { name: /^Delete / }))).top,
    'Open and Delete on the title row',
  )
})

test('a title at the format limit caps the menu at 560 px, cut with an ellipsis and whole on the tooltip', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { title } = JSON.parse(await readFile(LONG_TITLE_FILE, 'utf8')) as BoardFile
  expect(title.length, 'the fixture reaches the 120 character limit of the format').toBe(120)
  const menu = await openMenu(page, LONG_TITLE_FILE)
  expectNear((await box(menu)).width, 560, 'the menu at its width cap')
  const row = menu.locator(RECENT).getByText(title, { exact: true })
  expectSame((await box(row)).height, await leading(row), 'the longest title is one line')
  expect(await ellipsized(row), 'the longest title is cut short').toBe(true)
  await row.hover()
  await expect(page.getByRole('tooltip')).toHaveText(title)
})

test('at a middle width the menu does not leave the window', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 })
  const menu = await openMenu(page, LONG_TITLE_FILE)
  expect((await box(menu)).right, 'the menu stays inside the window').toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
})

test('Delete in Recent sits below Open, and says its consequence on hover and on keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  const recent = menu.locator(RECENT)
  const openBtn = recent.getByRole('button', { name: /^Open / })
  const deleteBtn = recent.getByRole('button', { name: /^Delete / })
  await expect(deleteBtn).toBeVisible()
  const color = (el: Locator) => el.evaluate((node) => getComputedStyle(node).color)
  const danger = await tokenColor(page, '--danger')

  // At rest it is a quiet word in the third color of ink, a step below Open's.
  await expect(deleteBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(deleteBtn).toHaveCSS('color', await tokenColor(page, '--fg-3'))
  expect(await color(openBtn)).not.toBe(await color(deleteBtn))

  // On hover it turns to the danger color, once its short color change has run.
  await deleteBtn.hover()
  await expect(deleteBtn).toHaveCSS('color', danger)

  // A keyboard user reaches it with Tab and sees the same warning beside the focus ring.
  await page.mouse.move(0, 0)
  await expect(deleteBtn).not.toHaveCSS('color', danger)
  await openBtn.focus()
  await page.keyboard.press('Tab')
  await expect(recent.getByRole('button', { name: /^Download / })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(deleteBtn).toBeFocused()
  await expect(deleteBtn).toHaveCSS('color', danger)
})

/** The every-state board with one note to send, opened from the stand-in repository folder, as controls.spec.ts sets it up. */
async function openWithItems(page: Page) {
  const AT = '2026-11-14T00:00:00.000Z'
  const { text, layer } = await everyState()
  const own = layer as unknown as Record<string, unknown>
  own.sent = undefined
  own.answers = []
  own.notes = [{ id: 'note-first0001', kind: 'note', text: 'A note to send', target: { type: 'board' }, targetFingerprint: 'x', createdAt: AT, updatedAt: AT }]
  own.marks = [{ id: 'mark-skip00001', kind: 'ellipse', x: 4200, y: 4200, width: 120, height: 80, createdAt: AT }]
  await seedFolder(page, text, own)
  await page.goto('/')
  await expect(page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })).toBeVisible()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

test('with a count, Send to agent grows to hold it and stays only as wide as its words', async ({ page }) => {
  await openWithItems(page)
  const trigger = page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })
  await expect(trigger).toHaveAttribute('data-new', '')
  const fit = await trigger.evaluate((el) => {
    const s = getComputedStyle(el)
    const range = document.createRange()
    range.selectNodeContents(el)
    return {
      width: el.getBoundingClientRect().width,
      words: range.getBoundingClientRect().width,
      inset: parseFloat(s.paddingLeft) + parseFloat(s.paddingRight),
      border: parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth),
    }
  })
  expect(Math.abs(fit.width - (fit.words + fit.inset + fit.border))).toBeLessThanOrEqual(1)
})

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

/** Opens the command menu from the top bar's Search, which a window has as well as a keyboard. */
async function commandMenu(page: Page): Promise<Locator> {
  await page.getByRole('banner').getByRole('button', { name: 'Search' }).click()
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await expect(menu).toBeVisible()
  return menu
}

/** Whether the element's text is cut short by its ellipsis. */
const ellipsized = (el: Locator) => el.evaluate((node) => node.scrollWidth > node.clientWidth)

/** A board's connection and the words of the two parts it joins, as the command menu names them. */
async function connection(file: string, pick: (r: BoardFile['relationships'][number]) => boolean) {
  const json = JSON.parse(await readFile(file, 'utf8')) as BoardFile
  const rel = json.relationships.find(pick) ?? json.relationships[0]!
  const names = new Map(json.components.map((c) => [c.id, c.label]))
  return { rel, ends: `${names.get(rel.from) ?? rel.from} to ${names.get(rel.to) ?? rel.to}` }
}

test('a connection result is titled by the connection, with its ends at the right and no punctuation collision', async ({ page }) => {
  for (const size of WIDTHS) {
    for (const board of BOARDS) {
      await page.setViewportSize(size)
      const { rel, ends } = await connection(board.file, (r) => r.label.includes('may this'))
      await open(page, board.file)
      const menu = await commandMenu(page)
      await menu.getByRole('combobox').fill(rel.label)
      const option = menu.getByRole('option', { name: `${rel.label} ${ends}` })
      await expect(option).toBeVisible()
      await fontsReady(page)
      expect(await option.textContent(), `${board.name}: no punctuation collision`).not.toContain('?:')
      // The ends sit at the right of the row, where every figure of the row system ends. Whole, their text ends there;
      // cut short, the ellipsis does, at the end of their box. The full words are on the pointer's tooltip.
      const meta = option.getByText(ends, { exact: true })
      await expect(meta).toHaveAttribute('title', ends)
      const right = (await ellipsized(meta)) ? (await box(meta)).right : (await textBox(meta)).right
      expectNear(right, (await box(option)).right - 12, `${size.name}: ${board.name}: the connection's ends`)

      // Typing the ends finds the connection as well as typing its label.
      await menu.getByRole('combobox').fill(ends)
      await expect(menu.getByRole('option', { name: `${rel.label} ${ends}` })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(menu).toBeHidden()
    }
  }
})

test('a short connection title leaves its ends the room to show whole', async ({ page }) => {
  // In a small window the example's "may this tool call run?" takes less than half the row, and its ends fit in the rest.
  await page.setViewportSize({ width: 640, height: 480 })
  const { rel, ends } = await connection(BOARDS[0].file, (r) => r.label.includes('may this'))
  await open(page, BOARDS[0].file)
  const menu = await commandMenu(page)
  await menu.getByRole('combobox').fill(rel.label)
  const option = menu.getByRole('option', { name: `${rel.label} ${ends}` })
  await expect(option).toBeVisible()
  await fontsReady(page)
  expect(await ellipsized(option.getByText(rel.label, { exact: true })), 'the title is whole').toBe(false)
  expect(await ellipsized(option.getByText(ends, { exact: true })), 'the ends are whole').toBe(false)
})

test('long connection ends take the room a short title leaves, with no hole between them', async ({ page }) => {
  // "🔥 → 🔥" joins two long names: the ends cannot fit, so they start one gap after the title and ellipsize at the right.
  await page.setViewportSize({ width: 1440, height: 900 })
  const { rel, ends } = await connection(BOARDS[1].file, (r) => r.label === '🔥 → 🔥')
  expect(rel.label).toBe('🔥 → 🔥')
  await open(page, BOARDS[1].file)
  const menu = await commandMenu(page)
  await menu.getByRole('combobox').fill('Launch')
  const option = menu.getByRole('option', { name: `${rel.label} ${ends}` })
  await expect(option).toBeVisible()
  await fontsReady(page)
  const label = option.getByText(rel.label, { exact: true })
  const meta = option.getByText(ends, { exact: true })
  expect(await ellipsized(label), 'the short title is whole').toBe(false)
  expect(await ellipsized(meta), 'the long ends are cut short').toBe(true)
  // Measured from the title's text, not its box: a box that grows to fill the row would hide the hole it leaves.
  expectNear((await box(meta)).left - (await textBox(label)).right, 8, 'the gap between the title and its ends')
})

test('Tab walks the Open menu into Recent: Open, then Download, then Delete', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  const inside = (el: Locator) => el.evaluate((node) => node === document.activeElement)
  const recentOpen = menu.locator(RECENT).getByRole('button', { name: /^Open / })
  const download = menu.locator(RECENT).getByRole('button', { name: /^Download / })
  const deleteBtn = menu.locator(RECENT).getByRole('button', { name: /^Delete / })

  // The menu's rows sit in a portal at the end of the page, so Tab walks the top bar before it reaches them.
  let openFocused = false
  for (let i = 0; i < 80 && !openFocused; i++) {
    await page.keyboard.press('Tab')
    openFocused = await inside(recentOpen)
  }
  expect(openFocused, "Tab reached the recent board's Open").toBe(true)
  await page.keyboard.press('Tab')
  expect(await inside(download), 'its Download follows').toBe(true)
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
  // And the rows hold their own rule at that end state: one title edge.
  expectNear(
    await textLeft(menu.locator(RECENT).getByText('How the Claude Code harness works', { exact: true })),
    await textLeft(menu.getByRole('button', { name: /^Start screen$/ })),
    'the recent title at the shared edge',
  )
})

test.describe('the key review', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('Cmd+S says everything is saved, and no browser dialog or download opens', async ({ page }) => {
    await open(page, BOARDS[0].file)
    const opened: string[] = []
    page.on('download', () => opened.push('download'))
    page.on('dialog', (dialog) => {
      opened.push('dialog')
      void dialog.dismiss()
    })
    await page.keyboard.press('ControlOrMeta+s')
    await expect(page.getByText('Anatomy saves every change.')).toBeVisible()
    // The same from a text field.
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').press('ControlOrMeta+s')
    expect(opened).toEqual([])
  })

  test('/ opens the command menu on the map, and types a slash in a field', async ({ page }) => {
    await open(page, BOARDS[0].file)
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    await page.keyboard.press('/')
    await expect(menu).toBeVisible()
    await menu.getByRole('combobox').press('/')
    await expect(menu.getByRole('combobox')).toHaveValue('/')
  })

  test('the command menu names the way back Clear selection', async ({ page }) => {
    await open(page, BOARDS[0].file)
    await page.locator('.react-flow__node-card').first().click()
    await page.keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    await menu.getByRole('combobox').fill('Clear')
    await expect(menu.getByRole('option', { name: /^Clear selection/ })).toBeVisible()
    await menu.getByRole('combobox').fill('Go to Board')
    await expect(menu.getByRole('option', { name: /^Go to Board/ })).toHaveCount(0)
  })
})
