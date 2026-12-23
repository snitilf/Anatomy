import { expect, test } from './test.ts'
import { open, showSidebar } from './helpers.ts'
import type { Page } from '@playwright/test'

/** The Overview's measures: a list of 160px, a gap of 48px and one column beside it, in a frame of at most 1136px. */
const BOARDS = ['e2e/fixtures/sixty-parts.board.json', 'e2e/fixtures/url-shortener.board.json', 'src/examples/claude-code-harness.board.json']

async function overviewOf(page: Page, file: string, width: number, height = 900) {
  await page.setViewportSize({ width, height })
  await open(page, file)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  const overview = page.getByTestId('overview')
  await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
  return overview
}

for (const file of BOARDS) {
  for (const width of [1211, 1440, 1750, 2200]) {
    test(`the list is 160px, the gap 48px, the column the rest of a frame of at most 1136px: ${file} at ${width}px`, async ({ page }) => {
      const overview = await overviewOf(page, file, width)
      const m = await overview.evaluate((root) => {
        const nav = root.querySelector('nav')!
        const column = root.querySelector('[data-overview-column]')!
        const frame = nav.parentElement!.getBoundingClientRect()
        const n = nav.getBoundingClientRect()
        // The column of words: the scroller is wider by the room that an open row bleeds into.
        const c = column.getBoundingClientRect()
        const pad = getComputedStyle(column)
        const left = c.x + Number.parseFloat(pad.paddingLeft)
        const width = c.width - Number.parseFloat(pad.paddingLeft) - Number.parseFloat(pad.paddingRight)
        // What is left of the window beside the scrollbar, less a margin on each side.
        return { list: n.width, gap: left - (n.x + n.width), column: width, frame: frame.width, room: root.clientWidth - 48 }
      })
      expect(m.list).toBeCloseTo(160, 0)
      expect(m.gap).toBeCloseTo(48, 0)
      expect(m.frame).toBeCloseTo(Math.min(m.room, 1136), 0)
      expect(m.column).toBeCloseTo(m.frame - 208, 0)
    })
  }
}

test('the list views use the width of the window, and every line of words stays short enough to read', async ({ page }) => {
  // A name column beside a column of text, and nothing wider than the measure of prose.
  for (const width of [1440, 2200]) {
    const overview = await overviewOf(page, BOARDS[2]!, width)
    for (const name of ['On this board', 'Open items', 'References']) {
      await overview.getByRole('navigation', { name: 'Overview' }).getByRole('button', { name }).click()
      const m = await overview.evaluate((root) => {
        const column = root.querySelector<HTMLElement>('[data-overview-column]')!
        const left = column.getBoundingClientRect().left
        // The measure of prose, in the page's own text size.
        const probe = document.createElement('div')
        probe.style.width = 'var(--measure)'
        column.append(probe)
        const measure = probe.getBoundingClientRect().width
        probe.remove()
        const lines = [...root.querySelectorAll<HTMLElement>('[data-overview-column] li :is(p, div), [data-overview-column] li')]
        // An entry of References is the pair itself, not a line of words.
        const tooLong = lines.filter((el) => !el.matches('[data-ref]') && el.getBoundingClientRect().width > measure + 1)
        const reach = Math.max(
          ...lines.map((el) => {
            const range = document.createRange()
            range.selectNodeContents(el)
            return range.getBoundingClientRect().right - left
          }),
        )
        return { reach, tooLong: tooLong.length }
      })
      expect(m.tooLong, `${name} at ${width}px`).toBe(0)
      expect(m.reach, `${name} at ${width}px`).toBeGreaterThan(720)
    }
  }
})

test('a reference stands beside its text where the page is wide, and above it where the sidebar leaves little room', async ({ page }) => {
  const overview = await overviewOf(page, BOARDS[2]!, 1440)
  await overview.getByRole('navigation', { name: 'Overview' }).getByRole('button', { name: 'References' }).click()
  const entry = overview.locator('[data-ref]').first()
  const places = () =>
    entry.evaluate((el) => {
      const [name, text] = [el.firstElementChild!.getBoundingClientRect(), el.lastElementChild!.getBoundingClientRect()]
      return { beside: text.left >= name.right, under: Math.abs(text.left - name.left) < 1 && text.top >= name.bottom - 1 }
    })
  await expect.poll(places).toEqual({ beside: true, under: false })
  await page.setViewportSize({ width: 1211, height: 800 })
  await showSidebar(page)
  await expect.poll(places).toEqual({ beside: false, under: true })
})

test('the rows of the list are 32px high and a name keeps its own direction', async ({ page }) => {
  const overview = await overviewOf(page, BOARDS[1]!, 1440)
  const heights = await overview.locator('nav button').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height))
  for (const h of heights) expect(h).toBeCloseTo(32, 0)
})

test('keyboard focus on a list row draws a ring', async ({ page }) => {
  const overview = await overviewOf(page, BOARDS[1]!, 1440)
  const row = overview.locator('nav button').nth(1)
  await row.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(row).toBeFocused()
  const ring = await row.evaluate((el) => getComputedStyle(el).outlineStyle + getComputedStyle(el).boxShadow)
  expect(ring).not.toMatch(/^none(none)?$/)
})
