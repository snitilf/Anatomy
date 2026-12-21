/// <reference lib="dom" />
/**
 * Every count and every width of Review. With 0, 1, 3 and 40 answers, and with one answer of 600 characters of Markdown (the
 * most a board file holds) to a note of 2,000 characters,
 * the number in the bar, the line at the head of Review and the footer button agree, and nothing runs past the panel, at
 * 1024, 1211 and 1440 wide and at 720 by 450 (a 1440 window at 200% zoom).
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { fontsReady } from './geometry.ts'
import { reviewButton, showReview, showSidebar, standInFileText, writeStandInFile } from './helpers.ts'
import { fingerprintPart, fingerprintValue, SHORTENER, seedFolder } from './states.ts'

const AT = '2026-11-14T00:00:00.000Z'
const SIZES = [
  { width: 1024, height: 768 },
  { width: 1211, height: 800 },
  { width: 1440, height: 900 },
  { width: 720, height: 450 },
] as const

interface Part {
  id: string
  label: string
  summary: string
  explanation: unknown
  source: object
}
interface Raw {
  id: string
  revision: number
  components: Part[]
  relationships: { id: string; from: string; to: string; label: string }[]
  [key: string]: unknown
}

/** The longest answer a board file holds (600 characters, `LIMITS.shortText`), in Markdown, with a long unbroken name. */
const LONG =
  '**Step 1.** The `handleRedirectForShortLinkInTheLinkStoreAndCountTheVisit` function reads the store and answers:\n\n- the code is found, and the visit is counted\n- it is not found, and the visitor sees the page for a missing link\n\nThe table is `short_links_by_code_and_owner_and_creation_date`, and it is never read without a code. '
    .repeat(2)
    .slice(0, 600)

/** The longest words a note holds (2,000 characters), with long names in them. */
const LONG_WORDS =
  'Why does the handleRedirectForShortLinkInTheLinkStoreAndCountTheVisit function read the store twice, and who owns short_links_by_code_and_owner_and_creation_date? '
    .repeat(14)
    .slice(0, 2000)

/** The board, with a layer of `count` answered notes on its first five parts, and `text` as the words of the answers. */
async function seeded(page: Page, count: number, answer: (i: number) => string, words = 'A question the agent answered at some length, with its reasons.') {
  const text = await readFile(SHORTENER, 'utf8')
  const board = JSON.parse(text) as Raw
  const parts = board.components.slice(0, 5)
  const notes = Array.from({ length: count }, (_, i) => {
    const part = parts[i % parts.length]!
    return {
      id: `note-count${String(i).padStart(3, '0')}`,
      kind: i % 2 === 0 ? 'question' : 'note',
      text: i === 0 ? words : `Note ${i + 1} on ${part.label}`,
      target: { type: 'component', id: part.id },
      targetFingerprint: fingerprintPart(board, part.id),
      createdAt: AT,
      updatedAt: AT,
    }
  })
  const layer = {
    format: 'anatomy-layer',
    schemaVersion: 3,
    boardId: board.id,
    positions: {},
    sizes: {},
    notes,
    marks: [],
    archive: [],
    answers: notes.map((n, i) => ({ id: n.id, response: { respondsTo: 'feedback-count01', status: 'answered', text: answer(i), changed: [] } })),
    sent: { feedbackId: 'feedback-count01', baseRevision: board.revision, at: AT, items: notes.map((n) => ({ id: n.id, fingerprint: fingerprintValue(n) })) },
  }
  await seedFolder(page, text, layer)
  return board
}

