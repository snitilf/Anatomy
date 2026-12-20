/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { box, expectEdge, expectNear, fontsReady, textBox, textLeft, textRight } from './geometry.ts'
import { open, openStandInFolder, pickPart, quiet, settleMap, showSidebar, writeStandInFile } from './helpers.ts'
import { everyState, openStates, seedFolder } from './states.ts'

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const REFUND = 'e2e/fixtures/refund-approval.board.json'
const STATES = ['Not sent', 'Left out', 'Sent', 'Answered', 'Kept', 'Adopted', 'Declined', 'Possibly outdated', 'Needs relinking']

test.describe('the Source row', () => {
  for (const [label, words] of [
    ['request and policy', 'Agent explanation'],
    ['decision and version', 'Proposal, not decided'],
  ] as const) {
    test(`a connection whose source says "${words}" shows its Source row`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, REFUND)
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByRole('combobox').fill(label)
      await page.getByRole('option', { name: new RegExp(`^${label}`) }).click()
      const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
      await expect(sidebar.getByRole('heading', { name: label })).toBeVisible()
      const row = sidebar.locator('dl > div').filter({ has: page.getByText('Source', { exact: true }) })
      await expect(row).toHaveCount(1)
      await expect(row).toContainText(words)
    })
  }
})

test.describe('the line key button', () => {
  test('shows a key, not a question mark that reads as Help', async ({ page }) => {
    await open(page, SHORTENER)
    const button = page.getByRole('button', { name: 'Line key' })
    await expect(button.locator('svg.lucide-key-round')).toHaveCount(1)
    await expect(button.locator('svg.lucide-circle-help, svg.lucide-circle-question-mark')).toHaveCount(0)
  })
})

test.describe('the status key', () => {
  test('lists the eight states with their glyphs, words, and meanings, and a key press opens and closes it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStates(page)
    const trigger = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: 'Status key' })
    await trigger.focus()
    await page.keyboard.press('Enter')
    const key = page.getByRole('dialog', { name: 'Status key' })
    await expect(key).toBeVisible()
    const rows = key.getByRole('listitem')
    await expect(rows).toHaveCount(STATES.length)
    for (const [i, word] of STATES.entries()) {
      await expect(rows.nth(i)).toContainText(word)
      await expect(rows.nth(i).locator('svg[data-state]')).toHaveCount(1)
    }
    const shapes = await rows.evaluateAll((all) => all.map((r) => r.querySelector('svg')?.innerHTML.replace(/id="[^"]*"|url\(#[^)]*\)/g, '')))
    expect(new Set(shapes).size).toBe(STATES.length)
    await page.keyboard.press('Escape')
    await expect(key).toHaveCount(0)
    await expect(trigger).toBeFocused()
  })

  test('with reduced motion the key is fully shown at once and stays inside a small window', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 640, height: 480 })
    await openStates(page)
    // Below 1100px the sidebar is a drawer that starts shut.
    await showSidebar(page)
    await page.getByTestId('inspector').getByRole('button', { name: 'Status key' }).click()
    const key = page.getByRole('dialog', { name: 'Status key' })
    await expect(key).toBeVisible()
    expect(await key.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
    const box = (await key.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(640)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.y + box.height).toBeLessThanOrEqual(480)
  })
})

/*
 * The edges of the sidebar.
 * Edge A is the content edge of the panel, which the view's heading spans; row text sits one lead (20) in from it.
 */

