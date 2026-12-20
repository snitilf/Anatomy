/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { expectNear, fontsReady } from './geometry.ts'

/*
 * The Overview's measures: the left list of 232px (208px under 1100px) and one column of sections.
 * Two edges carry the column: the left edge (title, goal, section names, markers) and the text edge, one marker's room in (every name in a row).
 * A row is the one row of rows.module.css: its box reaches 12px past the column on both sides, its text stands 12px in, and no text moves for it.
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

    test(`${where}: the list is ${size.width < 1100 ? 208 : 232}px with one hairline, and the column stands centered in what is left`, async ({ page }) => {
      const overview = await openBoard(page, board, size)
      const m = await overview.evaluate((root) => {
        const list = root.querySelector('nav')!
        const section = root.querySelector('[data-section="parts"]')!
        const title = root.querySelector('h1')!.getBoundingClientRect()
        const box = list.getBoundingClientRect()
        const column = section.getBoundingClientRect()
        return {
          list: { left: box.left, right: box.right, width: box.width, line: getComputedStyle(list).borderRightWidth, height: box.height },
          column: { left: column.left, right: column.right },
          title: title.left,
          page: { left: root.getBoundingClientRect().left, width: root.clientWidth, height: root.clientHeight },
        }
      })
      expectNear(m.list.width, size.width < 1100 ? 208 : 232, `${where}: the list width`)
      expectNear(m.list.left, m.page.left, `${where}: the list at the page's left edge`)
      expectNear(m.list.height, m.page.height, `${where}: the list is as tall as the page`)
      expect(m.list.line, `${where}: the hairline of the list`).toBe('1px')
      expectNear(m.title, m.column.left, `${where}: the title on the column edge`)
      expectNear(m.column.left - m.list.right, m.page.left + m.page.width - m.column.right, `${where}: the column between the list and the page's edge`)
    })

    test(`${where}: the title, the goal, every section name and every marker stand on one edge, and every name on one text edge`, async ({ page }) => {
      const overview = await openBoard(page, board, size)
      const m = await overview.evaluate((root) => {
        const left = (el: Element | null | undefined) => (el ? el.getBoundingClientRect().left : undefined)
        const some = <T>(list: (T | undefined)[]) => list.filter((x): x is T => x !== undefined)
        const lefts = (selector: string) => some([...root.querySelectorAll(selector)].map(left))
        return {
          edge: left(root.querySelector('h1'))!,
          goal: left(root.querySelector('[data-about] p')),
          headings: lefts('[data-section] > h2, [data-needs] > h2'),
          markers: lefts('[data-head] [data-group-marker], [data-row] > [data-lead], [data-need] > span:first-child'),
          names: {
            part: lefts('[data-row^="part:"] > [data-name]'),
            conn: lefts('[data-row^="conn:"] > [data-name]'),
            question: lefts('[data-row^="q:"] > span:last-child > [data-name]'),
            yours: lefts('[data-row^="yours:"] > [data-name]'),
            need: lefts('[data-need] [data-cut]'),
          },
          // A walkthrough has no symbol: its title stands on the left edge, one column for the whole list.
          walks: lefts('[data-row^="walk:"] > span:first-child'),
        }
      })
      expect(m.headings.length, `${where}: section names`).toBeGreaterThan(1)
      if (m.goal !== undefined) expectNear(m.goal, m.edge, `${where}: the goal`)
      for (const x of m.headings) expectNear(x, m.edge, `${where}: a section name`)
      expect(m.markers.length, `${where}: markers`).toBeGreaterThan(3)
      for (const x of m.markers) expectNear(x, m.edge, `${where}: a marker`)
      const all = Object.entries(m.names).flatMap(([kind, xs]) => xs.map((x) => [kind, x] as const))
      expect(all.length, `${where}: names`).toBeGreaterThan(5)
      const text = all[0]![1]
      expect(text - m.edge, `${where}: the text edge is one marker in`).toBeGreaterThanOrEqual(16)
      for (const [kind, x] of all) expectNear(x, text, `${where}: the name of a ${kind} row`)
      for (const x of m.walks) expectNear(x, m.edge, `${where}: the title of a walkthrough`)
    })
  }
}

for (const size of WIDTHS) {
  test(`Needs you at ${size.name}: its heading is on the column edge and each line ends with its action`, async ({ page }) => {
    const overview = await openBoard(page, BOARDS[2]!, size)
    const m = await overview.evaluate((root) => {
      const heading = root.querySelector('[data-needs] h2')!.getBoundingClientRect()
      const title = root.querySelector('h1')!.getBoundingClientRect()
      const column = root.querySelector('[data-section="parts"]')!.getBoundingClientRect()
      const ends = [...root.querySelectorAll('[data-need]')].map((row) => ({
        right: row.lastElementChild!.getBoundingClientRect().right,
        rowRight: row.getBoundingClientRect().right,
      }))
      return { heading: heading.left, title: title.left, right: column.right, ends }
    })
    expectNear(m.heading, m.title, 'the heading against the title')
    expect(m.ends.length).toBeGreaterThan(1)
    // The action words end on the right edge of the column, 12px of the row inside it.
    for (const e of m.ends) expectNear(e.right, m.right, 'the action word against the right edge')
  })
}

test('a row reaches 12px past the column and fills on hover, a picked row is one open surface even while hovered, and focus draws an inset ring', async ({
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
  const row = overview.locator('[data-row="part:permission-check"]')
  const other = overview.locator('[data-row="part:tools"]')
  // The fill is the ::before of the row: the row itself has none.
  const fill = (el: typeof row) => el.evaluate((e) => getComputedStyle(e, '::before').backgroundColor)
  const own = (el: typeof row) => el.evaluate((e) => getComputedStyle(e).backgroundColor)
  await other.hover()
  // The fill follows a pointer that moved: a scroll that brought the row in has set it aside until the pointer moves.
  const at = (await other.boundingBox())!
  await page.mouse.move(at.x + 60, at.y + 10)
  await page.mouse.move(at.x + 64, at.y + 12)
  await expect.poll(() => fill(other)).toBe(await color('var(--hover)'))
  expect(await own(other), 'the row has no ground of its own').toBe('rgba(0, 0, 0, 0)')
  const [rowBox, column] = await Promise.all([
    other.boundingBox(),
    overview.locator('[data-section="parts"]').evaluate((el) => ({ x: el.getBoundingClientRect().x, width: el.getBoundingClientRect().width })),
  ])
  // The row reaches 12px past the column on both sides.
  expectNear(rowBox!.x, column.x - 12, 'the row against the left edge')
  expectNear(rowBox!.width, column.width + 24, 'the row across the column')
  await row.click()
  await expect(row).toHaveAttribute('data-picked', 'true')
  const surface = overview.locator('li[data-open]')
  await expect(surface).toHaveCount(1)
  expect(await surface.evaluate((e) => getComputedStyle(e, '::before').backgroundColor), 'the open surface').toBe(await color('var(--accent-tint)'))
  await row.hover()
  expect(await row.evaluate((e) => getComputedStyle(e, '::before').display), 'the row inside the surface draws no second fill').toBe('none')
  // A key focus draws the ring inside the row, so it is never cut at the edge of the page.
  await row.focus()
  await page.keyboard.press('j')
  const ring = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement!)
    return { style: style.outlineStyle, offset: Number.parseFloat(style.outlineOffset) }
  })
  await expect(overview.locator('[data-row]:focus-visible')).toHaveCount(1)
  expect(ring.style).toBe('solid')
  expect(ring.offset, 'the ring is inset').toBeLessThan(0)
  const pageRing = await overview.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(pageRing, 'the page root shows no ring').toBe('none')
})

test('J and K step across a group head, and stop at the first head and the last row', async ({ page }) => {
  const overview = await openBoard(page, { file: SIXTY }, { width: 1440, height: 900 })
  const heads = overview.locator('[data-section="parts"] [data-head]')
  const groups = overview.locator('[data-section="parts"] section[aria-label]')
  const first = groups.nth(0)
  const second = groups.nth(1)
  await heads.first().focus()
  await page.keyboard.press('k')
  await expect(heads.first(), 'K on the first head').toBeFocused()
  await page.keyboard.press('j')
  await expect(first.locator('[data-row]').first(), 'J from the first head').toBeFocused()
  await first.locator('[data-row]').last().focus()
  await page.keyboard.press('ArrowDown')
  await expect(heads.nth(1), 'ArrowDown from the last row of a group').toBeFocused()
  await page.keyboard.press('j')
  await expect(second.locator('[data-row]').first(), 'J from a head').toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(heads.nth(1), 'ArrowUp from the first row of a group').toBeFocused()
  await page.keyboard.press('k')
  await expect(first.locator('[data-row]').last(), 'K from a head').toBeFocused()
  // Walking goes on into the next section, and stops at the last row of the page.
  // A row folded behind Show all is in the page but not on the walk.
  const last = overview.locator('[data-table] [data-row]').filter({ visible: true }).last()
  await last.focus()
  await page.keyboard.press('j')
  await expect(last, 'J on the last row').toBeFocused()
  await page.keyboard.press('End')
  await expect(last, 'End').toBeFocused()
  await page.keyboard.press('Home')
  await expect(heads.first(), 'Home').toBeFocused()
})

test('J walking down the list keeps each row below the stuck head and above the page bottom', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const overview = await openBoard(page, { file: SIXTY }, { width: 1440, height: 700 })
  await overview.locator('[data-row^="part:"]').first().focus()
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('j')
    const m = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="overview"]')!.getBoundingClientRect()
      const el = document.activeElement!
      const r = el.getBoundingClientRect()
      return { row: el.hasAttribute('data-row'), top: r.top - root.top, bottom: root.bottom - r.bottom }
    })
    // Under a group head of 44px.
    expect(m.top, `step ${i + 1}: below the stuck head`).toBeGreaterThanOrEqual(m.row ? 43.5 : -0.5)
    expect(m.bottom, `step ${i + 1}: above the page bottom`).toBeGreaterThanOrEqual(-0.5)
  }
})

test('a figure of three digits fits its signal, and a part row never overflows the page sideways', async ({ page }) => {
  const { text, layer } = await everyState()
  const board = JSON.parse(text) as { items: { id: string; kind: string; text: string; about: string }[] }
  board.items = Array.from({ length: 100 }, (_, i) => ({ id: `q-many-${i}`, kind: 'question', text: `Open question number ${i + 1}.`, about: 'web-form' }))
  const note = layer.notes[0]!
  for (let i = 0; i < 120; i++) layer.notes.push({ ...note, id: `note-many${String(i).padStart(3, '0')}` })
  await seedFolder(page, JSON.stringify(board), layer)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.locator('[data-detail]')).toBeAttached()
  if ((await page.getByTestId('overview').count()) === 0)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row="part:web-form"]')).toBeVisible()
  await fontsReady(page)
  const m = await overview.evaluate((root) => {
    const row = root.querySelector('[data-row="part:web-form"]')!
    const signals = [...row.querySelectorAll('[data-signal]')].map((slot) => {
      const box = slot.getBoundingClientRect()
      const num = slot.querySelector('[data-num]')
      const ink = num ? num.getBoundingClientRect() : undefined
      return {
        kind: slot.getAttribute('data-signal')!,
        text: num?.textContent ?? '',
        left: box.left,
        right: box.right,
        inkLeft: ink?.left,
        inkRight: ink?.right,
      }
    })
    return { signals, overflow: root.scrollWidth - root.clientWidth }
  })
  expect(m.signals.find((s) => s.kind === 'open')!.text, 'the open figure').toBe('100')
  expect(m.signals.find((s) => s.kind === 'yours')!.text, 'the notes figure').toBe('121')
  for (const s of m.signals) {
    if (s.inkLeft === undefined) continue
    expect(s.inkLeft, `${s.kind}: the figure inside its column`).toBeGreaterThanOrEqual(s.left - 0.5)
    expect(s.inkRight!, `${s.kind}: the figure inside its column`).toBeLessThanOrEqual(s.right + 0.5)
  }
  expect(m.overflow, 'no sideways overflow').toBeLessThanOrEqual(1)
})

test('a right-to-left name or summary keeps its start in view, and both cut at their end', async ({ page }) => {
  const overview = await openBoard(page, BOARDS[1]!, { width: 1440, height: 900 })
  const dirs = await overview
    .locator('[data-row^="part:"] [data-clamp], [data-head] [data-cut]')
    .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute('dir')).filter((d) => d !== null))])
  expect(dirs, 'the direction of names, summaries, and group labels').toEqual(['auto'])
  const m = await overview.locator('[data-row="part:ar-2"]').evaluate((row) =>
    [...row.querySelectorAll('[data-clamp]')].slice(0, 2).map((el, i) => {
      const range = document.createRange()
      range.setStart(el.firstChild!, 0)
      range.setEnd(el.firstChild!, 1)
      const first = range.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      return { sel: i === 0 ? 'name' : 'summary', first: { left: first.left, right: first.right }, box: { left: box.left, right: box.right } }
    }),
  )
  expect(m.length).toBe(2)
  for (const c of m) {
    expect(c.first.left, `${c.sel} of ar-2: its first letter inside the cell`).toBeGreaterThanOrEqual(c.box.left - 0.5)
    expect(c.first.right, `${c.sel} of ar-2: its first letter inside the cell`).toBeLessThanOrEqual(c.box.right + 0.5)
  }
})
