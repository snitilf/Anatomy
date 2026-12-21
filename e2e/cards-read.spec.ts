/// <reference lib="dom" />
import { expect, test } from './test.ts'
import { DESKTOP_SIZES as sizes, MAP_BOARDS as boards, open, settleMap, zoomOrZero } from './helpers.ts'
import type { Page } from '@playwright/test'
import { CARD_TEXT, nameLineCount, nameWordWidth } from '../src/layout/cards'
import { TITLE_LINE_HEIGHT, TITLE_PAD } from '../src/canvas/titleScale'

/**
 * One grid step and the padding of a card, and one line of the sentence: the most room that may be left under its text.
 * The line is what the 3 per cent that the tables keep over the font can add when a sentence ends close to its last edge.
 */
const ROOM = 8 + 12 + 16

/** What is wrong with the cards drawn now at full zoom, as lines of text. */
function fullProblems(page: Page) {
  return page.evaluate((room) => {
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
      const rects = [...words.getClientRects()]
      const under = card.getBoundingClientRect().bottom - Math.max(...rects.map((r) => r.bottom))
      if (summary) {
        if (under > room + 1) out.push(`${id}: ${Math.round(under)} px under the text`)
      } else {
        // A card with no sentence is drawn at the room the layout gives it, with its name centred: the air above and below is equal.
        const box = card.getBoundingClientRect()
        const above = Math.min(...rects.map((r) => r.top)) - box.top
        const below = box.bottom - Math.max(...rects.map((r) => r.bottom))
        if (Math.abs(above - below) > 2) out.push(`${id}: the name has ${Math.round(above)} px above and ${Math.round(below)} px below`)
      }
    }
    return out
  }, ROOM)
}

/**
 * The cards drawn now whose name is smaller than 9 px on screen at this zoom, among those whose whole name fits the card at that
 * size: its longest word across the inner width, and its lines in the height. Any other name cannot grow without being cut, and
 * keeps the size it fits at. Names grow in tenth steps, so 9 px is reached by the step at or above it.
 */
async function smallNames(page: Page, zoom: number) {
  const FLOOR = 9
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].flatMap((n) => {
      const card = n.querySelector<HTMLElement>('[data-card]')
      const label = card?.querySelector<HTMLElement>(':scope > [class*="label"]')
      if (!card || !label) return []
      return [
        {
          id: n.dataset.id ?? '',
          text: label.textContent ?? '',
          width: card.offsetWidth,
          height: card.offsetHeight,
          px: Number.parseFloat(getComputedStyle(label).fontSize),
        },
      ]
    }),
  )
  const scale = Math.ceil((FLOOR / (CARD_TEXT.nameSize * zoom)) * 10 - 1e-6) / 10
  return cards
    .filter((c) => {
      const widest = Math.max(...c.text.split(/\s+/).map((word) => nameWordWidth(word)))
      const lines = nameLineCount(c.text, c.width, scale)
      const fits = widest * scale <= c.width - CARD_TEXT.padX * 2 && lines * CARD_TEXT.nameSize * TITLE_LINE_HEIGHT * scale <= c.height - TITLE_PAD * 2
      return fits && c.px < CARD_TEXT.nameSize * scale - 0.05
    })
    .map((c) => c.id)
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
      test(`${file}: whole text with no mark, and every name whole, and 9 px where its longest word fits, at the title level`, async ({ page }) => {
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

        // Zoom out in small steps. At every zoom of the title level each name is whole, and one whose longest word fits the card at 9 px reads at 9 px or more.
        const box = (await page.locator('.react-flow__pane').boundingBox())!
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        const seen = new Set<number>()
        let lowest = 1
        let still = 0
        for (let i = 0; i < 400; i++) {
          await page.keyboard.down('Control')
          await page.mouse.wheel(0, 5)
          await page.keyboard.up('Control')
          await settleMap(page)
          const level = await map.getAttribute('data-detail')
          const zoom = await zoomOrZero(page)
          if (level === 'far') break
          if (zoom === lowest) {
            if (++still > 3) break
            continue
          }
          still = 0
          lowest = zoom
          if (level !== 'title') continue
          seen.add(Math.round(zoom * 40))
          expect(await cutNames(page), `at ${zoom.toFixed(2)}`).toEqual([])
          expect(await smallNames(page, zoom), `at ${zoom.toFixed(2)}`).toEqual([])
        }
        // A board that fits the window at a high zoom cannot be zoomed out as far.
        if (lowest <= 0.6) expect(seen.size).toBeGreaterThanOrEqual(3)
        else test.info().annotations.push({ type: 'note', description: 'the board cannot be zoomed through the title level in this window' })
      })
    }
  })
}
