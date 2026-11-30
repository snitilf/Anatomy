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

const BOARDS = [
  { name: 'example', file: EXAMPLE },
  { name: 'worst-text', file: 'e2e/fixtures/worst-text.board.json' },
  { name: 'sixty-parts', file: 'e2e/fixtures/sixty-parts-walkthrough.board.json' },
] as const

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

async function openOverview(page: Page, size: { width: number; height: number }, file: string) {
  await page.setViewportSize(size)
  await open(page, file)
  await page.getByRole('tab', { name: 'Overview' }).click()
  await fontsReady(page)
  return page.getByTestId('overview')
}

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

// One test per board and width: together they take longer than one test may run while the suite runs in parallel.
// Opening the sixty-part board alone takes about 15 seconds, and up to 27 with four workers, so each gets a minute.
for (const size of WIDTHS) {
  for (const board of BOARDS) {
    test(`the Overview keeps its edges on ${board.name} at ${size.name}: links on the title edge, row text one lead in, figures one trail in`, async ({
      page,
    }) => {
      test.setTimeout(60_000)
      const overview = await openOverview(page, size, board.file)
      const where = `${board.name} at ${size.name}`

      // Edge A: the meta line's first link, "Show more", and the Open questions "Show all" all sit on the title's text edge.
      const edge = await textLeft(overview.getByRole('heading', { level: 1 }))
      expectEdge(await textLeft(overview.locator('[data-row^="meta:"]').first()), edge, `${where}: first meta link`)
      const showMore = overview.getByRole('button', { name: 'Show more' })
      if (await showMore.count()) expectEdge(await textLeft(showMore), edge, `${where}: Show more`)
      const questionsMore = overview.locator('[data-section="questions"] button[aria-expanded]')
      for (let i = 0; i < (await questionsMore.count()); i++) expectEdge(await textLeft(questionsMore.nth(i)), edge, `${where}: Open questions show all`)
      // The part an open question is about sits on its text, one lead in.
      const aboutLinks = overview.locator('[data-section="questions"] [data-row^="question:"]')
      for (let i = 0; i < (await aboutLinks.count()); i++)
        expectEdge(await textLeft(aboutLinks.nth(i).locator('span')), edge + 20, `${where}: part of an open question`)
      await expectBorderlessLinks(overview, where)

      // Edge B: every Start here row's text starts one lead (20) past its heading's text edge, and every row's
      // figure ends one trail (20) inside the list's right edge, whether the row itself carries an arrow.
      const heading = await textLeft(overview.getByRole('heading', { name: 'Start here', exact: true }))
      const rows = overview.locator('[data-row^="walk:"], [data-row^="lesson:"]')
      const count = await rows.count()
      expect(count, `${where}: Start here rows`).toBeGreaterThan(0)
      const listRight = (await box(overview.locator("[data-section='start'] ul"))).right
      for (let i = 0; i < count; i++) {
        const row = rows.nth(i)
        const kind = (await row.getAttribute('data-row'))!.startsWith('walk') ? 'walk' : 'lesson'
        expectEdge(await textLeft(row.locator('span').first()), heading + 20, `${where}: ${kind} row text`)
        const meta = kind === 'walk' ? row.getByText(/\d+ steps?/) : row.getByText(/^on /)
        expectEdge(await textRight(meta), listRight - 20, `${where}: ${kind} row figure`)
      }
    })
  }
}

