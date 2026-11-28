/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import { expectEdge, expectNear, fontsReady } from './geometry.ts'

/*
 * The Overview's rhythm, headings, and edges (the design pass, decisions 1.1 to 1.3 and the ledger rows O-1 to O-5,
 * O-10, O-12, O-13, O-17 to O-21, O-23, O-24).
 * One rule per kind of space: sections 40 apart in every column, each heading one control-high box at its section's
 * top, content 4 under that box (8 when it starts with text), sub-groups 16 apart. Two left edges per column (A, and
 * B one row lead in) and two right edges (R, and the figures one row trail in).
 * One shipped example, the longest-text board, and the every-state board (Needs you showing), wide and one column.
 */

const EXAMPLE = 'src/examples/claude-code-harness.board.json'

type BoardName = 'example' | 'worst-text' | 'every-state'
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
 * with a lone link ("N on parts") also takes 4, since a link carries its own air as a row does. The rest start with text: 8. */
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
        expect(Math.max(...values) - Math.min(...values), `${where}: ${gaps.map((g) => `${g.from} to ${g.to} ${g.gap.toFixed(1)}`).join(', ')}`).toBeLessThanOrEqual(3)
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
      return { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)) }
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
        ...all('header button[aria-expanded], [data-section="scope"] button, [data-row="questions:parts"], [data-row="between:more"]'),
        ...all('[data-section="needs"] > p, [data-section="parts"] > p'),
        ...all('[data-section="details"] dt'),
      ].map((el) => tag(el, own(el).left)),
      onB: [
        ...all('section li:not([class])').filter((li) => li.closest('ul')?.querySelector(':scope > li > button') === null),
        ...all('[data-head] > span:first-of-type'),
        ...all('[data-part-title]'),
        ...all('[data-row^="between:"]:not([data-row="between:more"]) [class*="pairEnds"] > span:first-child'),
      ].map((el) => tag(el, own(el).left)),
      glyphs: [
        ...all('[data-head] > svg:first-child, [data-row^="between:"] > svg:first-child, [data-row^="walk:"] > svg:first-child, [data-row^="lesson:"] > svg:first-child').map((el) => tag(el, center(el))),
        ...all('section li:not([class])')
          .filter((li) => li.closest('ul')?.querySelector(':scope > li > button') === null)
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
  const rings = await overview.locator('[data-section="parts"] label').evaluate((label) =>
    [label, ...label.querySelectorAll('*')].filter((el) => getComputedStyle(el).boxShadow !== 'none').map((el) => el.tagName),
  )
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
      const rows = await page.getByTestId('overview').locator('[data-section="details"] dl > div').evaluateAll((ds) =>
        ds.map((d) => ({ height: d.getBoundingClientRect().height, button: d.querySelector('button')?.getBoundingClientRect().height })),
      )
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
      expect(Math.max(...values) - Math.min(...values), `${where}: ${gaps.map((g) => `${g.from} to ${g.to} ${g.gap.toFixed(1)}`).join(', ')}`).toBeLessThanOrEqual(6.5)
    })
  }
})
