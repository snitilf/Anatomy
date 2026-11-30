/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { expectEdge, expectNear, fontsReady, pixel } from './geometry.ts'

/*
 * The Overview's rhythm, headings, and edges.
 * One rule per kind of space: sections 40 apart in every column, each heading one control-high box at its section's
 * top, content 4 under that box (8 when it starts with text), sub-groups 16 apart. Two left edges per column (A, and
 * B one row lead in) and two right edges (R, and the figures one row trail in).
 * One shipped example, the longest-text board, and the every-state board (Needs you showing), wide and one column.
 */

const EXAMPLE = 'src/examples/claude-code-harness.board.json'

type BoardName = 'example' | 'worst-text' | 'every-state' | 'sixty-parts' | 'url-shortener'
const BOARDS: { name: BoardName; file: string }[] = [
  { name: 'example', file: EXAMPLE },
  { name: 'worst-text', file: 'e2e/fixtures/worst-text.board.json' },
  { name: 'every-state', file: '' },
]

const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

/** Sections whose content starts with rows, a card, or the column header: 4 under the heading box. A section that starts
 * with a lone link also takes 4, since a link carries its own air as a row does. The rest start with text: 8. */
const ROW_LED = new Set(['needs', 'start', 'parts', 'between', 'details'])

async function openBoard(page: Page, board: { name: BoardName; file: string }, size?: { width: number; height: number }) {
  if (size) await page.setViewportSize(size)
  if (board.name === 'every-state') {
    const { text, layer } = await everyState()
    await seedFolder(page, text, layer)
    await page.goto('/')
    await page.getByRole('button', { name: 'Open folder' }).click()
    await expect(page.locator('[data-detail]')).toBeAttached()
  } else await open(page, board.file)
  if ((await page.getByTestId('overview').count()) === 0) await page.getByRole('tab', { name: 'Overview' }).click()
  const overview = page.getByTestId('overview')
  await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
  await fontsReady(page)
  return overview
}

interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** The page's sections in reading order, each with its box, its heading box, the box its heading sits in (the Parts
 * heading row), and the top of its first content. The header counts as a section with no heading. */
function sections(page: Page) {
  return page.getByTestId('overview').evaluate((root) => {
    const rect = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }
    const list = [root.querySelector('header')!, ...root.querySelectorAll('section[data-section]')]
    return list.map((el) => {
      const h2 = el.querySelector(':scope > h2, :scope > div > h2')
      const block = h2 && h2.parentElement !== el ? h2.parentElement! : h2
      const next = block?.nextElementSibling
      // Text-led content (sub-groups) is measured to its first sub-label.
      const first = next ? (next.querySelector('h3') ?? next) : undefined
      return {
        id: el.getAttribute('data-section') ?? 'head',
        box: rect(el),
        heading: h2 ? rect(h2) : undefined,
        block: block ? rect(block) : undefined,
        content: first ? rect(first) : undefined,
        link: first?.tagName === 'BUTTON',
      }
    })
  })
}

/** Sections grouped by column (their left edge) and ordered top to bottom. */
function columns<T extends { box: Rect }>(list: T[]): T[][] {
  const by = new Map<number, T[]>()
  for (const s of list) {
    const key = Math.round(s.box.left)
    by.set(key, [...(by.get(key) ?? []), s])
  }
  return [...by.values()].map((col) => col.sort((a, b) => a.box.top - b.box.top))
}

