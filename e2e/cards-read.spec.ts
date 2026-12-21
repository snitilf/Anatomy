/// <reference lib="dom" />
import { readdirSync } from 'node:fs'
import { expect, test } from './test.ts'
import { open, settleMap } from './helpers.ts'
import type { Page } from '@playwright/test'

/** A board that is not valid opens on its problems and not on a map. */
const NOT_A_MAP = ['many-errors.board.json']

/**
 * Cards whose room under the text is not held. The tables hold ASCII only, and a script outside them takes an average
 * width that is wider than Arabic draws, so such a card keeps a line or two that it does not use.
 */
const WIDE_COUNT = ['ar-2']

const boards = [
  ...readdirSync('src/examples')
    .filter((f) => f.endsWith('.board.json'))
    .map((f) => `src/examples/${f}`),
  ...readdirSync('e2e/fixtures')
    .filter((f) => f.endsWith('.board.json') && !NOT_A_MAP.includes(f))
    .map((f) => `e2e/fixtures/${f}`),
]

const sizes = [
  { width: 1440, height: 900 },
  { width: 1211, height: 800 },
]

/**
 * One grid step and the padding of a card, and one line of the sentence: the most room that may be left under its text.
 * The line is what the 3 per cent that the tables keep over the font can add when a sentence ends close to its last edge.
 */
const ROOM = 8 + 12 + 16

/** What is wrong with the cards drawn now at full zoom, as lines of text. */
function fullProblems(page: Page) {
  return page.evaluate(
    ([room, wide]) => {
      const out: string[] = []
      const cut = (el: HTMLElement) => el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1
      for (const node of document.querySelectorAll<HTMLElement>('.react-flow__node-card')) {
        const card = node.querySelector<HTMLElement>('[data-card]')
        if (!card) continue
        const id = node.dataset.id ?? ''
        const label = card.querySelector<HTMLElement>('[class*="label"]')!
        const summary = card.querySelector<HTMLElement>('p')
        if (cut(label)) out.push(`${id}: name cut`)
        if (summary && cut(summary)) out.push(`${id}: sentence cut`)
        if (card.querySelector('[role="img"], svg, [class*="foot"], [data-count-corner]')) out.push(`${id}: a mark on the card`)
        // The text range is the painted words, so the room is counted from the last line and not from a box.
        const words = document.createRange()
        words.selectNodeContents(summary ?? label)
        const bottom = Math.max(...[...words.getClientRects()].map((r) => r.bottom))
        const under = card.getBoundingClientRect().bottom - bottom
        // A card with no sentence centres its name, so its slack is split above and below.
        if (summary && !wide.includes(id) && under > room + 1) out.push(`${id}: ${Math.round(under)} px under the text`)
      }
      return out
    },
    [ROOM, WIDE_COUNT] as const,
  )
}

/** The cards drawn now whose name is cut. */
const cutNames = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')]
      .filter((n) => {
        const label = n.querySelector<HTMLElement>('[data-card] > [class*="label"]')
        return !label || label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1
      })
      .map((n) => n.dataset.id),
  )

for (const size of sizes) {
  test.describe(`cards at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size })

    for (const file of boards) {
      test(`${file}: whole text with no mark, and the name whole at the title level`, async ({ page }) => {
        await open(page, file)
        // The card heights are counted in Inter, so the page draws in Inter on every machine and not in the system font of a Mac.
        await page.addStyleTag({ content: ':root { --font-sans: "Inter Variable", sans-serif; }' })
        await page.evaluate(() => document.fonts.ready)
        const map = page.locator('[data-detail]')
        await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
        await page.keyboard.press('Shift+Digit0')
        await expect(map).toHaveAttribute('data-detail', 'full')
        await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
        expect(await fullProblems(page)).toEqual([])

        // Step down toward the title level. A board that fits the window at a high zoom cannot be zoomed out as far, and stays at full.
        let level = await map.getAttribute('data-detail')
        for (let i = 0; i < 6 && level === 'full'; i++) {
          await page.keyboard.press('ControlOrMeta+Minus')
          await settleMap(page)
          level = await map.getAttribute('data-detail')
        }
        expect(level).not.toBe('far')
        if (level === 'title') expect(await cutNames(page)).toEqual([])
        else test.info().annotations.push({ type: 'note', description: 'the board cannot be zoomed to the title level in this window' })
      })
    }
  })
}
