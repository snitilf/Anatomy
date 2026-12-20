/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { open, openKept, settle, settleMap } from './helpers.ts'

/*
 * D240 and D241: a line label never covers the edge of a card or touches another label, at the size it is painted at
 * the current zoom, and a line never runs through a group name, which is drawn above the lines on a cutout.
 */

const EXAMPLES = ['src/examples/anatomy.board.json', 'src/examples/claude-code-harness.board.json', 'src/examples/how-an-llm-works.board.json']
/** The hub board: a line runs into the first card of a group under the name of the group. */
const HUB = 'e2e/fixtures/agent-loop-hub.board.json'
const CROWDED = ['e2e/fixtures/forty-parts.board.json', 'e2e/fixtures/sixty-parts.board.json']
/** A board that leaves a label out of its first view at 1024x768. */
const LEFT_OUT = 'e2e/fixtures/thirteen-parts.board.json'
/**
 * The labels left out of the first view, by board and window width. The letters are wider than the room that the layout
 * keeps for a label, and no card moves for them. The map counts these labels, and each one shows closer in.
 */
const LEFT_OUT_AT_FIRST: Record<string, Record<number, string[]>> = {
  [EXAMPLES[1]!]: { 1024: ['proposed tool call'] },
  [EXAMPLES[2]!]: {
    1400: ['a model that continues text', 'vectors with context mixed in'],
    1024: ['a model that continues text', "the last layer's vector", 'vectors with context mixed in'],
  },
  [HUB]: {
    1400: ['runs the approved call', 'what should happen next?'],
    1024: ['runs the approved call', 'what should happen next?'],
  },
}
// At 1440x900 the line into the first card of a group on the hub board passes 1px beside the end of the name, so the wide size is a little smaller.
const SIZES = [
  { width: 1400, height: 880 },
  { width: 1024, height: 768 },
]
/** The room a label keeps on screen, less half a pixel for the cutout, which is measured to the half pixel. */
const CLEAR = 3.5

interface Seen {
  step: string | null
  far: boolean
  shown: number
  /** A shown label within `CLEAR` of a card or of another shown label. */
  touching: string[]
  /** A group name cut short, or wider than its area. */
  cut: string[]
  /** A line that runs under a group name, and whether the name is drawn above it there. */
  crossings: { name: string; above: boolean }[]
}

