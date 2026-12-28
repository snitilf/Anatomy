/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { open, settle, settleMap } from './helpers.ts'

/*
 * D240 and D241: a line label never covers the edge of a card or touches another label, at the size it is painted at
 * the current zoom, and a line never runs through a group name, which is drawn above the lines on a cutout.
 */

const EXAMPLES = [
  'src/examples/how-claude-code-works.board.json',
  'src/examples/how-anatomy-works.board.json',
  'src/examples/how-language-models-work.board.json',
  'e2e/fixtures/anatomy.board.json',
  'e2e/fixtures/claude-code-harness.board.json',
  'e2e/fixtures/how-an-llm-works.board.json',
]
/** The hub board: a line runs into the first card of a group under the name of the group. */
const HUB = 'e2e/fixtures/agent-loop-hub.board.json'
const CROWDED = ['e2e/fixtures/forty-parts.board.json', 'e2e/fixtures/sixty-parts.board.json']
/** A board that leaves a label out of its first view at 1024x768. Of the examples, only the one about language models does: one label there. */
const LEFT_OUT = 'e2e/fixtures/thirteen-parts.board.json'
// At 1440x900 the line into the first card of a group on the hub board passes 1px beside the end of the name, so the wide size is a little smaller.
const SIZES = [
  { width: 1400, height: 880 },
  { width: 1024, height: 768 },
]
/**
 * The one label of the harness board that its first view leaves out since cards are drawn as tall as their text: "outside tool calls"
 * would sit beside its line past the lowest card, and Fit frames the cards, so a label there would be cut off.
 */
const HARNESS_LEFT_OUT = '1 label hidden. Point at its line to read it.'
/** The room a label keeps on screen, less half a pixel for the cutout, which is measured to the half pixel. */
const CLEAR = 3.5

interface Seen {
  step: string | null
  far: boolean
  shown: number
  /** A shown label within `CLEAR` of a card or of another shown label. */
  touching: string[]
  /** A group name under 11px, cut above that size or without its whole name on hover, or wider than its area. */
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
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a
    const step = Number(map.getAttribute('data-label-step'))
    for (const n of names) {
      // A name is never under 11px on screen. It is cut only once it is down to that size, and then it says itself whole on hover.
      const size = Number.parseFloat(getComputedStyle(n).fontSize)
      if (size * zoom < 10.99) cut.push(`${n.textContent} is ${(size * zoom).toFixed(1)}px`)
      const isCut = n.scrollWidth > n.clientWidth + 1
      if (isCut && (size > (11 * step) / 10 + 0.1 || n.dataset.full !== n.textContent)) cut.push(`${n.textContent} is cut`)
      const words = (isCut ? n : n.querySelector('[data-cutout]')!).getBoundingClientRect()
      if (!areas.some((a) => words.left >= a.left && words.right <= a.right - 8 && words.top >= a.top)) cut.push(`${n.textContent} leaves its area`)
    }
    // Where a line runs under a name, the name is what the pointer would meet first, were it to take the pointer.
    const paths = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')].filter((p) => shown(p.closest('g')!))
    const crossings: { name: string; above: boolean }[] = []
    for (const n of names) {
      const own = n.getBoundingClientRect()
      const words = n.querySelector('[data-cutout]')!.getBoundingClientRect()
      // What shows of a cut name ends where the name does.
      const box = new DOMRect(words.x, words.y, Math.min(words.width, own.right - words.x), words.height)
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

/** Fails on a shown label that covers a card or touches another, a group name that breaks its rule, or a line drawn over a name. */
function expectClear(seen: Seen, where: string) {
  expect(seen.touching, where).toEqual([])
  expect(seen.cut, where).toEqual([])
  for (const c of seen.crossings) expect(c.above, `${c.name}, ${where}`).toBe(true)
}

test.describe('labels and group names at every zoom', () => {
  for (const file of [...EXAMPLES, HUB]) {
    // The hub board is there for the line under a group name, which the wide window shows.
    for (const size of file === HUB ? SIZES.slice(0, 1) : SIZES) {
      test(`no label covers a card or touches another, and no line runs over a group name (${file}, ${size.width} wide)`, async ({ page }) => {
        await page.setViewportSize(size)
        await open(page, file)
        await settle(page)
        // Every label of an example and of the hub board shows in its first view, but for one label of one example in the smaller window.
        if (file.includes('claude-code-harness')) await expect(page.getByTestId('hidden-detail')).toHaveText(HARNESS_LEFT_OUT)
        else if (!(file.includes('how-an-llm') && size.width < 1100)) await expect(page.getByText(/\d+ labels? hidden/)).toHaveCount(0)
        else {
          // The line is plain words on the ground of the map, with no box around it.
          const note = page.getByTestId('hidden-detail')
          await expect(note).toHaveCSS('border-top-width', '0px')
          await expect(note).toHaveCSS('box-shadow', 'none')
          await expect(note).toHaveCSS('padding', '4px')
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
    await expect(page.getByTestId('hidden-detail')).toHaveText(
      left === 1 ? '1 label hidden. Point at its line to read it.' : `${left} labels hidden. Point at a line to read one.`,
    )
    // Full size has room for every label, and nothing is hidden.
    await page.keyboard.press('Shift+Digit0')
    await settleMap(page)
    await expect(page.locator('.react-flow')).toHaveAttribute('data-label-step', '10')
    await expect(page.getByTestId('hidden-detail')).toHaveCount(0)
  })
})