/** Revision 2: the last three parts changed, which no note is about. */
function revise(board: Raw) {
  const next = structuredClone(board)
  next.revision = 2
  for (const c of next.components.slice(-3)) c.summary = `${c.summary} Changed.`
  return next
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Whether anything in the panel reaches past its right edge, or the panel scrolls sideways. */
function overflow(page: Page) {
  return page.evaluate(() => {
    const aside = document.querySelector<HTMLElement>('aside[data-testid="inspector"]')!
    const edge = aside.getBoundingClientRect().right
    const wide = [...aside.querySelectorAll<HTMLElement>('*')]
      .filter((el) => !el.closest('.sr-only') && el.getClientRects().length > 0)
      .filter((el) => el.getBoundingClientRect().right > edge + 1)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className.slice(0, 30)} ${Math.round(el.getBoundingClientRect().right - edge)}px`)
    const scrollers = [aside, ...aside.querySelectorAll<HTMLElement>('*')].filter(
      (el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible' && getComputedStyle(el).overflowX !== 'hidden',
    )
    return { wide: wide.slice(0, 5), sideways: scrollers.map((el) => el.tagName) }
  })
}

const CASES = [
  { name: '0 answers', count: 0 },
  { name: '1 answer', count: 1 },
  { name: '3 answers', count: 3 },
  { name: '40 answers', count: 40 },
  { name: 'one answer of 600 characters of Markdown to a question of 2,000', count: 1, long: true },
] as const

for (const size of SIZES) {
  for (const c of CASES) {
    test(`${c.name} and 3 changes agree in the bar, the head and the footer, and fit at ${size.width}x${size.height}`, async ({ page }) => {
      await page.setViewportSize(size)
      const board = await seeded(
        page,
        c.count,
        (i) => ('long' in c && c.long ? LONG : `Answer ${i + 1}: **kept** as it is.`),
        'long' in c && c.long ? LONG_WORDS : undefined,
      )
      await page.goto('/')
      await expect(page.getByRole('banner')).toBeVisible()
      await showSidebar(page)
      // The revision arrives while the app is open, as the agent writes it.
      await expect.poll(() => standInFileText(page, 'layer.json')).toContain('"reviewed"')
      await writeStandInFile(page, 'board.json', JSON.stringify(revise(board)))
      const line = [c.count > 0 && plural(c.count, 'answer', 'answers'), '3 changes'].filter(Boolean).join(', ')
      await expect(reviewButton(page)).toHaveAccessibleName(`Review ${c.count + 3} (${line})`, { timeout: 15_000 })
      await showReview(page)
      const sidebar = page.getByTestId('inspector')
      await fontsReady(page)
      // The bar number, the head line and the footer read the same round.
      await expect(reviewButton(page).locator('span').first()).toHaveText(String(c.count + 3))
      await expect(sidebar.getByText(line, { exact: true })).toBeVisible()
      await expect(sidebar.getByRole('button', { name: 'Approve 3 changes' })).toBeVisible()
      // The head line is the one count of the answers: the group name has none.
      if (c.count > 0) await expect(sidebar.getByRole('region', { name: 'Answers' }).getByRole('button', { name: /^Answers/ })).not.toContainText(/\d/)
      else await expect(sidebar.getByRole('region', { name: 'Answers' })).toHaveCount(0)
      // One thread for each answer.
      if (c.count > 0) await expect(sidebar.getByRole('region', { name: 'Answers' }).locator('[data-review-item]')).toHaveCount(c.count)
      expect(await overflow(page), 'nothing runs past the right edge of the panel').toEqual({ wide: [], sideways: [] })
      if ('long' in c && c.long) {
        // What the user wrote is cut to two lines, with the number of lines that are hidden, and a press shows all of it.
        const more = sidebar.getByRole('button', { name: /^See \d+ more lines$/ })
        await expect(more).toBeVisible()
        const words = sidebar.locator('p[id]').first()
        expect((await words.boundingBox())!.height, 'cut to two lines of 20px').toBeLessThan(44)
        await more.click()
        await expect(sidebar.getByRole('button', { name: 'Show less' }).first()).toHaveAttribute('aria-expanded', 'true')
        await expect.poll(async () => (await words.boundingBox())!.height).toBeGreaterThan(100)
        expect(await overflow(page), 'opened, it still fits').toEqual({ wide: [], sideways: [] })
        await sidebar.getByRole('button', { name: 'Show less' }).first().click()
      }
      // The footer is pinned under the list and as wide as the panel's content.
      const footer = await sidebar.getByRole('button', { name: 'Approve 3 changes' }).boundingBox()
      const aside = (await sidebar.boundingBox())!
      expect(footer!.width, 'the footer button takes the width of the panel').toBeGreaterThan(aside.width - 80)
      expect(footer!.y + footer!.height, 'the footer is inside the window').toBeLessThanOrEqual(size.height)
      // Scrolled to the end of a long list, the footer is still there.
      await sidebar.locator('[data-scroll]').evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect(sidebar.getByRole('button', { name: 'Approve 3 changes' })).toBeInViewport()
    })
  }
}