/** What the map shows now: every shown label against the cards and the other labels, and every group name against the lines. */
function look(page: Page, clear: number): Promise<Seen> {
  return page.evaluate((clear) => {
    const map = document.querySelector<HTMLElement>('.react-flow')!
    const shown = (el: Element) => {
      const s = getComputedStyle(el)
      return s.visibility === 'visible' && s.opacity === '1'
    }
    const near = (a: DOMRect, b: DOMRect, m: number) => a.left - m < b.right && a.right + m > b.left && a.top - m < b.bottom && a.bottom + m > b.top
    const cards = [...document.querySelectorAll('.react-flow__node-card')].map((c) => c.getBoundingClientRect())
    const labels = [...document.querySelectorAll<HTMLElement>('[data-label]')]
      .filter((l) => shown(l) && !l.hasAttribute('data-hidden'))
      .map((l) => ({ text: l.textContent ?? '', cutouts: [...l.querySelectorAll('[data-cutout]')].map((c) => c.getBoundingClientRect()) }))
    const touching: string[] = []
    for (const [i, l] of labels.entries()) {
      for (const c of l.cutouts) {
        if (cards.some((card) => near(c, card, clear))) touching.push(`${l.text} on a card`)
        for (const other of labels.slice(i + 1)) if (other.cutouts.some((o) => near(c, o, clear))) touching.push(`${l.text} by ${other.text}`)
      }
    }
    const names = [...document.querySelectorAll<HTMLElement>('[data-group-name]')].filter(shown)
    const cut: string[] = []
    const areas = [...document.querySelectorAll('.react-flow__node-group-area')].map((a) => a.getBoundingClientRect())
    for (const n of names) {
      if (n.scrollWidth > n.clientWidth + 1) cut.push(`${n.textContent} is cut`)
      const words = n.querySelector('[data-cutout]')!.getBoundingClientRect()
      if (!areas.some((a) => words.left >= a.left && words.right <= a.right - 8 && words.top >= a.top)) cut.push(`${n.textContent} leaves its area`)
    }
    // Where a line runs under a name, the name is what the pointer would meet first, were it to take the pointer.
    const paths = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].filter((p) => shown(p.closest('g')!))
    const crossings: { name: string; above: boolean }[] = []
    for (const n of names) {
      const box = n.querySelector('[data-cutout]')!.getBoundingClientRect()
      let at: { x: number; y: number } | undefined
      for (const p of paths) {
        if (!near(p.getBoundingClientRect(), box, 0)) continue
        const m = p.getScreenCTM()!
        const length = p.getTotalLength()
        // Every second unit along the line. A line cannot reach the name sooner than in a straight run, so the units of that run are left out.
        for (let t = 0; t <= length && !at;) {
          const q = p.getPointAtLength(t)
          const x = q.x * m.a + m.e
          const y = q.y * m.d + m.f
          if (x > box.left + 2 && x < box.right - 2 && y > box.top + 2 && y < box.bottom - 2) at = { x, y }
          const away = Math.hypot(Math.max(box.left - x, 0, x - box.right), Math.max(box.top - y, 0, y - box.bottom))
          t += 2 * Math.max(1, Math.floor(away / m.a / 2))
        }
        if (at) break
      }
      if (!at) continue
      n.style.pointerEvents = 'auto'
      const stack = document.elementsFromPoint(at.x, at.y)
      n.style.pointerEvents = ''
      const name = stack.findIndex((e) => n.contains(e))
      const line = stack.findIndex((e) => e instanceof SVGElement && e.closest('.react-flow__edge') !== null)
      crossings.push({ name: n.textContent ?? '', above: name >= 0 && (line < 0 || name < line) })
    }
    return { step: map.getAttribute('data-label-step'), far: map.closest('[data-far]') !== null, shown: labels.length, touching, cut, crossings }
  }, clear)
}

async function zoom(page: Page, way: 'in' | 'out') {
  const button = page.getByRole('button', { name: way === 'in' ? /zoom in/i : /zoom out/i })
  if (!(await button.isEnabled())) return false
  await button.click()
  await settleMap(page)
  await settle(page)
  return true
}

/** Fails on a shown label that covers a card or touches another, a group name that is cut, or a line drawn over a name. */
function expectClear(seen: Seen, where: string) {
  expect(seen.touching, where).toEqual([])
  expect(seen.cut, where).toEqual([])
  for (const c of seen.crossings) expect(c.above, `${c.name}, ${where}`).toBe(true)
}