for (const board of BOARDS) {
  for (const size of WIDTHS) {
    const where = `${board.name} at ${size.name}`

    test(`${where}: sections 40 apart, one heading box, content 4 or 8 under it, and an even read between sections`, async ({ page }) => {
      const overview = await openBoard(page, board, size)
      const list = await sections(page)

      await test.step('sections are 40 apart in every column, the header included', () => {
        const cols = columns(list)
        expect(cols.length, `${where}: columns`).toBe(size.name === 'wide' ? 2 : 1)
        for (const col of cols) {
          expect(col.length, `${where}: sections in a column`).toBeGreaterThanOrEqual(2)
          for (let i = 1; i < col.length; i++) expectNear(col[i]!.box.top - col[i - 1]!.box.bottom, 40, `${where}: ${col[i - 1]!.id} to ${col[i]!.id}`)
        }
      })

      await test.step('every section heading is one 28px box at its section top, set 15/22 semibold', async () => {
        for (const s of list) {
          if (!s.heading) continue
          expectNear(s.heading.top, s.box.top, `${where}: ${s.id} heading top`)
          expectNear(s.heading.bottom - s.heading.top, 28, `${where}: ${s.id} heading height`)
          expectNear(s.block!.bottom - s.block!.top, 28, `${where}: ${s.id} heading row height`)
        }
        const fonts = await overview.locator('section > h2, section > div > h2').evaluateAll((hs) =>
          hs.map((h) => {
            const cs = getComputedStyle(h)
            return { size: cs.fontSize, line: cs.lineHeight, weight: cs.fontWeight, tracking: cs.letterSpacing }
          }),
        )
        expect(fonts.length).toBeGreaterThanOrEqual(5)
        for (const f of fonts) expect(f, `${where}: section heading type`).toEqual({ size: '15px', line: '22px', weight: '600', tracking: '-0.15px' })
      })

      await test.step('content starts 4 under a heading box, and 8 when it starts with text', () => {
        for (const s of list) {
          if (!s.block || !s.content) continue
          expectNear(s.content.top - s.block.bottom, ROW_LED.has(s.id) || s.link ? 4 : 8, `${where}: ${s.id} heading to content`)
        }
      })

      if (size.name === 'wide') {
        await test.step('the rail heading and the title share one cap line', async () => {
          // Inter's cap top is (ascent - cap height) below the top of a text range: (0.96875 - 0.7273) of the font size.
          const caps = await overview.evaluate((root) =>
            [root.querySelector('h1')!, root.querySelector('aside h2')!].map((el) => {
              const range = document.createRange()
              range.selectNodeContents(el.firstChild!)
              return range.getClientRects()[0]!.top + (0.96875 - 0.7273) * Number.parseFloat(getComputedStyle(el).fontSize)
            }),
          )
          expectEdge(caps[1]!, caps[0]!, `${where}: the rail heading's cap top against the title's`)
        })
      }

      await test.step('the space the eye reads between sections varies by at most 6 across the page', async () => {
        const gaps = await inkGaps(page)
        const values = gaps.map((g) => g.gap)
        expect(
          Math.max(...values) - Math.min(...values),
          `${where}: ${gaps.map((g) => `${g.from} to ${g.to} ${g.gap.toFixed(1)}`).join(', ')}`,
        ).toBeLessThanOrEqual(3)
      })
    })

    test(`${where}: every text, glyph, and figure sits on one of two left edges and two right edges per column`, async ({ page }) => {
      await openBoard(page, board, size)
      const e = await edges(page)
      const a = (rail: boolean) => (rail && e.railA !== undefined ? e.railA : e.A)
      for (const t of e.onA) expectEdge(t.x, a(t.rail), `${where}: ${t.what} on edge A`)
      expect(e.onB.length, `${where}: texts on edge B`).toBeGreaterThan(5)
      for (const t of e.onB) expectEdge(t.x, a(t.rail) + 20, `${where}: ${t.what} on edge B`)
      for (const t of e.glyphs) expectEdge(t.x, a(t.rail) + 6, `${where}: ${t.what} centered in the glyph slot`)
      for (const t of e.details) expectEdge(t.x, a(true) + 92, `${where}: ${t.what} on the Details value edge`)
      expect(e.figures.length, `${where}: Connections figures`).toBeGreaterThan(0)
      for (const t of e.figures) expectEdge(t.x, e.R - 20, `${where}: ${t.what} one trail inside the filter's right`)
      // Measured at a fine pointer only. Under a coarse pointer the 32px button, still centered on the slot, ends 2px past
      // its row's bleed box (inside the page padding); that is accepted, since the button is a ghost at rest and moving it
      // off the slot center would trade one 2px miss for another.
      for (const t of e.mapButtons) {
        expectEdge(t.x, e.R - 6, `${where}: ${t.what} centered on the trailing slot`)
        expect(t.right, `${where}: ${t.what} inside its row`).toBeLessThanOrEqual(t.rowRight + 0.5)
      }
    })
  }
}

test('sub-groups sit 16 apart, each sub-label 4 above its list, in Scope and in Open questions', async ({ page }, testInfo) => {
  // No shipped board has more than one kind of open question, so the example gets an unknown and an assumption.
  const board = JSON.parse(await readFile(EXAMPLE, 'utf8')) as { items: object[] }
  board.items.push({ id: 'u-rhythm', kind: 'unknown', text: 'How long a session can run before the context is compacted.' })
  board.items.push({ id: 'a-rhythm', kind: 'assumption', text: 'The reader uses the default settings.' })
  const file = testInfo.outputPath('kinds.board.json')
  await writeFile(file, JSON.stringify(board))
  for (const size of WIDTHS) {
    const overview = await openBoard(page, { name: 'example', file }, size)
    for (const id of ['scope', 'questions']) {
      const section = overview.locator(`[data-section='${id}']`)
      const gaps = await section.evaluate((el) => {
        const blocks = [...el.querySelectorAll('h3')].map((h) => h.parentElement!)
        return {
          between: blocks.slice(1).map((b, i) => b.getBoundingClientRect().top - blocks[i]!.getBoundingClientRect().bottom),
          label: [...el.querySelectorAll('h3')].map((h) => h.nextElementSibling!.getBoundingClientRect().top - h.getBoundingClientRect().bottom),
        }
      })
      expect(gaps.between.length, `${id} at ${size.name}: sub-groups`).toBeGreaterThanOrEqual(1)
      for (const gap of gaps.between) expectNear(gap, 16, `${id} at ${size.name}: sub-group to sub-group`)
      for (const gap of gaps.label) expectNear(gap, 4, `${id} at ${size.name}: sub-label to its list`)
    }
  }
})

/**
 * From the last line of each section (or the ring of the raised card, which is drawn ink too) to the first line of the
 * next section's heading in the same column, in line boxes: the box gaps are exact, so what varies is only the air
 * inside rows and links.
 */
