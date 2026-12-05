/// <reference lib="dom" />
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, pickPart, showSidebar } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { box, expectEdge, fontsReady, textBox, textLeft, textRight } from './geometry.ts'

/*
 * The edges of the control and row system. One shipped example, the longest-text board, and the busiest parts board, at a wide and a
 * one-column width: the rules must hold on every board, not on one tuned board.
 *
 * In the sidebar, the Start here list bleeds like every other list of rows, so its icons sit on the panel's content edge.
 */

const EXAMPLE = 'src/examples/claude-code-harness.board.json'

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

/** Every link button under `root`, told by its underline: the one button style that never shows a border. */
async function expectBorderlessLinks(root: Locator, where: string) {
  const borders = await root.evaluate((el) =>
    [...el.querySelectorAll('button')]
      .filter((b) => getComputedStyle(b).textDecorationLine.includes('underline'))
      .map((b) => getComputedStyle(b).borderLeftWidth),
  )
  expect(borders.length, `link buttons on ${where}`).toBeGreaterThan(0)
  for (const width of borders) expect(width, `link border on ${where}`).toBe('0px')
}

test('the sidebar Start here rows put icons on the panel edge, text one lead in, and figures on the right edge', async ({ page }) => {
  // The example board has both a walkthrough and a lesson, so the list holds both row kinds.
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    await open(page, EXAMPLE)
    await fontsReady(page)
    await showSidebar(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    // Edge A and the right edge are the panel's content box, which the board title spans.
    const content = await box(sidebar.getByRole('heading', { level: 2 }))
    // The Start here group is a labelled region, whatever the count in its heading.
    const start = sidebar.getByRole('region', { name: 'Start here' })
    await expect(start).toBeVisible()
    expectEdge(await textLeft(start.getByRole('heading').locator('span').first()), content.left, `${size.name}: Start here heading`)
    const rows = start.locator('[data-row^="walk:"], [data-row^="lesson:"]')
    const count = await rows.count()
    expect(count, `${size.name}: Start here rows`).toBeGreaterThan(0)
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i)
      const kind = (await row.getAttribute('data-row'))!.startsWith('walk') ? 'walk' : 'lesson'
      const icon = await box(row.locator('svg').first())
      expectEdge((icon.left + icon.right) / 2, content.left + 6, `${size.name}: ${kind} row icon center`)
      expectEdge(await textLeft(row.locator('span').first()), content.left + 20, `${size.name}: ${kind} row text`)
      const meta = kind === 'walk' ? row.getByText(/\d+ steps?/) : row.getByText(/^on /)
      // A sidebar row has no arrow and no empty slot after its figure, so the figure ends on the edge the part counts end on.
      expectEdge(await textRight(meta), content.right, `${size.name}: ${kind} row figure`)
      await expect(row.locator('svg'), `${size.name}: ${kind} row has only its glyph`).toHaveCount(1)
    }
    // The example has groups, so the Parts list has a group count to line up with.
    const groupCount = sidebar.getByRole('region', { name: 'Parts' }).locator('[class*="outlineCount"]').first()
    expectEdge(await textRight(groupCount), content.right, `${size.name}: a Parts group count on the same right edge`)
  }
})

test('the first-run hint gives its words 12px of air past the border, and even air above and below', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  const hint = page.getByRole('note')
  await expect(hint).toBeVisible()
  const hintBox = await box(hint)
  const border = await hint.evaluate((el) => Number.parseFloat(getComputedStyle(el).borderLeftWidth))
  const words = hint.locator('span').first()
  expectEdge(await textLeft(words), hintBox.left + border + 12, 'the hint words from the left border')
  const text = await textBox(words)
  expect(Math.abs(text.top - hintBox.top - (hintBox.bottom - text.bottom)), 'the hint words top inset vs bottom inset').toBeLessThanOrEqual(1)
})

test('the slash of the selection trail sits at the base type size', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await pickPart(page, 'permission-check')
  const slash = page.getByRole('navigation', { name: 'Selection' }).locator('span[aria-hidden="true"]').nth(1)
  await expect(slash).toBeVisible()
  expect(await slash.evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px')
})

test('a link in the sidebar puts its text on the panel content edge', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  const showAll = sidebar.getByRole('button', { name: /Show all \d+/ })
  await expect(showAll).toBeVisible()
  const edge = await textLeft(sidebar.getByRole('heading', { level: 2 }))
  expectEdge(await textLeft(showAll), edge, 'the sidebar Show all link')
  // The same layer gives the panel its other links (note actions), and none of them may carry a border.
  await expectBorderlessLinks(sidebar, 'the sidebar with notes')
})

test('Tab reaches a Start here row, its focus ring shows, and its text does not move', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await showSidebar(page)
  const overview = page.getByRole('complementary', { name: 'Sidebar' })
  const row = overview.locator('[data-row^="walk:"]').first()
  const before = await textLeft(row.locator('span').first())
  expect(await row.evaluate((el) => getComputedStyle(el).boxShadow), 'no ring at rest').toBe('none')
  let focused = false
  for (let i = 0; i < 80 && !focused; i++) {
    await page.keyboard.press('Tab')
    focused = await row.evaluate((el) => el === document.activeElement)
  }
  expect(focused, 'Tab reached the first Start here walk row').toBe(true)
  // The sidebar row has no arrow to show, so the ring is what marks the focus.
  expect(await row.evaluate((el) => getComputedStyle(el).boxShadow), 'the ring on focus').not.toBe('none')
  expectEdge(await textLeft(row.locator('span').first()), before, 'the row text after focus')
})

