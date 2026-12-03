/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { expectNear, fontsReady } from './geometry.ts'

/*
 * The Overview's measures: one 24px gutter, a sticky stack of a 44px tab bar, a 28px column header and a 32px group bar
 * over rows of 36px, and a table whose header and rows share one set of tracks (220px, then three of 56px).
 * One shipped example, the longest-text board, and the every-state board (Needs you showing), wide and mid width.
 */

const EXAMPLE = 'src/examples/claude-code-harness.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts-walkthrough.board.json'

type BoardName = 'example' | 'worst-text' | 'every-state'
const BOARDS: { name: BoardName; file: string }[] = [
  { name: 'example', file: EXAMPLE },
  { name: 'worst-text', file: 'e2e/fixtures/worst-text.board.json' },
  { name: 'every-state', file: '' },
]

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'mid', width: 1024, height: 768 },
] as const

async function openBoard(page: Page, board: { name?: BoardName; file: string }, size?: { width: number; height: number }) {
  if (size) await page.setViewportSize(size)
  if (board.name === 'every-state') {
    const { text, layer } = await everyState()
    await seedFolder(page, text, layer)
    await page.goto('/')
    await page.getByRole('button', { name: 'Open folder' }).click()
    await expect(page.locator('[data-detail]')).toBeAttached()
  } else await open(page, board.file)
  if ((await page.getByTestId('overview').count()) === 0)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  const overview = page.getByTestId('overview')
  await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
  await fontsReady(page)
  return overview
}

for (const board of BOARDS) {
  for (const size of WIDTHS) {
    const where = `${board.name} at ${size.name}`

    test(`${where}: a 24px gutter, a 20px header, and a sticky stack of 44, 28 and 32`, async ({ page }) => {
      const overview = await openBoard(page, board, size)
      const m = await overview.evaluate((root) => {
        const rect = (el: Element) => {
          const r = el.getBoundingClientRect()
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height }
        }
        const css = (el: Element) => getComputedStyle(el)
        const tabs = root.querySelector('[role="tablist"]')!.parentElement!
        const header = root.querySelector('[data-column-header]')!
        const bar = root.querySelector('[data-head]')!.parentElement!
        return {
          page: { ...rect(root), clientWidth: root.clientWidth, padLeft: css(root).paddingLeft, padRight: css(root).paddingRight },
          title: rect(root.querySelector('h1')!),
          tabs: { ...rect(tabs), position: css(tabs).position, top: css(tabs).top },
          header: { ...rect(header), position: css(header).position, top: css(header).top },
          bar: { ...rect(bar), position: css(bar).position, top: css(bar).top },
        }
      })
      expect(m.page.padLeft, `${where}: left gutter`).toBe('24px')
      expect(m.page.padRight, `${where}: right gutter`).toBe('24px')
      const banner = await overview.locator('[class*="problem"]').count()
      if (banner === 0) expectNear(m.title.top - m.page.top, 20, `${where}: the header's top air`)
      for (const [name, el, height, top] of [
        ['tab bar', m.tabs, 44, '0px'],
        ['column header', m.header, 28, '44px'],
        ['group bar', m.bar, 32, '72px'],
      ] as const) {
        expect(el.position, `${where}: the ${name} sticks`).toBe('sticky')
        expect(el.top, `${where}: where the ${name} sticks`).toBe(top)
        expectNear(el.height, height, `${where}: the ${name} height`)
        // Full bleed: the bar runs from one edge of the page to the other.
        expectNear(el.left, m.page.left, `${where}: the ${name} left edge`)
        expectNear(el.right, m.page.left + m.page.clientWidth, `${where}: the ${name} right edge`)
      }
    })

    test(`${where}: rows are 36 high on one line, share the header's tracks, and the name starts on the gutter`, async ({ page }) => {
      const overview = await openBoard(page, board, size)
      const m = await overview.evaluate((root) => {
        const header = root.querySelector('[data-column-header]')!
        const tracks = getComputedStyle(header).gridTemplateColumns
        const cols = (el: Element) => [...el.children].filter((c) => !c.classList.contains('sr-only')).map((c) => c.getBoundingClientRect())
        const head = cols(header)
        const rows = [...root.querySelectorAll('[data-row^="part:"]')].map((row) => ({
          id: row.getAttribute('data-row')!,
          height: row.getBoundingClientRect().height,
          left: row.getBoundingClientRect().left,
          tracks: getComputedStyle(row).gridTemplateColumns,
          nameLeft: row.querySelector('[data-part-title]')!.getBoundingClientRect().left,
          cols: cols(row),
          line: getComputedStyle(row).borderBottomWidth,
        }))
        return { tracks, head, rows, page: root.getBoundingClientRect().left }
      })
      expect(m.rows.length, `${where}: part rows`).toBeGreaterThan(3)
      expect(m.head.length, `${where}: header columns`).toBe(5)
      expect(m.tracks.split(' ').map(Number.parseFloat).slice(0, 1), `${where}: the name column`).toEqual([220])
      for (const row of m.rows) {
        expect(row.height, `${where}: ${row.id} height`).toBeGreaterThanOrEqual(36)
        expect(row.height, `${where}: ${row.id} height`).toBeLessThanOrEqual(37)
        expect(row.line, `${where}: ${row.id} hairline`).toBe('1px')
        expect(row.tracks, `${where}: ${row.id} tracks`).toBe(m.tracks)
        expectNear(row.nameLeft, m.page + 24, `${where}: ${row.id} name against the gutter`)
        for (let i = 0; i < 5; i++) {
          expectNear(row.cols[i]!.left, m.head[i]!.left, `${where}: ${row.id} column ${i + 1} left`)
          expectNear(row.cols[i]!.right, m.head[i]!.right, `${where}: ${row.id} column ${i + 1} right`)
        }
      }
    })
  }
}