function inkGaps(page: Page) {
  return page.getByTestId('overview').evaluate((root) => {
    const lines = (el: Element) => {
      const out: { top: number; bottom: number }[] = []
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const parent = n.parentElement!
        if (!(n.textContent ?? '').trim() || parent.closest('.sr-only')) continue
        const lh = Number.parseFloat(getComputedStyle(parent).lineHeight)
        const range = document.createRange()
        range.selectNodeContents(n)
        // A clamped paragraph (the goal) still reports the lines it hides: only lines inside its box are read.
        const box = parent.getBoundingClientRect()
        for (const r of range.getClientRects()) {
          if (r.width === 0 || r.top >= box.bottom) continue
          const mid = (r.top + r.bottom) / 2
          out.push({ top: mid - lh / 2, bottom: mid + lh / 2 })
        }
      }
      return out
    }
    const list = [root.querySelector('header')!, ...root.querySelectorAll('section[data-section]')]
    const items = list.map((el) => ({ el, left: Math.round(el.getBoundingClientRect().left), top: el.getBoundingClientRect().top }))
    const out: { from: string; to: string; gap: number }[] = []
    for (const a of items) {
      const b = items.filter((x) => x.left === a.left && x.top > a.top).sort((x, y) => x.top - y.top)[0]
      if (!b) continue
      const last = Math.max(...lines(a.el).map((l) => l.bottom), ...[...a.el.querySelectorAll('[data-raised]')].map((r) => r.getBoundingClientRect().bottom))
      const first = Math.min(...lines(b.el.querySelector('h2')!).map((l) => l.top))
      out.push({ from: a.el.getAttribute('data-section') ?? 'head', to: b.el.getAttribute('data-section')!, gap: first - last })
    }
    return out
  })
}

/** The left and right edges that every text, glyph, and figure on the page should sit on. */
function edges(page: Page) {
  return page.getByTestId('overview').evaluate((root) => {
    const own = (el: Element) => {
      const rects: DOMRect[] = []
      const walk = (node: Node, deep: boolean) => {
        for (const n of node.childNodes) {
          if (n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim()) {
            const range = document.createRange()
            range.selectNodeContents(n)
            rects.push(...[...range.getClientRects()].filter((r) => r.width > 0))
          } else if (deep && n instanceof Element && !n.classList.contains('sr-only')) walk(n, deep)
        }
      }
      // Every visible word, nested ones too: a label may open with a quiet word in its own span ("Inside").
      walk(el, true)
      const left = Math.min(...rects.map((r) => r.left))
      const right = Math.max(...rects.map((r) => r.right))
      // A cut text is seen only inside its box, where the ellipsis is drawn: on the right for a left-to-right text, on
      // the left for a right-to-left one, whose overflowing start lies left of the box.
      if (getComputedStyle(el).overflowX === 'visible') return { left, right }
      const box = el.getBoundingClientRect()
      return { left: Math.max(left, box.left), right: Math.min(right, box.right) }
    }
    const center = (el: Element) => {
      const r = el.getBoundingClientRect()
      return (r.left + r.right) / 2
    }
    const all = (sel: string) => [...root.querySelectorAll(sel)]
    const rail = root.querySelector('aside')
    const inRail = (el: Element) => rail?.contains(el) ?? false
    const tag = (el: Element, x: number) => ({ what: `${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 32)}"`, x, rail: inRail(el) })
    // A bullet's dot is drawn before its text: its center is the item's left plus the dot's offset and half its width.
    const dot = (li: Element) => {
      const cs = getComputedStyle(li, '::before')
      const r = li.getBoundingClientRect()
      return cs.content === 'none' || cs.content === 'normal' ? Number.NaN : r.left + Number.parseFloat(cs.left) + Number.parseFloat(cs.width) / 2
    }
    const filter = root.querySelector('[data-section="parts"] label')!
    return {
      A: own(root.querySelector('h1')!).left,
      railA: (() => {
        const h = rail?.querySelector('h2')
        return h ? own(h).left : undefined
      })(),
      R: filter.getBoundingClientRect().right,
      onA: [
        root.querySelector('header p')!,
        root.querySelector('[data-row^="meta:"]')!,
        ...all('section h2'),
        ...all('section h3:not([class*="groupHead"])'),
        ...all('header button[aria-expanded], [data-section="scope"] button, [data-section="questions"] button[aria-expanded], [data-row="between:more"]'),
        ...all('[data-section="needs"] > p, [data-section="parts"] > p'),
        ...all('[data-section="details"] dt'),
      ].map((el) => tag(el, own(el).left)),
      onB: [
        ...all('section li:not([class])').filter((li) => li.closest('ul')?.querySelector(':scope > li > button:first-child') === null),
        ...all('[data-head] > span:first-of-type'),
        ...all('[data-part-title]'),
        ...all('[data-section="questions"] [data-row^="question:"]'),
        ...all('[data-row^="between:"]:not([data-row="between:more"]) [class*="pairEnds"] > span:first-child'),
      ].map((el) => tag(el, own(el).left)),
      glyphs: [
        ...all(
          '[data-head] > svg:first-child, [data-row^="between:"] > svg:first-child, [data-row^="walk:"] > svg:first-child, [data-row^="lesson:"] > svg:first-child',
        ).map((el) => tag(el, center(el))),
        ...all('section li:not([class])')
          .filter((li) => li.closest('ul')?.querySelector(':scope > li > button:first-child') === null)
          .map((li) => ({ ...tag(li, dot(li)), what: `bullet of "${(li.textContent ?? '').slice(0, 24)}"` })),
      ],
      details: all('[data-section="details"] dd').map((dd) => tag(dd, own(dd).left)),
      figures: all('[data-row^="between:"]:not([data-row="between:more"]) [class*="meta"]').map((el) => tag(el, own(el).right)),
      mapButtons: all('[data-section="between"] button[aria-label$=" on the map"]').map((el) => ({
        ...tag(el, center(el)),
        right: el.getBoundingClientRect().right,
        rowRight: el.closest('li')!.querySelector('[data-row]')!.getBoundingClientRect().right,
      })),
    }
  })
}