const EXAMPLE = 'src/examples/claude-code-harness.board.json'
const WORST = 'e2e/fixtures/worst-text.board.json'
const WIDTHS = [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const

/** The part at the start of the board's longest connection label, so its Connections list holds that label. */
async function longestLabelPart(file: string): Promise<string> {
  const board = JSON.parse(await readFile(file, 'utf8')) as { relationships: { from: string; label: string }[] }
  return [...board.relationships].sort((a, b) => b.label.length - a.label.length)[0]!.from
}

/** The left and right of the panel's content box: the view's h2 spans it. */
async function contentEdges(sidebar: Locator) {
  const heading = await box(sidebar.getByRole('heading', { level: 2 }).first())
  return { left: heading.left, right: heading.right }
}

test.describe('the inspector Connections list', () => {
  for (const size of WIDTHS) {
    test(`a long label keeps its first letters and ends in an ellipsis, with the whole label in its tooltip (${size.name})`, async ({ page }) => {
      let clipped = 0
      for (const file of [EXAMPLE, REFUND, WORST]) {
        await page.setViewportSize(size)
        await open(page, file)
        await pickPart(page, await longestLabelPart(file))
        await fontsReady(page)
        const labels = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('region', { name: 'Connections' }).locator('li')
        const found = await labels.evaluateAll((items) =>
          items.flatMap((li) => {
            // The row holds the name of the other part and, after it, the label of the line.
            const label = li.querySelectorAll<HTMLElement>(':scope > button')[1]
            if (!label) return []
            const range = document.createRange()
            range.selectNodeContents(label)
            const rects = [...range.getClientRects()].filter((r) => r.width > 0)
            const first = rects[0]
            const clip = (label.querySelector('span') as HTMLElement | null) ?? label
            const style = getComputedStyle(clip)
            const clipBox = clip.getBoundingClientRect()
            return [
              {
                text: label.textContent ?? '',
                title: label.getAttribute('title'),
                textLeft: first?.left ?? 0,
                textRight: Math.max(...rects.map((r) => r.right)),
                clipLeft: clipBox.left + Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.borderLeftWidth),
                clipped: clip.scrollWidth > clip.clientWidth + 0.5,
                ellipsis: style.textOverflow,
              },
            ]
          }),
        )
        expect(found.length, `${file} at ${size.name}: labels`).toBeGreaterThan(0)
        const edges = await contentEdges(page.getByRole('complementary', { name: 'Sidebar' }))
        for (const label of found) {
          const where = `${file} at ${size.name}: "${label.text}"`
          expect(label.textLeft, `${where} starts inside its box`).toBeGreaterThanOrEqual(label.clipLeft - 0.5)
          if (!label.clipped) {
            // A label shown whole ends on the panel's right edge, and has no tooltip to repeat it.
            expectEdge(label.textRight, edges.right, `${where}: its right edge`)
            expect(label.title, `${where} has no tooltip`).toBeNull()
            continue
          }
          clipped++
          expect(label.ellipsis, `${where} ends in an ellipsis`).toBe('ellipsis')
          expect(label.title, `${where} has the whole label as its tooltip`).toBe(label.text)
        }
      }
      expect(clipped, 'at least one label is long enough to be cut').toBeGreaterThan(0)
    })
  }
})

test.describe('the sidebar edges', () => {
  test('the eyebrow puts 4px on each side of its dot', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    for (const [file, id] of [
      [EXAMPLE, 'permission-check'],
      [WORST, 'long-nospace'],
      [REFUND, 'refund-request'],
    ] as const) {
      await open(page, file)
      await pickPart(page, id)
      await fontsReady(page)
      const eyebrow = page.getByRole('complementary', { name: 'Sidebar' }).locator('p').filter({ hasText: /^Part/ }).first()
      const part = await textRight(eyebrow.locator('span').first())
      const dot = await textBox(eyebrow.locator('span[aria-hidden="true"]'))
      const group = await textLeft(eyebrow.getByRole('button').locator('span'))
      expectNear(dot.left - part, 4, `${file}: "Part" to the dot`)
      expectNear(group - dot.right, 4, `${file}: the dot to the group`)
    }
  })

  test('the note field sits on the content edges of the panel', async ({ page }) => {
    for (const size of WIDTHS) {
      for (const file of [EXAMPLE, WORST]) {
        await page.setViewportSize(size)
        await open(page, file)
        await showSidebar(page)
        const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
        const edges = await contentEdges(sidebar)
        const field = await box(sidebar.getByRole('textbox', { name: /^Add a (note|question)$/ }))
        expectNear(field.left, edges.left, `${file} at ${size.name}: the note field's left`)
        expectNear(field.right, edges.right, `${file} at ${size.name}: the note field's right`)
      }
    }
  })

  test('a new part opens at the top of the panel', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, EXAMPLE)
    await pickPart(page, 'permission-check')
    const scroller = page.getByRole('complementary', { name: 'Sidebar' }).locator('[data-scroll]')
    await scroller.evaluate((el) => el.scrollTo({ top: 400 }))
    expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await pickPart(page, 'tools')
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('a new revision of the board opens the part in view at the top of the panel', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const board = await openStandInFolder(page, EXAMPLE)
    await pickPart(page, 'permission-check')
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const scroller = sidebar.locator('[data-scroll]')
    await scroller.evaluate((el) => el.scrollTo({ top: 400 }))
    expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)

    // The agent writes the next revision, with the part's words changed.
    const next = structuredClone(board)
    next.revision = board.revision + 1
    next.components = next.components.map((c) => (c.id === 'permission-check' ? { ...c, summary: `${c.summary} It checks calls to MCP tools too.` } : c))
    await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
    await expect(page.getByRole('status', { name: 'Revision update' })).toBeVisible({ timeout: 15_000 })

    await expect(sidebar.getByRole('heading', { level: 2, name: 'Permission check' })).toBeVisible()
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0)
  })
})

/*
 * A new revision starts the panel at the top on both tabs, where the view says what changed, unless the user is writing
 * in it. A change to the user's own items is not a new revision, so it leaves the panel where it is.
 */
