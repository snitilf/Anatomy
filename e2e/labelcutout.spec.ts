/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { open, settle } from './helpers.ts'

const BOARDS = [
  'e2e/fixtures/refund-approval.board.json',
  'src/examples/anatomy.board.json',
  'src/examples/claude-code-harness.board.json',
  'src/examples/how-an-llm-works.board.json',
]

/**
 * Every label that shows: the group areas painted under each line of its words, against the group areas on the map.
 * `straddles` is true when an edge of a group lies inside the label, so one cutout covers two different backgrounds.
 */
async function cutouts(page: Page) {
  return page.evaluate(() => {
    const areas = [...document.querySelectorAll('.react-flow__node-group-area')].map((n) => n.firstElementChild!.getBoundingClientRect())
    const near = (a: number, b: number) => Math.abs(a - b) < 1.5
    return (
      [...document.querySelectorAll<HTMLElement>('[data-label]')]
        // A label that is still fading in or out is not on show yet.
        .filter((l) => getComputedStyle(l).opacity === '1' && l.getBoundingClientRect().width > 0)
        .map((l) => {
          const lines = [...l.querySelectorAll('[data-cutout]')].map((c) => c.getBoundingClientRect())
          let matched = true
          let straddles = false
          let missing = 0
          for (const [i, line] of lines.entries()) {
            const tints = [...l.querySelectorAll('[data-cutout]')[i]!.querySelectorAll('[data-tint]')].map((t) => t.getBoundingClientRect())
            if (!tints.every((t) => areas.some((a) => near(t.left, a.left) && near(t.top, a.top) && near(t.width, a.width) && near(t.height, a.height))))
              matched = false
            const under = areas.filter((a) => a.left < line.right && a.right > line.left && a.top < line.bottom && a.bottom > line.top)
            missing += Math.max(0, under.length - tints.length)
            if (
              under.some(
                (a) =>
                  [a.left, a.right].some((x) => x > line.left + 1 && x < line.right - 1) ||
                  [a.top, a.bottom].some((y) => y > line.top + 1 && y < line.bottom - 1),
              )
            )
              straddles = true
          }
          return { text: l.textContent, lines: lines.length, matched, missing, straddles }
        })
    )
  })
}

test.describe.serial('the cutout under a label', () => {
  let straddling = 0

  for (const file of BOARDS) {
    test(`matches the group areas under it, at every zoom (${file})`, async ({ page }) => {
      await open(page, file)
      await settle(page)
      for (const step of ['start', 'in', 'in', 'out', 'out', 'out', 'out']) {
        if (step !== 'start') {
          const button = page.getByRole('button', { name: step === 'in' ? /zoom in/i : /zoom out/i })
          // At the end of the zoom range the button is off: there is no step to take.
          if (!(await button.isEnabled())) continue
          await button.click()
          await settle(page)
        }
        for (const c of await cutouts(page)) {
          const where = `${c.text} after ${step}`
          expect(c.lines, where).toBeGreaterThan(0)
          expect(c.matched, where).toBe(true)
          // Every area that reaches a line of the words is painted under it.
          expect(c.missing, where).toBe(0)
          if (c.straddles && step === 'start') straddling++
        }
      }
    })
  }

  test('a label across the edge of a group shows up on some board', () => {
    expect(straddling).toBeGreaterThan(0)
  })

  test('a label of two lines has a cutout for each line', async ({ page }) => {
    await open(page, BOARDS[2] as string)
    const counts = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-label]')].map((l) => l.querySelectorAll('[data-cutout]').length))
    expect(Math.max(...counts)).toBeGreaterThan(1)
  })

  test('leaves no strip of a line between the two rows of a label', async ({ page }) => {
    await open(page, BOARDS[1] as string)
    await settle(page)
    const gaps = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-label]')].flatMap((l) => {
        const rows = [...l.querySelectorAll('[data-cutout]')].map((c) => c.getBoundingClientRect())
        return rows.slice(1).map((row, i) => row.top - rows[i]!.bottom)
      }),
    )
    expect(gaps.length).toBeGreaterThan(1)
    // Two rows that only touch leave a faint trace of the line on the seam.
    expect(Math.max(...gaps)).toBeLessThan(0)
  })

  test('paints each piece in the ground of the group box it repeats, and each box takes the next of four hues for its edge', async ({ page }) => {
    await open(page, BOARDS[1] as string)
    await settle(page)
    const seen = await page.evaluate(() => {
      const areas = [...document.querySelectorAll<HTMLElement>('.react-flow__node-group-area > div')]
      const fills = areas.map((a) => ({
        hue: a.dataset.hue,
        fill: getComputedStyle(a).backgroundColor,
        edge: getComputedStyle(a).borderTopColor,
        box: a.getBoundingClientRect(),
      }))
      const pieces = [...document.querySelectorAll<HTMLElement>('[data-label] [data-tint]')].map((t) => {
        const r = t.getBoundingClientRect()
        const area = fills.find((f) => Math.abs(f.box.left - r.left) < 1.5 && Math.abs(f.box.top - r.top) < 1.5 && Math.abs(f.box.width - r.width) < 1.5)
        return { fill: getComputedStyle(t).backgroundColor, area }
      })
      return { fills, pieces }
    })
    expect(seen.fills.map((f) => f.hue)).toEqual(seen.fills.map((_, i) => String((i % 4) + 1)))
    // Four groups, one ground, four different edges.
    expect(new Set(seen.fills.map((f) => f.fill)).size).toBe(1)
    expect(new Set(seen.fills.map((f) => f.edge)).size).toBe(Math.min(4, seen.fills.length))
    for (const p of seen.pieces) {
      expect(p.area, 'a piece lies on an area').toBeDefined()
      expect(p.fill).toBe(p.area!.fill)
    }
  })
})