for (const size of WIDTHS) {
  test(`Needs you at ${size.name} insets its rows 12 inside the card: glyphs at A + 18, text at A + 32, Send 12 from the right`, async ({ page }) => {
    const overview = await openBoard(page, BOARDS[2]!, size)
    const where = `every-state at ${size.name}`
    const card = overview.locator('[data-section="needs"] [data-raised]')
    const m = await card.evaluate((el) => {
      const r = el.getBoundingClientRect()
      const own = (node: Element) => {
        const range = document.createRange()
        range.selectNodeContents(node)
        return range.getClientRects()[0]!.left
      }
      return {
        left: r.left,
        right: r.right,
        border: getComputedStyle(el).borderLeftWidth,
        glyphs: [...el.querySelectorAll('li svg:first-of-type')].map((g) => {
          const b = g.getBoundingClientRect()
          return (b.left + b.right) / 2
        }),
        texts: [...el.querySelectorAll('[data-row^="needs:"] > span, li > span > span')].map(own),
        send: el.querySelector('[data-row="needs:send"]')!.getBoundingClientRect().right,
      }
    })
    expect(m.border, `${where}: the card draws its edge as a ring, not a border`).toBe('0px')
    expect(m.glyphs.length).toBeGreaterThanOrEqual(3)
    for (const g of m.glyphs) expectEdge(g, m.left + 18, `${where}: Needs you glyph`)
    for (const t of m.texts) expectEdge(t, m.left + 32, `${where}: Needs you text`)
    expectEdge(m.send, m.right - 12, `${where}: Send to agent right`)
  })
}

test('Scope bullets keep the reading measure in one column', async ({ page }) => {
  for (const board of BOARDS.slice(0, 2)) {
    const overview = await openBoard(page, board, { width: 1024, height: 768 })
    const widths = await overview.locator('[data-section="scope"] ul').evaluateAll((uls) =>
      uls.map((ul) => {
        const cs = getComputedStyle(ul)
        const ctx = document.createElement('canvas').getContext('2d')!
        ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
        return ul.getBoundingClientRect().width / ctx.measureText('0').width
      }),
    )
    for (const ch of widths) expect(ch, `${board.name}: Scope bullets in characters`).toBeLessThanOrEqual(68.5)
  }
})

test('the focused filter draws one ring, and / leaves its heading row 28 tall', async ({ page }) => {
  const overview = await openBoard(page, BOARDS[0]!, { width: 1440, height: 900 })
  const row = overview.locator('#ov-parts').locator('..')
  const before = await row.boundingBox()
  await overview.getByRole('heading', { level: 1 }).click()
  await page.keyboard.press('/')
  const input = overview.getByRole('searchbox', { name: 'Filter parts' })
  await expect(input).toBeFocused()
  const rings = await overview
    .locator('[data-section="parts"] label')
    .evaluate((label) => [label, ...label.querySelectorAll('*')].filter((el) => getComputedStyle(el).boxShadow !== 'none').map((el) => el.tagName))
  expect(rings, 'elements that draw a ring inside the filter').toEqual(['LABEL'])
  const after = await row.boundingBox()
  expectNear(after!.height, 28, 'the Parts heading row with the filter focused')
  expectNear(after!.y, before!.y, 'the Parts heading row does not move')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  for (const board of BOARDS) {
    test(`${board.name}: headings follow the coarse control height, Details rows stay 28, and text sits on two left edges`, async ({ page }) => {
      await openBoard(page, board)
      const where = `${board.name} on a phone`
      for (const s of await sections(page)) {
        if (!s.heading) continue
        expectNear(s.heading.top, s.box.top, `${where}: ${s.id} heading top`)
        expectNear(s.heading.bottom - s.heading.top, 36, `${where}: ${s.id} heading height`)
        expectNear(s.block!.bottom - s.block!.top, 36, `${where}: ${s.id} heading row height`)
      }
      const rows = await page
        .getByTestId('overview')
        .locator('[data-section="details"] dl > div')
        .evaluateAll((ds) => ds.map((d) => ({ height: d.getBoundingClientRect().height, button: d.querySelector('button')?.getBoundingClientRect().height })))
      for (const r of rows) {
        if (r.button === undefined) expectNear(r.height, 28, `${where}: a Details row of text`)
        else expectNear(r.height, Math.max(28, r.button), `${where}: a Details row with a link`)
      }
      const e = await edges(page)
      for (const t of e.onA) expectEdge(t.x, e.A, `${where}: ${t.what} on edge A`)
      for (const t of e.onB) expectEdge(t.x, e.A + 20, `${where}: ${t.what} on edge B`)
      // A coarse row has 12px of air under its text and a two-line part row 8, so the read between sections may vary
      // by that much more than on a desktop.
      const gaps = await inkGaps(page)
      const values = gaps.map((g) => g.gap)
      expect(
        Math.max(...values) - Math.min(...values),
        `${where}: ${gaps.map((g) => `${g.from} to ${g.to} ${g.gap.toFixed(1)}`).join(', ')}`,
      ).toBeLessThanOrEqual(6.5)
    })
  }
})