test.describe('the panel scroll across revisions', () => {
  const SHORT = { width: 1440, height: 560 }

  /** The every-state board, opened from the stand-in folder, so a test can write its next revision. */
  async function openStates(page: Page) {
    await page.setViewportSize(SHORT)
    const { board, text, layer } = await everyState()
    await seedFolder(page, text, layer)
    await page.goto('/')
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await settleMap(page)
    return board
  }

  /**
   * The agent writes the next revision, with the words of a part no note is on changed. It has arrived when the banner
   * says so, or, with the Review tab open (which takes the banner's place), when the tab lists what changed.
   */
  async function nextRevision(page: Page, board: Awaited<ReturnType<typeof openStates>>) {
    const next = structuredClone(board)
    next.revision = board.revision + 1
    next.components = next.components.map((c) => (c.id === 'redirect-handler' ? { ...c, summary: `${c.summary} It answers in one hop.` } : c))
    await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
    const changed = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('region', { name: `Changed in revision ${next.revision}` })
    await expect(page.getByRole('status', { name: 'Revision update' }).or(changed).first()).toBeVisible({ timeout: 15_000 })
  }

  async function scrollDown(scroller: Locator) {
    await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  }

  test('a new revision opens the Review tab at the top', async ({ page }) => {
    const board = await openStates(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await sidebar.getByRole('tab', { name: /^Review/ }).click()
    const scroller = sidebar.locator('[data-scroll]')
    await scrollDown(scroller)
    await nextRevision(page, board)
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0)
  })

  test('a new revision leaves the panel where it is while the user writes in a note field', async ({ page }) => {
    const board = await openStates(page)
    await pickPart(page, 'edge-dns')
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const scroller = sidebar.locator('[data-scroll]')
    await scrollDown(scroller)
    const note = sidebar.getByRole('listitem').filter({ hasText: 'Note the agent declined' })
    await note.hover()
    await note.getByRole('button', { name: 'Edit note' }).click()
    const field = sidebar.getByRole('textbox', { name: 'Edit note' })
    await expect(field).toBeFocused()
    await field.pressSequentially(' More words.')
    const before = await scroller.evaluate((el) => el.scrollTop)
    expect(before).toBeGreaterThan(0)

    await nextRevision(page, board)
    await quiet(scroller)
    expect(await scroller.evaluate((el) => el.scrollTop), 'the panel stays where the user is writing').toBe(before)
    await expect(field).toBeFocused()
  })

  test('Still true and a saved edit leave the panel where it is', async ({ page }) => {
    await openStates(page)
    await pickPart(page, 'code-generator')
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const scroller = sidebar.locator('[data-scroll]')
    const stillTrue = sidebar.getByRole('button', { name: 'Still true' })
    await stillTrue.scrollIntoViewIfNeeded()
    const before = await scroller.evaluate((el) => el.scrollTop)
    expect(before, 'the note is below the fold').toBeGreaterThan(0)

    await stillTrue.click()
    await expect(sidebar.getByRole('button', { name: 'Still true' })).toHaveCount(0)
    await quiet(scroller)
    // The panel stays where it was, or as near as its shorter content lets it.
    const stay = (from: number) => scroller.evaluate((el, top) => [el.scrollTop, Math.min(top, el.scrollHeight - el.clientHeight)], from)
    const [afterStill, nearStill] = await stay(before)
    expect(afterStill, 'after Still true').toBe(nearStill)
    expect(afterStill, 'after Still true').toBeGreaterThan(0)

    const note = sidebar.getByRole('listitem').filter({ hasText: 'Note on a part that changed' })
    await note.hover()
    await note.getByRole('button', { name: 'Edit note' }).click()
    await sidebar.getByRole('textbox', { name: 'Edit note' }).fill('Note on a part that changed, said again')
    const editing = await scroller.evaluate((el) => el.scrollTop)
    await sidebar.getByRole('button', { name: 'Save' }).click()
    await expect(sidebar.getByText('Note on a part that changed, said again', { exact: true })).toBeVisible()
    await quiet(scroller)
    const [afterSave, nearSave] = await stay(editing)
    expect(afterSave, 'after Save').toBe(nearSave)
    expect(afterSave, 'after Save').toBeGreaterThan(0)
  })
})

test.describe('the drawer as it slides in', () => {
  // 1211 pixels wide at 125% browser zoom.
  test.use({ viewport: { width: 969, height: 640 } })

  test('a click on its button scrolls nothing sideways, so no text is cut off', async ({ page }) => {
    await open(page, 'e2e/fixtures/refund-approval.board.json')
    await page.evaluate(() => {
      document.addEventListener(
        'scroll',
        (e) => {
          const el = e.target
          if (el instanceof HTMLElement && el.scrollLeft !== 0) document.body.dataset.sideways = String(el.scrollLeft)
        },
        true,
      )
    })
    await page.getByRole('button', { name: 'Show sidebar' }).click()
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await expect(sidebar.getByRole('heading', { level: 2 })).toBeFocused()
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.x + (await sidebar.boundingBox())!.width)).toBe(969)
    await expect(page.locator('body')).not.toHaveAttribute('data-sideways')
  })
})
