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
 * In the sidebar, the Walkthroughs list bleeds like every other list of rows, so its icons sit on the panel's content edge.
 */

const EXAMPLE = 'src/examples/claude-code-harness.board.json'

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

/** Every link button under `root`, told by its underline or by being a Show more: the button styles that never show a border. */
async function expectBorderlessLinks(root: Locator, where: string) {
  const borders = await root.evaluate((el) =>
    [...el.querySelectorAll('button')]
      .filter((b) => getComputedStyle(b).textDecorationLine.includes('underline') || /^Show (all \d+|\d+ more|more|less)$/.test((b.textContent ?? '').trim()))
      .map((b) => getComputedStyle(b).borderLeftWidth),
  )
  expect(borders.length, `link buttons on ${where}`).toBeGreaterThan(0)
  for (const width of borders) expect(width, `link border on ${where}`).toBe('0px')
}

/** The panel's content box: 24px in from the left and the right of the sidebar, where every text starts and ends. */
const contentBox = async (sidebar: Locator) => {
  const b = await box(sidebar)
  const border = await sidebar.evaluate((el) => Number.parseFloat(getComputedStyle(el).borderLeftWidth))
  return { left: b.left + border + 24, right: b.right - 24 }
}

/** What a focused row draws: an outline, a box-shadow, or both. The one ring is an outline and nothing else. */
const ring = (row: Locator) =>
  row.evaluate((el) => {
    const style = getComputedStyle(el)
    return { outline: style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0, shadow: style.boxShadow !== 'none' }
  })

test('the sidebar Walkthroughs rows have no symbol, put text on the panel edge, and figures on the right edge', async ({ page }) => {
  for (const size of WIDTHS) {
    await page.setViewportSize(size)
    await open(page, EXAMPLE)
    await fontsReady(page)
    await showSidebar(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const content = await contentBox(sidebar)
    // The Walkthroughs group is a labelled region, whatever the count in its heading.
    const start = sidebar.getByRole('region', { name: 'Walkthroughs' })
    await expect(start).toBeVisible()
    expectEdge(await textLeft(start.getByRole('heading').locator('span').first()), content.left, `${size.name}: Walkthroughs heading`)
    const rows = start.locator('[data-row^="walk:"]')
    const count = await rows.count()
    expect(count, `${size.name}: Walkthroughs rows`).toBeGreaterThan(0)
    for (let i = 0; i < count; i++) {
      const row = rows.nth(i)
      // A walkthrough has no symbol: its title starts on the content edge, the row's own padding being the list's bleed.
      await expect(row.locator('svg'), `${size.name}: row has no symbol`).toHaveCount(0)
      expectEdge(await textLeft(row.locator('span').first()), content.left, `${size.name}: row text`)
      const meta = row.getByText(/\d+ steps?/)
      // A sidebar row has no arrow and no empty slot after its figure, so the figure ends on the edge the part counts end on.
      expectEdge(await textRight(meta), content.right, `${size.name}: row figure`)
    }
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
  const slash = page.getByRole('navigation', { name: 'Where you are' }).locator('span[aria-hidden="true"]').nth(1)
  await expect(slash).toBeVisible()
  expect(await slash.evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px')
})

test('the first view puts the text of a waiting row and a heading on the panel content edge', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  const waiting = sidebar.getByRole('region', { name: 'Waiting for you' })
  await expect(waiting).toBeVisible()
  const edge = (await contentBox(sidebar)).left
  expectEdge(await textLeft(waiting.getByRole('heading').locator('span').first()), edge, 'the Waiting for you heading')
  expectEdge(await textLeft(waiting.getByText('3 new answers', { exact: true })), edge, 'the first waiting row')
  // A part with notes gives the panel its other links (note actions), and none of them may carry a border.
  await pickPart(page, 'web-form')
  await expect(sidebar.getByRole('heading', { level: 2, name: 'Web form' })).toBeVisible()
  await expectBorderlessLinks(sidebar, 'the sidebar with notes')
})

test('Tab reaches a Walkthroughs row, its focus ring shows, and its text does not move', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await showSidebar(page)
  const overview = page.getByRole('complementary', { name: 'Sidebar' })
  const row = overview.locator('[data-row^="walk:"]').first()
  const before = await textLeft(row.locator('span').first())
  expect(await ring(row), 'no ring at rest').toEqual({ outline: false, shadow: false })
  let focused = false
  for (let i = 0; i < 80 && !focused; i++) {
    await page.keyboard.press('Tab')
    focused = await row.evaluate((el) => el === document.activeElement)
  }
  expect(focused, 'Tab reached the first Walkthroughs walk row').toBe(true)
  // The sidebar row has no arrow to show, so the ring is what marks the focus: one outline, and no shadow beside it.
  expect(await ring(row), 'the ring on focus').toEqual({ outline: true, shadow: false })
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
  expect(focused, 'Tab reached the first Walkthroughs walk row').toBe(true)
  // The sidebar row shows its focus with the ring, which has no fade to wait for.
  expect(await ring(row), 'the ring on focus').toEqual({ outline: true, shadow: false })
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
  // The rows that lead with an icon: the examples, the copy and Home.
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
    expectEdge(text, rowBox.left + 12 + 20, `${name}: row text`)
    lefts.push(text)
    const icon = await box(row.locator('svg').first())
    expect(icon.right - icon.left, `${name}: icon size`).toBeCloseTo(14, 1)
  }
  // And every row's text on one edge.
  for (const left of lefts) expectEdge(left, lefts[0]!, 'Open menu row text against the first row')
})