/*
 * The Parts table.
 * The column header and every row are separate grids on one set of tracks: a name track of one stable width that
 * holds a long name whole, the summary that yields first, the three figure columns, and the trailing slot. The column
 * header sticks to the top of the page and each group head sticks under it.
 */
const SIXTY: { name: BoardName; file: string } = { name: 'sixty-parts', file: 'e2e/fixtures/sixty-parts-walkthrough.board.json' }
const SHIPPED = ['src/examples/claude-code-harness.board.json', 'src/examples/anatomy.board.json', 'src/examples/how-an-llm-works.board.json']

/** The six column boxes of the column header and of every visible part row, the filter's right edge, and the header
 * word "Yours". Screen-reader text inside a row is not a column. */
function partsColumns(page: Page) {
  return page.getByTestId('overview').evaluate((root) => {
    const cols = (el: Element) =>
      [...el.children]
        .filter((c) => !c.classList.contains('sr-only'))
        .map((c) => {
          const r = c.getBoundingClientRect()
          return { left: r.left, right: r.right }
        })
    const header = root.querySelector('[data-parts-header]')!
    const yours = [...header.children].find((c) => c.textContent === 'Yours')!
    const range = document.createRange()
    range.selectNodeContents(yours)
    return {
      header: cols(header),
      rows: [...root.querySelectorAll('[data-row^="part:"]')].map((row) => ({ id: row.getAttribute('data-row')!, cols: cols(row) })),
      yoursText: range.getBoundingClientRect().right,
      filter: root.querySelector('[data-section="parts"] label')!.getBoundingClientRect().right,
    }
  })
}

const SHORTENER: { name: BoardName; file: string } = { name: 'url-shortener', file: 'e2e/fixtures/url-shortener.board.json' }

/** The focus ring's width: a row stepped onto keeps this much clear of the sticky heads and the page bottom. */
const RING = 2

/** Each part row's name-to-summary air, from the last visible thing in the name cell: the name's text, cut at its
 * own box where the ellipsis is drawn, or the proposal mark after it. */
function nameToSummary(rows: Element[]) {
  return rows.map((row) => {
    const title = row.querySelector('[data-part-title]')!
    const range = document.createRange()
    range.selectNodeContents(title)
    const mark = title.nextElementSibling
    const end = Math.max(Math.min(range.getBoundingClientRect().right, title.getBoundingClientRect().right), mark ? mark.getBoundingClientRect().right : 0)
    return { id: row.getAttribute('data-row')!, mark: mark !== null, gap: row.querySelector('[data-part-summary]')!.getBoundingClientRect().left - end }
  })
}

/** The focused part row's box, the bottom of the group head above it, and the bottom of the page's scrollport. */
function ringFrame(page: Page) {
  return page.getByTestId('overview').evaluate((el) => {
    const row = document.activeElement!.closest('[data-row]')!
    const r = row.getBoundingClientRect()
    return {
      top: r.top,
      bottom: r.bottom,
      under: row.closest('ul')!.previousElementSibling!.getBoundingClientRect().bottom,
      end: el.getBoundingClientRect().top + el.clientHeight,
    }
  })
}