test('under reduced motion the hint and a focused row sit at their end states at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  const hint = page.getByRole('note')
  await expect(hint).toBeVisible()
  expect(await hint.evaluate((el) => getComputedStyle(el).opacity), 'the hint at its end state').toBe('1')
  await showSidebar(page)
  await fontsReady(page)
  const overview = page.getByRole('complementary', { name: 'Sidebar' })
  const row = overview.locator('[data-row^="walk:"]').first()
  const before = await textLeft(row.locator('span').first())
  let focused = false
  for (let i = 0; i < 80 && !focused; i++) {
    await page.keyboard.press('Tab')
    focused = await row.evaluate((el) => el === document.activeElement)
  }
  expect(focused, 'Tab reached the first Start here walk row').toBe(true)
  // The sidebar row shows its focus with the ring, which has no fade to wait for.
  expect(await row.evaluate((el) => getComputedStyle(el).boxShadow), 'the ring on focus').not.toBe('none')
  expectEdge(await textLeft(row.locator('span').first()), before, 'the row text after focus')
})

test('the Open menu rows keep one lead, with every row icon drawn at the size of the others', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await page.getByRole('banner').locator('[data-board-menu]').click()
  const menu = page.getByRole('dialog', { name: 'Open' })
  await expect(menu).toBeVisible()
  // The popover scales in, so measure once it stands still.
  await menu.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => undefined))
  await fontsReady(page)
  // The rows that lead with an icon: Open folder, Open file, the examples, and Start screen.
  const rows = menu.locator('button:has(> svg:first-child)')
  const count = await rows.count()
  expect(count, 'Open menu rows with an icon').toBeGreaterThan(3)
  const lefts: number[] = []
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i)
    const name = (await row.textContent()) ?? ''
    const rowBox = await box(row)
    // A row's label is its own text, or the span that holds it.
    const span = row.locator(':scope > span')
    const label = (await span.count()) > 0 ? span.first() : row
    const text = await textLeft(label)
    expectEdge(text, rowBox.left + 8 + 20, `${name}: row text`)
    lefts.push(text)
    const icon = await box(row.locator('svg').first())
    expect(icon.right - icon.left, `${name}: icon size`).toBeCloseTo(14, 1)
  }
  // And every row's text on one edge.
  for (const left of lefts) expectEdge(left, lefts[0]!, 'Open menu row text against the first row')
})

/*
 * A row in the sidebar is one line: a Start here title too long for the panel is cut with an ellipsis, its row keeps the
 * one-line height, its figure stays whole on the right edge, and the whole title is the native title only while it is cut.
 */
const WORST = 'e2e/fixtures/worst-text.board.json'

/** Every Start here row in the sidebar: its lines, height, whether the title is cut, the figure, and the native title. */
function startRows(page: Page) {
  return page
    .locator('[aria-label="Sidebar"]')
    .first()
    .evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('[data-row^="walk:"], [data-row^="lesson:"]')].map((row) => {
        const title = row.querySelector<HTMLElement>('span')!
        const range = document.createRange()
        range.selectNodeContents(title)
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size
        const meta = row.querySelector<HTMLElement>('[class*="meta"]')!
        return {
          id: row.getAttribute('data-row')!,
          text: title.textContent ?? '',
          lines,
          height: row.getBoundingClientRect().height,
          size: Number.parseFloat(getComputedStyle(row).minHeight),
          cut: title.scrollWidth > title.clientWidth,
          metaCut: meta.scrollWidth > meta.clientWidth,
          native: row.getAttribute('title'),
        }
      }),
    )
}

for (const size of WIDTHS) {
  test(`a Start here title too long for the sidebar is cut on one line, at ${size.width}`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, WORST)
    await showSidebar(page)
    await fontsReady(page)
    const rows = await startRows(page)
    expect(rows.filter((r) => r.cut).length, 'worst-text: Start here titles cut short').toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.lines, `${r.id}: lines`).toBe(1)
      expect(r.height, `${r.id}: row height`).toBeCloseTo(r.size, 0)
      expect(r.metaCut, `${r.id}: figure is whole`).toBe(false)
      expect(r.native, `${r.id}: native title only while cut`).toBe(r.cut ? r.text : null)
    }
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const content = await box(sidebar.getByRole('heading', { level: 2 }))
    const meta = sidebar
      .locator('[data-row^="walk:"]')
      .first()
      .getByText(/\d+ steps?/)
    expectEdge(await textRight(meta), content.right, `worst-text at ${size.width}: figure on the right edge`)
  })
}

test('a Start here title that fits has no native title', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await showSidebar(page)
  await fontsReady(page)
  const rows = await startRows(page)
  expect(rows.length, 'example: Start here rows').toBeGreaterThan(0)
  for (const r of rows) {
    expect(r.cut, `${r.id}: cut`).toBe(false)
    expect(r.native, `${r.id}: native title`).toBeNull()
  }
})
