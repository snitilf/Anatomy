/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Locator, Page } from '@playwright/test'
import { open, tokenColor } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { box, fontsReady, rested, textBox, textLeft } from './geometry.ts'

/*
 * Menus, popovers, and copy.
 * The menu of the title holds one row rhythm, the Help menu's, and one text edge across every group (D-3, D-4);
 * it takes the width of its longest row, between 320 and 560 px, and says the whole title when the bar cuts it; a board that
 * this browser keeps has a card on the home page, which names its revision and the day it was saved, without this year's
 * noise, and where Delete sits below Download and says its consequence on hover; the Send popover's caption and button share one footer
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

const REFUND = 'e2e/fixtures/refund-approval.board.json'

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

// The card of a kept board spells its day in English and counts the year in local time, so the browser's are pinned here.
test.use({ locale: 'en-US', timezoneId: 'America/New_York' })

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

/** Opens the board file, then the menu of its title. */
async function openMenu(page: Page, file: string): Promise<Locator> {
  await open(page, file)
  await page.getByRole('banner').locator('[data-board-menu]').click()
  const menu = page.getByRole('dialog', { name: 'Open' })
  await expect(menu).toBeVisible()
  await settled(menu)
  await fontsReady(page)
  return menu
}

/** The card on the home page of a board that this browser keeps. */
async function keptCard(page: Page, file: string): Promise<Locator> {
  const { title } = JSON.parse(await readFile(file, 'utf8')) as BoardFile
  const menu = await openMenu(page, file)
  await menu.getByRole('button', { name: 'Home' }).click()
  const card = page.locator('[data-card]').filter({ hasText: title })
  await expect(card).toBeVisible()
  await page.mouse.move(0, 0)
  return card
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

interface BoardFile {
  title: string
  components: { id: string; label: string }[]
  relationships: { id: string; from: string; to: string; label: string }[]
}

test('the menu of the title keeps the Help menu row rhythm, and every row shares one text edge', async ({ page }) => {
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    for (const board of BOARDS) {
      await open(page, board.file)
      const reference = await helpRowGap(page)
      const menu = await openMenu(page, board.file)
      const where = `${size.name}: ${board.name}`
      const [examples, last] = [menu.locator(EXAMPLES).getByRole('button'), menu.getByRole('button', { name: /^(Download a copy|Home)$/ })]
      await expect(examples).toHaveCount(3)
      await expect(last).toHaveText(['Download a copy', 'Home'])
      const edge = await textLeft(last.last())
      expectNear(await textLeft(last.first()), edge, `${where}: Download a copy`)
      for (const rows of [examples, last])
        for (let i = 1; i < (await rows.count()); i++)
          expectSame((await box(rows.nth(i))).top - (await box(rows.nth(i - 1))).bottom, reference, `${where}: rows ${i - 1} to ${i}`)
      for (let i = 0; i < 3; i++) expectNear(await textLeft(examples.nth(i).locator('span')), edge, `${where}: the example title`)
    }
  }
})

test('a kept board names its revision and the day it was saved, and leaves this year out', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const card = await keptCard(page, REFUND)
  await expect(card.getByText(/^Revision \d+/)).toHaveText(/^Revision \d+ · saved [A-Z][a-z]{2} \d{1,2}$/)
})

/** A board whose title reaches the 120 character limit of the format, so the bar and the menu meet their widest words. */
const LONG_TITLE_FILE = 'e2e/fixtures/worst-text.board.json'

test('a title at the format limit is whole in the menu, which stays at most 560 px wide', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { title } = JSON.parse(await readFile(LONG_TITLE_FILE, 'utf8')) as BoardFile
  expect(title.length, 'the fixture reaches the 120 character limit of the format').toBe(120)
  const menu = await openMenu(page, LONG_TITLE_FILE)
  expect((await box(menu)).width).toBeLessThanOrEqual(560)
  const whole = menu.getByText(title, { exact: true })
  await expect(whole).toBeVisible()
  expect(await ellipsized(whole)).toBe(false)
})

test('a title that the bar shows whole is not said again in the menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, 'e2e/fixtures/sixty-parts.board.json')
  await expect(menu.getByText('60 components')).toHaveCount(0)
})

test('at a middle width the menu does not leave the window', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 })
  const menu = await openMenu(page, LONG_TITLE_FILE)
  expect((await box(menu)).right, 'the menu stays inside the window').toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth))
})

test('Delete of a kept board sits below Download, and says its consequence on hover and on keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const card = await keptCard(page, REFUND)
  const download = card.getByRole('button', { name: /^Download / })
  const deleteBtn = card.getByRole('button', { name: /^Delete / })
  const color = (el: Locator) => el.evaluate((node) => getComputedStyle(node).color)
  const danger = await tokenColor(page, '--danger')

  // At rest it is a quiet word in the third color of ink, a step below Download.
  await expect(deleteBtn).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(deleteBtn).toHaveCSS('color', await tokenColor(page, '--fg-3'))
  expect(await color(download)).not.toBe(await color(deleteBtn))

  // On hover it turns to the danger color, once its short color change has run.
  await deleteBtn.hover()
  await expect(deleteBtn).toHaveCSS('color', danger)

  // A keyboard user reaches it with Tab and sees the same warning beside the focus ring.
  await page.mouse.move(0, 0)
  await expect(deleteBtn).not.toHaveCSS('color', danger)
  await card.getByRole('button', { name: /^Open / }).focus()
  await page.keyboard.press('Tab')
  await expect(download).toBeFocused()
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
    const caption = panel.getByText('Copies a prompt for your agent.')
    const send = panel.getByRole('button', { name: 'Send', exact: true })
    const captionBox = await box(caption)
    const sendBox = await box(send)
    const panelBox = await box(panel)
    // One row: the two share their vertical center, the caption reads at the left edge of the content, the button answers at the right.
    expectNear(captionBox.top + captionBox.height / 2, sendBox.top + sendBox.height / 2, `${size.name}: the footer centers`)
    expectNear(captionBox.left, panelBox.left + 16, `${size.name}: the caption on the content edge`)
    expectNear(sendBox.right, panelBox.right - 16, `${size.name}: the button on the content edge`)
    // The 348 px of room between the popover's padding holds the caption, at most on two lines.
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
      // cut short, the ellipsis does, at the end of their box. The full words are in the tooltip of a name that is cut.
      const meta = option.getByText(ends, { exact: true })
      await expect(meta).toHaveAttribute('data-full', ends)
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

test('opened from the keyboard, Tab walks the menu of the title: the examples, Download a copy, then Home', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await page.locator('[data-board-menu]').focus()
  await page.keyboard.press('Enter')
  const rows = page.getByRole('dialog', { name: 'Open' }).getByRole('button')
  await expect(rows).toHaveCount(5)
  for (let i = 0; i < 5; i++) {
    await expect(rows.nth(i)).toBeFocused()
    await page.keyboard.press('Tab')
  }
})

test('under reduced motion the Open menu opens at its end state', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  const menu = await openMenu(page, BOARDS[0].file)
  // Less motion keeps a fade, capped at 120 ms, so the end state arrives shortly after the open.
  await expect.poll(() => menu.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  expect(await menu.evaluate((el) => getComputedStyle(el).transform)).toBe('none')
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