test.describe('the Parts table', () => {
  for (const board of [BOARDS[0]!, BOARDS[1]!, BOARDS[2]!]) {
    for (const size of WIDTHS) {
      const where = `${board.name} at ${size.name}`

      test(`${where}: every column has one left and one right edge from the header down, and the figures end one trail inside the filter`, async ({ page }) => {
        await openBoard(page, board, size)
        const t = await partsColumns(page)
        expect(t.header.length, `${where}: header columns`).toBe(6)
        expect(t.rows.length, `${where}: part rows`).toBeGreaterThan(3)
        for (const row of t.rows) {
          expect(row.cols.length, `${where}: ${row.id} columns`).toBe(6)
          for (let i = 0; i < 6; i++) {
            expectNear(row.cols[i]!.left, t.header[i]!.left, `${where}: ${row.id} column ${i + 1} left`)
            expectNear(row.cols[i]!.right, t.header[i]!.right, `${where}: ${row.id} column ${i + 1} right`)
          }
        }
        // The header word "Yours" and the last figure column end where every figure on the page ends.
        expectNear(t.yoursText, t.filter - 20, `${where}: the header word Yours`)
        expectNear(t.header[4]!.right, t.filter - 20, `${where}: the Yours column`)
      })
    }
  }

  // One test per board: a second board opened in the same page would find the first one's map still on screen.
  for (const file of SHIPPED) {
    test(`every part name is whole at 1440 and 1280 on ${file.split('/').pop()}`, async ({ page }) => {
      const overview = await openBoard(page, { name: 'example', file }, { width: 1440, height: 900 })
      for (const width of [1440, 1280]) {
        await page.setViewportSize({ width, height: 900 })
        const cut = await overview
          .locator('[data-part-title]')
          .evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent))
        expect(cut, `${file} at ${width}: names cut short`).toEqual([])
      }
    })
  }

  test('the name column is 200 wide on every board at every width, and a long name yields only its own cell', async ({ page }) => {
    for (const size of WIDTHS) {
      for (const board of [BOARDS[0]!, BOARDS[1]!, SIXTY]) {
        const overview = await openBoard(page, board, size)
        const w = await overview.locator('[data-parts-header] > :first-child').evaluate((el) => el.getBoundingClientRect().width)
        expectNear(w, 200, `${board.name} at ${size.name}: name column`)
      }
    }
  })

  for (const board of [BOARDS[0]!, BOARDS[1]!, SIXTY, SHORTENER]) {
    test(`${board.name}: a name ends at least 16 before its summary`, async ({ page }) => {
      for (const size of WIDTHS) {
        const overview = await openBoard(page, board, size)
        const gaps = await overview.locator('[data-row^="part:"]').evaluateAll(nameToSummary)
        for (const g of gaps) expect(g.gap, `${board.name} at ${size.name}: ${g.id} name to summary`).toBeGreaterThanOrEqual(15.5)
        if (board.name === 'url-shortener') expect(gaps.filter((g) => g.mark).length, 'rows with a proposal mark after the name').toBeGreaterThan(0)
      }
    })
  }

  for (const size of WIDTHS) {
    test(`at ${size.name} the column header sticks to the top of the page, and the group head in view sticks under it`, async ({ page }) => {
      const overview = await openBoard(page, SIXTY, size)
      const second = overview.locator('[data-section="parts"] [data-head]').nth(1)
      // Scroll so the second group's first rows have passed under the top of the page.
      await overview.evaluate((el, by) => {
        const head = el.querySelectorAll('[data-section="parts"] [data-head]')[1]!
        el.scrollTop += head.getBoundingClientRect().top - el.getBoundingClientRect().top + by
      }, 120)
      const m = await overview.evaluate((el) => {
        const header = el.querySelector('[data-parts-header]')!.getBoundingClientRect()
        return { page: el.getBoundingClientRect().top, top: header.top, bottom: header.bottom }
      })
      expectNear(m.top, m.page, `${size.name}: the column header against the page's top`)
      expectNear((await second.boundingBox())!.y, m.bottom, `${size.name}: the second group head against the header's bottom`)
      // The header paints over the rows that pass under it, and the group head over the rows under it.
      const bg = await overview.locator('[data-parts-header]').evaluate((el) => getComputedStyle(el).backgroundColor)
      expect(bg, `${size.name}: the header background`).not.toBe('rgba(0, 0, 0, 0)')
      const hits = await overview.evaluate((el) => {
        const header = el.querySelector('[data-parts-header]')!.getBoundingClientRect()
        const head = el.querySelectorAll('[data-section="parts"] h3')[1]!.getBoundingClientRect()
        const x = header.left + header.width / 2
        return {
          header: document.elementFromPoint(x, (header.top + header.bottom) / 2)?.closest('[data-parts-header]') !== null,
          head: document.elementFromPoint(x, (head.top + head.bottom) / 2)?.closest('h3') !== null,
        }
      })
      expect(hits, `${size.name}: what is on top of the rows`).toEqual({ header: true, head: true })
    })
  }

  test('a stuck group head is as wide as the rows that pass under it, and both heads cover the focus ring of a row under them', async ({ page }) => {
    const overview = await openBoard(page, SIXTY, { width: 1440, height: 900 })
    const rows = overview.locator('[data-row^="part:"]')
    await rows.nth(19).focus()
    await page.keyboard.press('j')
    const target = rows.nth(20)
    await expect(target).toBeFocused()
    const id = (await target.getAttribute('data-row'))!
    // The focused row under the group head, then under the column header.
    for (const under of ['group head', 'column header'] as const) {
      const m = await overview.evaluate(
        (el, [id, under]) => {
          const row = el.querySelector(`[data-row="${id}"]`)!
          const head = row.closest('ul')!.previousElementSibling!
          const header = el.querySelector('[data-parts-header]')!
          // Where each head sticks: the column header at the page top, the group head at the header's bottom.
          const stuck = el.getBoundingClientRect().top + (under === 'group head' ? header.getBoundingClientRect().height : 0)
          el.scrollTop += row.getBoundingClientRect().top - stuck
          const r = row.getBoundingClientRect()
          const c = (under === 'group head' ? head : header).getBoundingClientRect()
          return { row: { left: r.left, right: r.right, top: r.top }, cover: { left: c.left, right: c.right, top: c.top, bottom: c.bottom } }
        },
        [id, under] as const,
      )
      expectNear(m.row.top, m.cover.top, `the row under the ${under}`)
      expectNear(m.cover.left, m.row.left, `the ${under}'s left edge against the row's`)
      expectNear(m.cover.right, m.row.right, `the ${under}'s right edge against the row's`)
      const y = Math.round((m.cover.top + m.cover.bottom) / 2)
      const page_ = await pixel(page, Math.round(m.row.left) - 8, y)
      for (const x of [Math.floor(m.row.left) - 1, Math.ceil(m.row.right)])
        expect(await pixel(page, x, y), `the ring beside the ${under} at x ${x}`).toEqual(page_)
    }
  })

  for (const [key, step] of [
    ['k', -1],
    ['ArrowUp', -1],
    ['j', 1],
    ['ArrowDown', 1],
  ] as const) {
    test(`${key} onto a row under the sticky heads or past the page bottom lands it in view with its whole ring, at once under reduced motion`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const overview = await openBoard(page, SIXTY, { width: 1440, height: 900 })
      const rows = overview.locator('[data-row^="part:"]')
      const start = rows.nth(20)
      await start.focus()
      await page.keyboard.press(step < 0 ? 'j' : 'k')
      await page.keyboard.press(step < 0 ? 'k' : 'j')
      await expect(start).toBeFocused()
      // Put the row the key steps onto under the column header and the group head, or just past the page bottom.
      await overview.evaluate(
        (el, [id, step]) => {
          const row = el.querySelector(`[data-row="${id}"]`)!.getBoundingClientRect()
          const page = el.getBoundingClientRect()
          if (step < 0) el.scrollTop += row.top - page.top - 40
          else el.scrollTop += row.bottom - (page.top + el.clientHeight) + 4
        },
        [(await start.getAttribute('data-row'))!, step] as const,
      )
      await page.keyboard.press(key)
      await expect(rows.nth(20 + step)).toBeFocused()
      const m = await ringFrame(page)
      expect(m.top, `${key}: the row top against the bottom of the group head above it, one ring clear`).toBeGreaterThanOrEqual(m.under + RING - 0.5)
      expect(m.bottom, `${key}: the row bottom against the page bottom, one ring clear`).toBeLessThanOrEqual(m.end - RING + 0.5)
    })
  }

  test('Tab and Shift+Tab onto the remembered row under the sticky heads bring it below them with its whole ring', async ({ page }) => {
    const overview = await openBoard(page, SIXTY, { width: 1440, height: 900 })
    const rows = overview.locator('[data-row^="part:"]')
    await rows.nth(19).focus()
    await page.keyboard.press('j')
    const target = rows.nth(20)
    await expect(target).toBeFocused()
    const id = (await target.getAttribute('data-row'))!
    for (const [key, from] of [
      ['Tab', 'its own group head'],
      ['Shift+Tab', 'the next group head'],
    ] as const) {
      await overview.evaluate(
        (el, [id, from]) => {
          const row = el.querySelector(`[data-row="${id}"]`)!
          el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 40
          const group = row.closest('ul')!.parentElement!
          const head = (from === 'its own group head' ? group : group.nextElementSibling!).querySelector<HTMLElement>('[data-head]')!
          head.focus({ preventScroll: true })
        },
        [id, from] as const,
      )
      await page.keyboard.press(key)
      await expect(target, `${key} from ${from}`).toBeFocused()
      const m = await ringFrame(page)
      expect(m.top, `${key} from ${from}: the row top against the bottom of the group head above it, one ring clear`).toBeGreaterThanOrEqual(
        m.under + RING - 0.5,
      )
    }
  })

  test('K onto a stuck group head keeps its whole focus ring in view, above it as beside it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const overview = await openBoard(page, SIXTY, { width: 1440, height: 900 })
    const second = overview.locator('[data-section="parts"] > div:has(> h3)').nth(1)
    // The second group head stuck under the column header, its first rows passed under them.
    await overview.evaluate((el) => {
      const head = el.querySelectorAll('[data-section="parts"] [data-head]')[1]!
      el.scrollTop += head.getBoundingClientRect().top - el.getBoundingClientRect().top + 120
    })
    await second.locator('[data-row]').nth(5).focus()
    for (let i = 0; i < 6; i++) await page.keyboard.press('k')
    const head = second.locator('[data-head]')
    await expect(head).toBeFocused()
    const m = await head.evaluate((el) => {
      const r = el.getBoundingClientRect()
      return { left: r.left, top: r.top, bottom: r.bottom }
    })
    const ring = await pixel(page, Math.floor(m.left) - 1, Math.round((m.top + m.bottom) / 2))
    expect(await pixel(page, Math.round(m.left) + 60, Math.floor(m.top) - 1), 'the ring above the group head').toEqual(ring)
  })

  test('J and K step across a group head, and stop at the first head and the last row', async ({ page }) => {
    const overview = await openBoard(page, SIXTY, { width: 1440, height: 900 })
    const heads = overview.locator('[data-section="parts"] [data-head]')
    const first = overview.locator('[data-section="parts"] > div:has(> h3)').nth(0)
    const second = overview.locator('[data-section="parts"] > div:has(> h3)').nth(1)
    await heads.first().focus()
    await page.keyboard.press('k')
    await expect(heads.first(), 'K on the first head').toBeFocused()
    await page.keyboard.press('j')
    await expect(first.locator('[data-row]').first(), 'J from the first head').toBeFocused()
    await first.locator('[data-row]').last().focus()
    await page.keyboard.press('ArrowDown')
    await expect(heads.nth(1), 'ArrowDown from the last row of a group').toBeFocused()
    await page.keyboard.press('j')
    await expect(second.locator('[data-row]').first(), 'J from a group head').toBeFocused()
    await page.keyboard.press('ArrowUp')
    await expect(heads.nth(1), 'ArrowUp from the first row of a group').toBeFocused()
    await page.keyboard.press('k')
    await expect(first.locator('[data-row]').last(), 'K from a group head').toBeFocused()
    const last = overview.locator('[data-row^="part:"]').last()
    await last.focus()
    await page.keyboard.press('j')
    await expect(last, 'J on the last row').toBeFocused()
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
    if ((await page.getByTestId('overview').count()) === 0) await page.getByRole('tab', { name: 'Overview' }).click()
    const overview = page.getByTestId('overview')
    await expect(overview.locator('[data-row="part:web-form"]')).toBeVisible()
    await fontsReady(page)
    const m = await overview.evaluate((root) => {
      const ink = (el: Element) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        const r = range.getBoundingClientRect()
        return { left: r.left, right: r.right, width: r.width }
      }
      const row = root.querySelector('[data-row="part:web-form"]')!
      const slots = [...row.querySelectorAll('[data-slot]')].map((slot) => {
        const box = slot.getBoundingClientRect()
        const seen = [...slot.children].filter((c) => !c.classList.contains('sr-only')).map((c) => c.getBoundingClientRect())
        return {
          slot: slot.getAttribute('data-slot')!,
          text: slot.textContent,
          left: box.left,
          right: box.right,
          inkLeft: Math.min(...seen.map((r) => r.left), box.right),
        }
      })
      const words = [...root.querySelector('[data-parts-header]')!.children]
        .slice(2, 5)
        .map((c) => ({ word: c.textContent, width: c.getBoundingClientRect().width, text: ink(c).width }))
      return { slots, words }
    })
    expect(m.slots.find((s) => s.slot === 'open')!.text, 'the open figure').toContain('100')
    expect(m.slots.find((s) => s.slot === 'notes')!.text, 'the notes figure').toContain('121')
    for (const s of m.slots) expect(s.inkLeft, `${s.slot}: the icon and figure inside the column`).toBeGreaterThanOrEqual(s.left - 0.5)
    for (const w of m.words) expect(w.width - w.text, `the header word ${w.word}: room to spare in its column`).toBeGreaterThanOrEqual(1.5)
  })

  test('a right-to-left name or summary keeps its start in view, and a name cuts at its end', async ({ page }) => {
    const overview = await openBoard(page, BOARDS[1]!, { width: 1440, height: 900 })
    const dirs = await overview
      .locator('[data-part-title], [data-part-summary], [data-section="parts"] [class*="groupLabel"]')
      .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute('dir')))])
    expect(dirs, 'the direction of names, summaries, and group labels').toEqual(['auto'])
    const m = await overview.locator('[data-row="part:ar-2"]').evaluate((row) =>
      ['[data-part-title]', '[data-part-summary]'].map((sel) => {
        const el = row.querySelector(sel)!
        const range = document.createRange()
        range.setStart(el.firstChild!, 0)
        range.setEnd(el.firstChild!, 1)
        const first = range.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        return {
          sel,
          cut: el.scrollWidth > el.clientWidth,
          first: { left: first.left, right: first.right },
          box: { left: box.left, right: box.right },
        }
      }),
    )
    for (const c of m) {
      // A summary wraps over two lines, so only the name is long enough to be cut on one line.
      if (c.sel === '[data-part-title]') expect(c.cut, `${c.sel} of ar-2 is long enough to cut`).toBe(true)
      expect(c.first.left, `${c.sel} of ar-2: its first letter inside the cell`).toBeGreaterThanOrEqual(c.box.left - 0.5)
      expect(c.first.right, `${c.sel} of ar-2: its first letter inside the cell`).toBeLessThanOrEqual(c.box.right + 0.5)
    }
  })
})