test('the sidebar Start here rows put icons on the panel edge, text one lead in, and figures one trail in', async ({ page }) => {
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
      expectEdge(await textRight(meta), content.right - 20, `${size.name}: ${kind} row figure`)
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

test('the breadcrumb slash sits at the base type size', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await pickPart(page, 'agent-loop')
  const slash = page.getByRole('navigation', { name: 'Breadcrumb' }).locator('span[aria-hidden="true"]').first()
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

test('Tab reaches a Start here row, its arrow shows, and its text does not move', async ({ page }) => {
  const overview = await openOverview(page, { width: 1440, height: 900 }, EXAMPLE)
  const row = overview.locator('[data-row^="walk:"]').first()
  const before = await textLeft(row.locator('span').first())
  const arrow = row.locator('svg').last()
  expect(await arrow.evaluate((el) => getComputedStyle(el).opacity), 'the arrow at rest').toBe('0')
  let focused = false
  for (let i = 0; i < 80 && !focused; i++) {
    await page.keyboard.press('Tab')
    focused = await row.evaluate((el) => el === document.activeElement)
  }
  expect(focused, 'Tab reached the first Start here walk row').toBe(true)
  expect(await arrow.evaluate((el) => getComputedStyle(el).opacity), 'the arrow on focus').toBe('1')
  expectEdge(await textLeft(row.locator('span').first()), before, 'the row text after focus')
})

test('under reduced motion the hint and a focused row sit at their end states at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  const hint = page.getByRole('note')
  await expect(hint).toBeVisible()
  expect(await hint.evaluate((el) => getComputedStyle(el).opacity), 'the hint at its end state').toBe('1')
  await page.getByRole('tab', { name: 'Overview' }).click()
  await fontsReady(page)
  const overview = page.getByTestId('overview')
  const row = overview.locator('[data-row^="walk:"]').first()
  const before = await textLeft(row.locator('span').first())
  let focused = false
  for (let i = 0; i < 80 && !focused; i++) {
    await page.keyboard.press('Tab')
    focused = await row.evaluate((el) => el === document.activeElement)
  }
  expect(focused, 'Tab reached the first Start here walk row').toBe(true)
  // Less motion keeps fades, capped at 120ms (src/index.css), so the end state arrives shortly after the key.
  await expect
    .poll(() =>
      row
        .locator('svg')
        .last()
        .evaluate((el) => getComputedStyle(el).opacity),
    )
    .toBe('1')
  expectEdge(await textLeft(row.locator('span').first()), before, 'the row text after focus')
})

test('the Open menu rows keep one lead, with every row icon drawn at the size of the others', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await page.getByRole('button', { name: 'Local file' }).click()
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
 * A Start here title that wraps: the glyph, the figure, and the arrow stay on its first line, and the row keeps the
 * air of a one-line row above and below its text, on the Overview and in the sidebar.
 */
const WORST = 'e2e/fixtures/worst-text.board.json'

/** For every Start here row under `scope` whose title wraps: its lines, the glyph, figure, and arrow offsets from the first
 * line's middle, and the air above and below the text against a one-line row's. */
function wrappedStartRows(page: Page, scope: string) {
  return page
    .locator(scope)
    .first()
    .evaluate((root) => {
      const middle = (el: Element) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        const first = [...range.getClientRects()].find((r) => r.width > 0)!
        const lh = Number.parseFloat(getComputedStyle(el).lineHeight)
        const lines = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size
        return { mid: (first.top + first.bottom) / 2, top: first.top + first.height / 2 - lh / 2, lines, lh }
      }
      return [...root.querySelectorAll('[data-row^="walk:"], [data-row^="lesson:"]')]
        .filter((row) => row.getClientRects().length > 0)
        .map((row) => {
          const box = row.getBoundingClientRect()
          const title = middle(row.querySelector('span')!)
          const glyph = row.querySelector('svg')!.getBoundingClientRect()
          const meta = middle(row.querySelector('[class*="meta"]')!)
          // The arrow, on a row that has one: the last of its icons, after the glyph.
          const icons = row.querySelectorAll('svg')
          const go = icons.length > 1 ? icons[icons.length - 1]!.getBoundingClientRect() : undefined
          const text = row.querySelector('span')!.getBoundingClientRect()
          const size = Number.parseFloat(getComputedStyle(row).minHeight)
          return {
            id: row.getAttribute('data-row')!,
            lines: title.lines,
            glyph: (glyph.top + glyph.bottom) / 2 - title.mid,
            meta: meta.mid - title.mid,
            go: go ? (go.top + go.bottom) / 2 - title.mid : undefined,
            above: text.top - box.top,
            below: box.bottom - text.bottom,
            air: (size - title.lh) / 2,
          }
        })
        .filter((r) => r.lines > 1)
    })
}

function expectFirstLine(rows: Awaited<ReturnType<typeof wrappedStartRows>>, where: string) {
  expect(rows.length, `${where}: Start here rows that wrap`).toBeGreaterThan(0)
  expect(rows.filter((r) => r.go !== undefined).length, `${where}: wrapping rows with an arrow`).toBeGreaterThan(0)
  for (const r of rows) {
    if (r.go !== undefined) expect(Math.abs(r.go), `${where}: ${r.id} (${r.lines} lines) arrow from its first line's middle, ${r.go}`).toBeLessThanOrEqual(1)
    expect(Math.abs(r.glyph), `${where}: ${r.id} (${r.lines} lines) glyph from its first line's middle, ${r.glyph}`).toBeLessThanOrEqual(1)
    expect(Math.abs(r.meta), `${where}: ${r.id} (${r.lines} lines) figure from its first line's middle, ${r.meta}`).toBeLessThanOrEqual(1)
    expect(Math.abs(r.above - r.air), `${where}: ${r.id} air above the text, ${r.above} against ${r.air}`).toBeLessThanOrEqual(1)
    expect(Math.abs(r.below - r.air), `${where}: ${r.id} air below the text, ${r.below} against ${r.air}`).toBeLessThanOrEqual(1)
  }
}

test('a Start here title that wraps keeps its glyph and figure on its first line, in the sidebar and on the Overview', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, WORST)
  expectFirstLine(await wrappedStartRows(page, '[aria-label="Sidebar"]'), 'worst-text sidebar at 1440')
  await page.getByRole('tab', { name: 'Overview' }).click()
  await fontsReady(page)
  expectFirstLine(await wrappedStartRows(page, '[data-testid="overview"] [data-section="start"]'), 'worst-text Overview at 1440')
})

test.describe('Start here on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a scenario title on three lines keeps its play glyph and step count on its first line', async ({ page }) => {
    await open(page, WORST)
    const overview = page.getByTestId('overview')
    if (!(await overview.isVisible())) await page.getByRole('tab', { name: 'Overview' }).click()
    await fontsReady(page)
    const rows = await wrappedStartRows(page, '[data-testid="overview"] [data-section="start"]')
    expect(
      rows.some((r) => r.lines >= 3),
      'a title on three lines',
    ).toBe(true)
    expectFirstLine(rows, 'worst-text Overview on a phone')
  })
})