/*
 * A walkthrough row in the sidebar holds its whole title: a title too long for the panel wraps inside its row, the row grows by the
 * lines, and its figure stays whole on the right edge. The title is never cut, so it has no native title.
 */
const WORST = 'e2e/fixtures/worst-text.board.json'

/** Every Walkthroughs row in the sidebar: its lines, height, where its words end against the row, the figure, and the native title. */
function startRows(page: Page) {
  return page
    .locator('[aria-label="Sidebar"]')
    .first()
    .evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('[data-row^="walk:"]')].map((row) => {
        const title = row.querySelector<HTMLElement>('span')!
        const range = document.createRange()
        range.selectNodeContents(title)
        const rects = [...range.getClientRects()].filter((r) => r.width > 0)
        const lines = new Set(rects.map((r) => Math.round(r.top))).size
        const meta = row.querySelector<HTMLElement>('[class*="meta"]')!
        const box = row.getBoundingClientRect()
        const line = Number.parseFloat(getComputedStyle(title).lineHeight)
        const pad = Number.parseFloat(getComputedStyle(row).paddingTop) * 2
        return {
          id: row.getAttribute('data-row')!,
          text: title.textContent ?? '',
          lines,
          height: box.height,
          expected: Math.max(Number.parseFloat(getComputedStyle(row).minHeight), pad + lines * line),
          past: Math.max(...rects.map((r) => r.right)) - box.right,
          metaCut: meta.scrollWidth > meta.clientWidth,
          native: row.getAttribute('title'),
        }
      }),
    )
}

for (const size of WIDTHS) {
  test(`a long Walkthroughs title stays whole inside its row, at ${size.width}`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, WORST)
    await showSidebar(page)
    await fontsReady(page)
    const rows = await startRows(page)
    expect(rows.length, 'worst-text: Walkthroughs rows').toBeGreaterThan(0)
    expect(rows.filter((r) => r.lines > 1).length, 'worst-text: Walkthroughs titles that wrap').toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.height, `${r.id}: row height is its lines`).toBeCloseTo(r.expected, 0)
      expect(r.past, `${r.id}: words end inside the row`).toBeLessThanOrEqual(0.5)
      expect(r.metaCut, `${r.id}: figure is whole`).toBe(false)
      expect(r.native, `${r.id}: no native title, the title is not cut`).toBeNull()
    }
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const content = await contentBox(sidebar)
    const meta = sidebar
      .locator('[data-row^="walk:"]')
      .first()
      .getByText(/\d+ steps?/)
    expectEdge(await textRight(meta), content.right, `worst-text at ${size.width}: figure on the right edge`)
  })
}

test('a Walkthroughs row has no native title', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await showSidebar(page)
  await fontsReady(page)
  const rows = await startRows(page)
  expect(rows.length, 'example: Walkthroughs rows').toBeGreaterThan(0)
  for (const r of rows) {
    expect(r.native, `${r.id}: native title`).toBeNull()
  }
})