for (const size of WIDTHS) {
  test(`Needs you at ${size.name}: the card sits inside the gutter and its heading is on the column edge`, async ({ page }) => {
    const overview = await openBoard(page, BOARDS[2]!, size)
    const m = await overview.evaluate((root) => {
      const page = root.getBoundingClientRect()
      const card = root.querySelector('[data-section="needs"] [data-raised]')!.getBoundingClientRect()
      const heading = root.querySelector('[data-section="needs"] h2')!.getBoundingClientRect()
      const title = root.querySelector('h1')!.getBoundingClientRect()
      return { left: page.left, right: page.left + root.clientWidth, card, heading, title }
    })
    expectNear(m.card.left, m.left + 24, 'the card against the left gutter')
    expectNear(m.card.right, m.right - 24, 'the card against the right gutter')
    expectNear(m.heading.left, m.title.left, 'the heading against the title')
  })
}

test('a row fills across the page on hover, a selected row takes the accent tint even while hovered, and focus draws a ring inside the row', async ({
  page,
}) => {
  const overview = await openBoard(page, { file: EXAMPLE }, { width: 1440, height: 900 })
  const color = (token: string) =>
    page.evaluate((t) => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = t
      document.body.appendChild(probe)
      const c = getComputedStyle(probe).backgroundColor
      probe.remove()
      return c
    }, token)
  const row = overview.locator('[data-row="part:agent-loop"]')
  const other = overview.locator('[data-row="part:tools"]')
  const bg = (el: typeof row) => el.evaluate((e) => getComputedStyle(e).backgroundColor)
  await other.hover()
  await expect.poll(() => bg(other)).toBe(await color('var(--hover)'))
  const [rowBox, pageBox] = await Promise.all([other.boundingBox(), overview.evaluate((el) => ({ x: el.getBoundingClientRect().x, width: el.clientWidth }))])
  expectNear(rowBox!.x, pageBox.x, 'the hover fill against the left edge')
  expectNear(rowBox!.width, pageBox.width, 'the hover fill across the page')
  await row.click()
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await row.hover()
  await expect.poll(() => bg(row)).toBe(await color('var(--accent-tint)'))
  await page.mouse.move(2, 2)
  await expect.poll(() => bg(row)).toBe(await color('var(--accent-tint)'))
  // A key focus draws the ring inside the row, so it is never cut at the page's edge.
  await row.focus()
  await page.keyboard.press('j')
  const ring = await page.evaluate(() => getComputedStyle(document.activeElement!).boxShadow)
  await expect(overview.locator('[data-row]:focus-visible')).toHaveCount(1)
  expect(ring).toContain('inset')
  const pageRing = await overview.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(pageRing, 'the page root shows no ring').toBe('none')
})

test('J and K step across a group bar, and stop at the first bar and the last row', async ({ page }) => {
  const overview = await openBoard(page, { file: SIXTY }, { width: 1440, height: 900 })
  const bars = overview.locator('[data-head]')
  const groups = overview.locator('[data-table] > div:has(> h3)')
  const first = groups.nth(0)
  const second = groups.nth(1)
  await bars.first().focus()
  await page.keyboard.press('k')
  await expect(bars.first(), 'K on the first bar').toBeFocused()
  await page.keyboard.press('j')
  await expect(first.locator('[data-row]').first(), 'J from the first bar').toBeFocused()
  await first.locator('[data-row]').last().focus()
  await page.keyboard.press('ArrowDown')
  await expect(bars.nth(1), 'ArrowDown from the last row of a group').toBeFocused()
  await page.keyboard.press('j')
  await expect(second.locator('[data-row]').first(), 'J from a bar').toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(bars.nth(1), 'ArrowUp from the first row of a group').toBeFocused()
  await page.keyboard.press('k')
  await expect(first.locator('[data-row]').last(), 'K from a bar').toBeFocused()
  const last = overview.locator('[data-row^="part:"]').last()
  await last.focus()
  await page.keyboard.press('j')
  await expect(last, 'J on the last row').toBeFocused()
})