test.describe('labels and group names at every zoom', () => {
  for (const file of [...EXAMPLES, HUB]) {
    for (const size of SIZES) {
      test(`no label covers a card or touches another, and no line runs over a group name (${file}, ${size.width} wide)`, async ({ page }) => {
        await page.setViewportSize(size)
        await open(page, file)
        await settle(page)
        // Every label of an example and of the hub board shows in its first view, but for the known ones, and the map counts those.
        const known = LEFT_OUT_AT_FIRST[file]?.[size.width] ?? []
        const at = await page.locator('.react-flow').getAttribute('data-label-step')
        const out = await page.locator(`[data-label][data-hidden], [data-label][data-no-room~="${at}"]`).allTextContents()
        expect(out.sort()).toEqual(known)
        await expect(page.getByText(/\d+ labels? hidden/)).toHaveCount(known.length > 0 ? 1 : 0)
        if (known.length > 0) {
          // The note has the corners and the side padding of a button, not those of the floating bars, which make one line a pill.
          const note = page.getByTestId('hidden-detail')
          await expect(note).toHaveCSS('border-radius', '8px')
          await expect(note).toHaveCSS('padding', '4px 12px')
        }
        let crossed = 0
        // The fit, then two steps in, which cover the label scales from the fit up to full size.
        for (let step = 0; step < 3; step++) {
          const seen = await look(page, CLEAR)
          expect(seen.far).toBe(false)
          expectClear(seen, `label step ${seen.step}`)
          crossed += seen.crossings.length
          if (!(await zoom(page, 'in'))) break
        }
        // On the hub board a line runs into the first card of a group under its name, so the check above means something.
        if (file === HUB) expect(crossed).toBeGreaterThan(0)
      })
    }
  }

  for (const file of CROWDED) {
    test(`no label covers a card or touches another on a crowded board, once the map is near (${file})`, async ({ page }) => {
      await page.setViewportSize(SIZES[1]!)
      await open(page, file)
      // Full size, then out to the last zoom before the far view.
      await page.keyboard.press('Shift+Digit0')
      await settleMap(page)
      await settle(page)
      for (let step = 0; step < 3; step++) {
        const seen = await look(page, CLEAR)
        expect(seen.far).toBe(false)
        expectClear(seen, `label step ${seen.step}`)
        if (!(await zoom(page, 'out'))) break
        if (await page.locator('[data-hover-scope][data-far]').count()) break
      }
    })
  }

  test('a label with no room comes back when a card at one of its ends is hovered or selected', async ({ page }) => {
    await page.setViewportSize(SIZES[1]!)
    await open(page, LEFT_OUT)
    await settle(page)
    const step = await page.locator('.react-flow').getAttribute('data-label-step')
    const left = page.locator(`[data-label][data-no-room~="${step}"]`).first()
    await expect(left).toBeAttached()
    await expect(left).toHaveCSS('visibility', 'hidden')
    const [from] = (await left.getAttribute('data-ends'))!.split(' ')
    const card = page.locator(`.react-flow__node-card[data-id="${from}"]`)
    await card.hover()
    await expect(left).toHaveCSS('visibility', 'visible')
    // It lies over the cards while it shows.
    expect(Number(await left.evaluate((el) => getComputedStyle(el).zIndex))).toBeGreaterThan(0)
    // The empty map on the left of the board.
    const empty = { x: 60, y: 400 }
    await page.mouse.move(empty.x, empty.y)
    await expect(left).toHaveCSS('visibility', 'hidden')
    await card.click()
    await expect(left).toHaveCSS('visibility', 'visible')
    await page.mouse.click(empty.x, empty.y)
    await expect(left).toHaveCSS('visibility', 'hidden')
  })

  test('a label with no room stays while the pointer is on it, and comes back on keyboard focus', async ({ page }) => {
    await page.setViewportSize(SIZES[1]!)
    await open(page, LEFT_OUT)
    await settle(page)
    const step = await page.locator('.react-flow').getAttribute('data-label-step')
    const left = page.locator(`[data-label][data-no-room~="${step}"]`).first()
    await expect(left).toHaveCSS('visibility', 'hidden')
    const edge = (await left.getAttribute('data-edge'))!
    const [from] = (await left.getAttribute('data-ends'))!.split(' ')
    // Onto its line where it passes nearest the label and nothing lies over it: the label comes back. Then onto the label, where it stays, move after move.
    const box = (await left.boundingBox())!
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    const onLine = await page.evaluate(
      ({ id, x, y }) => {
        const path = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-interaction`)!
        const m = path.getScreenCTM()!
        let best = { x: 0, y: 0, d: Infinity }
        for (let l = 0; l <= path.getTotalLength(); l += 2) {
          const p = path.getPointAtLength(l).matrixTransform(m)
          const d = Math.hypot(p.x - x, p.y - y)
          if (d < best.d && document.elementFromPoint(p.x, p.y) === path) best = { x: p.x, y: p.y, d }
        }
        return best
      },
      { id: edge, ...at },
    )
    await page.mouse.move(onLine.x - 150, onLine.y - 150)
    await page.mouse.move(onLine.x, onLine.y, { steps: 10 })
    await expect(left).toHaveCSS('visibility', 'visible')
    await page.mouse.move(at.x, at.y, { steps: 5 })
    const seen: string[] = []
    for (let i = 0; i < 10; i++) {
      await page.mouse.move(at.x + (i % 2), at.y)
      seen.push(await left.evaluate((el) => new Promise<string>((done) => requestAnimationFrame(() => done(getComputedStyle(el).visibility)))))
    }
    expect(
      seen.every((v) => v === 'visible'),
      seen.join(' '),
    ).toBe(true)
    await page.mouse.move(60, 400)
    await expect(left).toHaveCSS('visibility', 'hidden')
    // Keyboard focus on the line, then on a card at one of its ends.
    await page.locator(`.react-flow__edge[data-id="${edge}"]`).focus()
    await expect(left).toHaveCSS('visibility', 'visible')
    await page.locator(`.react-flow__node-card[data-id="${from}"]`).focus()
    await expect(left).toHaveCSS('visibility', 'visible')
    await page.locator('.react-flow').focus()
    await expect(left).toHaveCSS('visibility', 'hidden')
  })

  test('the line that says what the view hides counts the labels left out', async ({ page }) => {
    await page.setViewportSize(SIZES[1]!)
    await open(page, LEFT_OUT)
    await settle(page)
    const step = await page.locator('.react-flow').getAttribute('data-label-step')
    const left = await page.locator(`[data-label][data-no-room~="${step}"]:not([data-hidden])`).count()
    expect(left).toBeGreaterThan(0)
    await expect(page.getByTestId('hidden-detail')).toHaveText(left === 1 ? '1 label hidden' : `${left} labels hidden`)
    // Full size has room for every label, and nothing is hidden.
    await page.keyboard.press('Shift+Digit0')
    await settleMap(page)
    await expect(page.locator('.react-flow')).toHaveAttribute('data-label-step', '10')
    await expect(page.getByTestId('hidden-detail')).toHaveCount(0)
  })
})

test.describe('a font that comes in late', () => {
  /** Where every card is, and where and how wide every label is, on the map itself. */
  const places = (page: Page) =>
    page.evaluate(() => ({
      cards: [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((n) => `${n.dataset.id} ${n.style.transform}`).sort(),
      labels: [...document.querySelectorAll<HTMLElement>('[data-label]')].map((l) => `${l.textContent} ${l.getAttribute('style')}`).sort(),
    }))
  const ready = (page: Page) => page.evaluate(() => document.fonts.check("400 12px 'Paper Mono'"))

  for (const board of [EXAMPLES[1]!, 'e2e/fixtures/worst-text.board.json'])
    test(`leaves the map as a font that was there from the start does: ${board.split('/').pop()}`, async ({ page, browser, baseURL }) => {
      await page.setViewportSize(SIZES[0]!)
      await open(page, board)
      await settle(page)
      const prompt = await places(page)
      expect(prompt.labels.length).toBeGreaterThan(0)

      // A new context, so the font is not in its cache.
      const context = await browser.newContext({ viewport: SIZES[0]!, baseURL: baseURL! })
      const late = await context.newPage()
      const asked: string[] = []
      // The first load only fills the store of the browser. The one that opens the board waits for its font.
      let release = () => {}
      const held = new Promise<void>((done) => {
        release = done
      })
      await late.route(/PaperMono[^/]*\.woff2$/, async (route) => {
        asked.push(route.request().url())
        if (asked.length > 1) await held
        await route.continue()
      })
      await openKept(late, await readFile(board, 'utf8'))
      await expect(late.locator('.react-flow__node-card').first()).toBeVisible()
      // The board can be read before the font is in, and its cards are where they will stay.
      expect(await ready(late)).toBe(false)
      expect((await places(late)).cards).toEqual(prompt.cards)
      release()
      await settleMap(late)
      await settle(late)
      expect(await ready(late)).toBe(true)
      await expect.poll(() => places(late)).toEqual(prompt)
      // One file, asked for by the app from its own origin.
      expect(new Set(asked).size).toBe(1)
      expect(new URL(asked[0]!).origin).toBe(new URL(late.url()).origin)
      await context.close()
    })
})
