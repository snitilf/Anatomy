/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { drawerRested, pickPart, reviewButton, showReview, showSidebar } from './helpers.ts'
import { fingerprintPart, fingerprintValue, seedFolder } from './states.ts'

/*
 * No line of the sidebar starts with a comma, a full stop or another mark that belongs to the word before it, and no raw
 * Markdown shows. Each board is seeded with a round (three notes, answered, adopted and declined, with the board's own
 * Markdown as the answers) and with a thin circle that touches many connections with long names.
 */

const AT = '2026-11-14T00:00:00.000Z'
const BOARDS = ['src/examples/claude-code-harness.board.json', 'src/examples/anatomy.board.json', 'e2e/fixtures/agent-loop-hub.board.json']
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
  explanation?: string | undefined
  group?: string
  inputs?: unknown
  outputs?: unknown
  source: object
}
interface Raw {
  id: string
  revision: number
  components: Part[]
  relationships: { id: string; from: string; to: string; label: string }[]
  responses?: unknown
}

const marks = (s: string | undefined) => (s?.match(/\*\*|`|^[-*] |^\d+\. /gm) ?? []).length
const RICH = 'It **denies** the `refund` when:\n\n- the total is over _the limit_\n- the *order* is old'

/** Up to `max` characters, cut between lines, so a cut never leaves a marker open. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text
  let out = ''
  for (const line of text.split('\n')) {
    const next = out === '' ? line : `${out}\n${line}`
    if (next.length > max) break
    out = next
  }
  return out === '' ? RICH : out
}

/**
 * The board with long connection names, and a layer with a round and a thin circle that cuts across the most connections.
 * `changed` is what the adopted answer says it changed.
 */
async function seeded(file: string, changed = (board: Raw) => board.relationships.slice(0, 5).map((r) => r.id)) {
  const board = JSON.parse(await readFile(file, 'utf8')) as Raw
  board.relationships.forEach((r, i) => (r.label = `${r.label} through the shared store of record ${i + 1}`.slice(0, 60)))
  const rich = [...board.components].sort((a, b) => marks(b.explanation) - marks(a.explanation)).slice(0, 3)
  for (const c of rich) c.explanation ??= RICH
  const ids = ['note-aaaaaa', 'note-bbbbbb', 'note-cccccc']
  const states = ['adopted', 'answered', 'declined'] as const
  board.responses = {
    respondsTo: 'feedback-aaaaaa',
    items: ids.map((id, i) => ({
      feedbackId: id,
      status: states[i],
      text: cut(rich[i]!.explanation!, 560),
      changed: i === 0 ? changed(board) : [],
    })),
  }
  const notes = ids.map((id, i) => ({
    id,
    kind: i === 1 ? 'question' : 'note',
    text: `Why does part ${i + 1} work this way?`,
    target: { type: 'component', id: rich[i]!.id },
    targetFingerprint: fingerprintPart(board as Parameters<typeof fingerprintPart>[0], rich[i]!.id),
    createdAt: AT,
    updatedAt: AT,
  }))
  const answers = ids.map((id, i) => ({
    id,
    response: {
      respondsTo: 'feedback-aaaaaa',
      status: states[i]!,
      text: cut(rich[i]!.explanation!, 560),
      changed: [] as string[],
    },
  }))
  // Two columns, and a thin circle between them off the middle, so every connection that joins the columns is touched, never enclosed.
  const side = new Map<string, 0 | 1>()
  for (const c of board.components) {
    const near = board.relationships.flatMap((r) => (r.from === c.id ? [r.to] : r.to === c.id ? [r.from] : []))
    const left = near.filter((n) => side.get(n) === 0).length
    const right = near.filter((n) => side.get(n) === 1).length
    side.set(c.id, left > right ? 1 : 0)
  }
  const row = [0, 0]
  const positions = Object.fromEntries(
    board.components.map((c) => {
      const s = side.get(c.id)!
      return [c.id, { x: s * 1400, y: (row[s] = row[s]! + 1) * 260 }]
    }),
  )
  const layer = {
    format: 'anatomy-layer',
    schemaVersion: 3,
    boardId: board.id,
    positions,
    sizes: {},
    notes,
    marks: [
      {
        id: 'mark-thin00001',
        kind: 'ellipse',
        x: 560,
        y: -400,
        width: 8,
        height: 40000,
        createdAt: AT,
      },
    ],
    archive: [],
    answers,
    sent: {
      feedbackId: 'feedback-aaaaaa',
      baseRevision: board.revision,
      at: AT,
      items: notes.map((n) => ({ id: n.id, fingerprint: fingerprintValue(n) })),
    },
  }
  return { text: JSON.stringify(board), layer, part: rich[1]!.id, adopted: rich[0]!.id }
}

/** Every line of text in the sidebar that starts with a mark of the word before it, found by measuring each character. */
function lineStarts(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector('[data-testid="inspector"]')
    if (!root) return { bad: ['no sidebar'], raw: false }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    const chars: {
      ch: string
      next: string
      top: number
      left: number
      height: number
    }[] = []
    let node: Node | null
    while ((node = walker.nextNode())) {
      const text = node.textContent ?? ''
      const el = node.parentElement
      if (text.trim() === '' || !el || el.closest('.sr-only') || !el.checkVisibility()) continue
      for (let i = 0; i < text.length; i++) {
        if (/\s/.test(text[i]!)) continue
        range.setStart(node, i)
        range.setEnd(node, i + 1)
        const rect = range.getClientRects()[0]
        if (rect && rect.width > 0)
          chars.push({
            ch: text[i]!,
            next: text[i + 1] ?? '',
            top: rect.top,
            left: rect.left,
            height: rect.height,
          })
      }
    }
    const bad: string[] = []
    chars.forEach((c, i) => {
      const before = chars[i - 1]
      // A line starts where the text moves down by about a line, or back to the left on the same row.
      const starts = !before || c.top - before.top > c.height * 0.5 || (Math.abs(c.top - before.top) <= c.height * 0.5 && c.left < before.left - 4)
      if (!starts || !/[,;:.!?)]/.test(c.ch)) return
      // A dot that opens a name, such as .anatomy, is a name and not a mark.
      if (c.ch === '.' && /[\p{L}\p{N}]/u.test(c.next)) return
      bad.push(
        `${c.ch}${c.next} after ${chars
          .slice(Math.max(0, i - 12), i)
          .map((x) => x.ch)
          .join('')}`,
      )
    })
    return { bad, raw: /\*\*|`/.test((root as HTMLElement).innerText) }
  })
}