test.describe('the Parts table on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('rows keep the name over the summary, and the column header is hidden', async ({ page }) => {
    for (const board of [BOARDS[0]!, BOARDS[1]!]) {
      const overview = await openBoard(page, board)
      await expect(overview.locator('[data-parts-header]')).toBeHidden()
      const rows = await overview.locator('[data-row^="part:"]').evaluateAll((els) =>
        els.map((row) => ({
          id: row.getAttribute('data-row')!,
          title: row.querySelector('[data-part-title]')!.getBoundingClientRect(),
          summary: row.querySelector('[data-part-summary]')!.getBoundingClientRect(),
        })),
      )
      expect(rows.length).toBeGreaterThan(3)
      for (const r of rows) {
        expect(r.summary.top, `${board.name}: ${r.id} summary under its name`).toBeGreaterThanOrEqual(r.title.bottom - 0.5)
        expectNear(r.summary.left, r.title.left, `${board.name}: ${r.id} summary on the name's edge`)
      }
    }
  })

  test('the group head in view sticks to the top of the page, over the rows under it', async ({ page }) => {
    const overview = await openBoard(page, SIXTY)
    const m = await overview.evaluate((el) => {
      const head = el.querySelectorAll('[data-section="parts"] h3')[1]!
      el.scrollTop += head.getBoundingClientRect().top - el.getBoundingClientRect().top + 120
      const r = head.getBoundingClientRect()
      return {
        page: el.getBoundingClientRect().top,
        top: r.top,
        onTop: document.elementFromPoint(r.left + r.width / 2, (r.top + r.bottom) / 2)?.closest('h3') === head,
      }
    })
    expectNear(m.top, m.page, 'the group head against the top of the page')
    expect(m.onTop, 'the group head paints over the rows').toBe(true)
  })
})