test('J walking down the list keeps each row below the sticky stack and above the page bottom', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const overview = await openBoard(page, { file: SIXTY }, { width: 1440, height: 700 })
  await overview.locator('[data-row^="part:"]').first().focus()
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('j')
    const m = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="overview"]')!.getBoundingClientRect()
      const r = document.activeElement!.getBoundingClientRect()
      return { top: r.top - root.top, bottom: root.bottom - r.bottom }
    })
    // Under the tab bar, the column header and a group bar: 44 + 28 + 32.
    expect(m.top, `row ${i + 1}: below the sticky stack`).toBeGreaterThanOrEqual(103)
    expect(m.bottom, `row ${i + 1}: above the page bottom`).toBeGreaterThanOrEqual(-0.5)
  }
})

test('a figure of three digits and every header word fit their columns, with room to spare for the words', async ({ page }) => {
  const { text, layer } = await everyState()
  const board = JSON.parse(text) as { items: { id: string; kind: string; text: string; about: string }[] }
  board.items = Array.from({ length: 100 }, (_, i) => ({ id: `q-many-${i}`, kind: 'question', text: `Open question number ${i + 1}.`, about: 'web-form' }))
  const note = layer.notes[0]!
  for (let i = 0; i < 120; i++) layer.notes.push({ ...note, id: `note-many${String(i).padStart(3, '0')}` })
  await seedFolder(page, JSON.stringify(board), layer)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('[data-detail]')).toBeAttached()
  if ((await page.getByTestId('overview').count()) === 0)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row="part:web-form"]')).toBeVisible()
  await fontsReady(page)
  const m = await overview.evaluate((root) => {
    const ink = (el: Element) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getBoundingClientRect().width
    }
    const row = root.querySelector('[data-row="part:web-form"]')!
    const slots = [...row.querySelectorAll('[data-slot]')].map((slot) => {
      const box = slot.getBoundingClientRect()
      const seen = [...slot.children].filter((c) => !c.classList.contains('sr-only')).map((c) => c.getBoundingClientRect())
      return { slot: slot.getAttribute('data-slot')!, text: slot.textContent, left: box.left, inkLeft: Math.min(...seen.map((r) => r.left), box.right) }
    })
    const words = [...root.querySelector('[data-column-header]')!.children]
      .slice(2, 5)
      .map((c) => ({ word: c.textContent, width: c.getBoundingClientRect().width, text: ink(c) }))
    return { slots, words }
  })
  expect(m.slots.find((s) => s.slot === 'open')!.text, 'the open figure').toContain('100')
  expect(m.slots.find((s) => s.slot === 'notes')!.text, 'the notes figure').toContain('121')
  for (const s of m.slots) expect(s.inkLeft, `${s.slot}: the icon and figure inside the column`).toBeGreaterThanOrEqual(s.left - 0.5)
  for (const w of m.words) expect(w.width - w.text, `the header word ${w.word}: room to spare in its column`).toBeGreaterThanOrEqual(1.5)
})

test('a right-to-left name or summary keeps its start in view, and both cut at their end on one line', async ({ page }) => {
  const overview = await openBoard(page, BOARDS[1]!, { width: 1440, height: 900 })
  const dirs = await overview
    .locator('[data-part-title], [data-part-summary], [data-head] > span')
    .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute('dir')).filter((d) => d !== null))])
  expect(dirs, 'the direction of names, summaries, and group labels').toEqual(['auto'])
  const m = await overview.locator('[data-row="part:ar-2"]').evaluate((row) =>
    ['[data-part-title]', '[data-part-summary]'].map((sel) => {
      const el = row.querySelector(sel)!
      const range = document.createRange()
      range.setStart(el.firstChild!, 0)
      range.setEnd(el.firstChild!, 1)
      const first = range.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return { sel, cut: el.scrollWidth > el.clientWidth, first: { left: first.left, right: first.right }, box: { left: box.left, right: box.right } }
    }),
  )
  for (const c of m) {
    expect(c.first.left, `${c.sel} of ar-2: its first letter inside the cell`).toBeGreaterThanOrEqual(c.box.left - 0.5)
    expect(c.first.right, `${c.sel} of ar-2: its first letter inside the cell`).toBeLessThanOrEqual(c.box.right + 0.5)
  }
  expect(
    m.some((c) => c.cut),
    'ar-2 is long enough to cut',
  ).toBe(true)
})