async function expectClean(page: Page, what: string) {
  const { bad, raw } = await lineStarts(page)
  expect(bad, `${what}: lines that start with a mark`).toEqual([])
  expect(raw, `${what}: raw Markdown`).toBe(false)
}

for (const size of SIZES) {
  test(`no line of the sidebar starts with a mark or shows Markdown, at ${size.width}x${size.height}`, async ({ browser }) => {
    test.setTimeout(90_000)
    for (const file of BOARDS) {
      const context = await browser.newContext({ viewport: size })
      const page = await context.newPage()
      try {
        const { text, layer, part } = await seeded(file)
        await seedFolder(page, text, layer)
        await page.goto('/')
        await expect(page.locator('[data-detail]')).toBeAttached()
        if (await page.getByTestId('overview').isVisible()) await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
        if (size.width < 1100) await showSidebar(page)
        else await expect(page.getByTestId('inspector')).toBeVisible()
        await drawerRested(page)

        // The circle: what it touches, in a sentence of long names.
        const sidebar = page.getByTestId('inspector')
        await sidebar
          .getByRole('button', { name: /Circle/ })
          .first()
          .click()
        const touches = sidebar.locator('dl > div', {
          has: page.getByText('Touches', { exact: true }),
        })
        await expect(touches).toBeVisible()
        expect(await touches.getByRole('button').count(), `${file}: the circle touches at least four connections`).toBeGreaterThanOrEqual(4)
        const more = touches.getByRole('button', { name: /^Show \d+ more$/ })
        if (await more.count()) await more.click()
        await expectClean(page, `${file} circle`)

        // Review, with the three answers.
        await showReview(page)
        await expectClean(page, `${file} review`)
        await reviewButton(page).click()
        await expect(reviewButton(page)).toHaveAttribute('aria-pressed', 'false')

        // A part with an answered note.
        await pickPart(page, part)
        if (size.width < 1100) await showSidebar(page)
        await expectClean(page, `${file} part ${part}`)
      } finally {
        await context.close()
      }
    }
  })
}

/* What an answer changed stands beside "Adopted" when it fits there, and else takes a line of its own under it, whole. */
for (const [how, changed, beside] of [
  ['one short name stays on the line', (board: Raw) => [board.components[0]!.id], true],
  ['long names take their own line', undefined, false],
] as const)
  test(`after Adopted, ${how}`, async ({ page }) => {
    const { text, layer, adopted } = await seeded('src/examples/anatomy.board.json', changed)
    await seedFolder(page, text, layer)
    await page.goto('/')
    await expect(page.locator('[data-detail]')).toBeAttached()
    await pickPart(page, adopted)
    const meta = page.getByTestId('inspector').locator('p', { hasText: 'Changed:' })
    const at = await meta.evaluate((line) => {
      const [status, names] = [...line.children].map((el) => el.getBoundingClientRect())
      return { beside: names!.top < status!.bottom, indent: Math.round(names!.left - status!.left), lines: Math.round(names!.height / status!.height) }
    })
    expect(at.beside).toBe(beside)
    if (beside) expect(at.lines).toBe(1)
    else expect(at.indent, 'it starts at the left edge of Adopted').toBe(0)
  })
