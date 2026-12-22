/// <reference lib="dom" />
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, pickConnection, pickPart, reviewButton, showReview, showSidebar } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'

const WORST = 'e2e/fixtures/worst-text.board.json'
const REFUND = 'e2e/fixtures/refund-approval.board.json'

const EXAMPLES = ['How the Claude Code harness works', 'Anatomy itself', 'How a large language model like Opus 5.5 works'] as const

async function openExample(page: Page, title: string) {
  await page.goto('/')
  await page.getByRole('button', { name: title, exact: true }).click()
  await expect(page.locator('[data-detail]')).toBeAttached()
  const overview = page.getByTestId('overview')
  if (await overview.isVisible()) await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
  // Between 760 and 1100 px the sidebar is a drawer that starts closed.
  const width = page.viewportSize()?.width ?? 0
  if (width > 760 && width < 1100) await showSidebar(page)
  else await expect(page.getByTestId('inspector')).toBeVisible()
}

async function openStates(page: Page) {
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(page.locator('[data-detail]')).toBeAttached()
  const overview = page.getByTestId('overview')
  if (await overview.isVisible()) await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
}

/**
 * Distinct left edges (relative to the sidebar panel) of every visual line in the scroll area.
 * For a line that starts with a bordered button, its visual left edge is the button's own box;
 * for all other text (headings, paragraphs, rows, status lines, notes), it is the text's left edge.
 * Values within 2 px are grouped into one edge.
 */
async function textLeftEdges(sidebar: Locator): Promise<number[]> {
  return sidebar.evaluate((panel) => {
    const scroller = panel.querySelector('[data-scroll]')
    if (!scroller) return []
    const panelLeft = panel.getBoundingClientRect().left
    const lines: { top: number; bottom: number; left: number }[] = []
    const walker = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT)
    let node: Node | null
    while ((node = walker.nextNode())) {
      const text = node.textContent ?? ''
      if (text.trim() === '') continue
      const el = node.parentElement
      if (!el) continue
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue
      if (el.closest('.sr-only')) continue
      // A boxed button (with a visible border or fill) aligns by its box, not its inner padding.
      const btn = el.closest('button')
      let boxLeft: number | undefined
      if (btn) {
        const bs = getComputedStyle(btn)
        const hasBox =
          (bs.borderLeftWidth !== '0px' && bs.borderLeftColor !== 'rgba(0, 0, 0, 0)') ||
          (bs.backgroundColor !== 'rgba(0, 0, 0, 0)' && !btn.matches('[class*="row"]'))
        if (hasBox) boxLeft = btn.getBoundingClientRect().left
      }
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue
        // A line that starts with a glyph starts at the glyph: the glyph is the first thing the eye lands on.
        const glyph = [...(el.closest('p, li, button, div')?.querySelectorAll('svg') ?? [])]
          .map((svg) => svg.getBoundingClientRect())
          .find((r) => r.width > 0 && r.right <= rect.left + 1 && rect.left - r.right <= 8 && r.top < rect.bottom && r.bottom > rect.top)
        const start = glyph ? Math.min(glyph.left, rect.left) : rect.left
        const left = Math.round((boxLeft !== undefined ? Math.min(boxLeft, start) : start) - panelLeft)
        const existing = lines.find((line) => rect.top < line.bottom && rect.bottom > line.top)
        if (existing) {
          existing.left = Math.min(existing.left, left)
          existing.top = Math.min(existing.top, rect.top)
          existing.bottom = Math.max(existing.bottom, rect.bottom)
        } else {
          lines.push({ top: rect.top, bottom: rect.bottom, left })
        }
      }
    }
    const clusters: number[] = []
    for (const { left } of lines.sort((a, b) => a.left - b.left)) {
      if (!clusters.some((c) => Math.abs(c - left) <= 2)) clusters.push(left)
    }
    return clusters
  })
}

/** At most `most` distinct text left edges in the panel, and the edges in the message. */
async function expectEdges(sidebar: Locator, most: number, where = 'the panel') {
  const edges = await textLeftEdges(sidebar)
  expect(edges.length, `${where}: the left edges are ${edges.join(', ')}`).toBeLessThanOrEqual(most)
}

test.describe('the Review button and the way back', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  for (const title of EXAMPLES) {
    test(`"${title}" has no disabled control and no Review button in the bar`, async ({ page }) => {
      await openExample(page, title)
      const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
      await expect(reviewButton(page)).toHaveCount(0)
      const disabled = await sidebar
        .locator('button:visible')
        .evaluateAll((els) =>
          els
            .filter((el) => (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true')
            .map((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()),
        )
      expect(disabled).toEqual([])
    })
  }

  test('every-state fixture shows the Review 5 button in the bar, and it shows Review in the panel and takes it away again', async ({ page }) => {
    await openStates(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await expect(sidebar.getByRole('tablist')).toHaveCount(0)
    await expect(reviewButton(page)).toBeEnabled()
    await expect(reviewButton(page)).toHaveAccessibleName('Review 5 (3 answers, 2 notes to check)')
    await expect(reviewButton(page)).toHaveAttribute('aria-pressed', 'false')
    await showReview(page)
    await expect(sidebar.getByRole('region', { name: 'Answers' })).toBeVisible()
    await reviewButton(page).click()
    await expect(reviewButton(page)).toHaveAttribute('aria-pressed', 'false')
    await expect(sidebar.getByRole('region', { name: 'Answers' })).toHaveCount(0)
  })

  test('with a part selected at 1440 px, the X, named Back to board, clears the selection', async ({ page }) => {
    await openExample(page, EXAMPLES[0])
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await pickPart(page, 'permission-check')
    await expect(sidebar.getByRole('heading', { level: 2, name: 'Permission check' })).toBeVisible()
    const back = sidebar.getByRole('button', { name: 'Back to board', exact: true })
    await expect(back).toBeVisible()
    await back.click()
    await expect(sidebar.getByRole('region', { name: 'Walkthroughs' })).toBeVisible()
    await expect(back).toHaveCount(0)
  })

  test('the sidebar board view has a Walkthroughs section with the walkthroughs of the Claude Code example', async ({ page }) => {
    await openExample(page, EXAMPLES[0])
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const startHere = sidebar.getByRole('region', { name: 'Walkthroughs' })
    await expect(startHere).toBeVisible()
    await expect(startHere.locator('[data-row^="walk:"]')).toHaveCount(4)
  })
})

test.describe('part reading order and above-the-fold visibility', () => {
  test('part sections appear in order: Explanation, Connections, Notes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openExample(page, EXAMPLES[0])
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await pickPart(page, 'permission-check')
    // Add a note so Notes is present alongside the other sections.
    await sidebar.getByRole('textbox', { name: 'Add a note' }).fill('Check this gate')
    await sidebar.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(sidebar.getByRole('region', { name: 'Notes' })).toBeVisible()

    const names = await sidebar.locator('[data-scroll] section[aria-label]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
    expect(names).toEqual(['Explanation', 'Connections', 'Notes'])
  })

  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
  ] as const) {
    test(`Permission check shows the first 3 lines of explanation without scrolling at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await openExample(page, EXAMPLES[0])
      const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
      await pickPart(page, 'permission-check')
      await expect(sidebar.getByRole('heading', { level: 2, name: 'Permission check' })).toBeVisible()

      const scroller = sidebar.locator('[data-scroll]')
      const scrollBox = (await scroller.boundingBox())!
      const composerBox = (await sidebar.locator('form').boundingBox())!
      const visibleBottom = Math.min(scrollBox.y + scrollBox.height, composerBox.y)

      // At least 3 lines of explanation fit inside the visible scroll area without scrolling.
      const firstPara = sidebar.getByRole('region', { name: 'Explanation' }).locator('p').first()
      const lineRects = await firstPara.evaluate((p) => {
        const range = document.createRange()
        range.selectNodeContents(p)
        const ys: number[] = []
        for (const r of range.getClientRects()) {
          if (r.width < 1 || r.height < 1) continue
          if (!ys.some((y) => Math.abs(y - r.bottom) <= 3)) ys.push(r.bottom)
        }
        return ys.sort((a, b) => a - b)
      })
      expect(lineRects.length).toBeGreaterThanOrEqual(3)
      expect(lineRects[2]!).toBeLessThanOrEqual(visibleBottom)
    })
  }
})

test.describe('new note visibility and reduced motion', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('after Add by pointer and by Mod+Enter, the new note is fully inside the visible scroll area even with a long explanation', async ({ page }) => {
    await openExample(page, EXAMPLES[0])
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await pickPart(page, 'permission-check')
    const scroller = sidebar.locator('[data-scroll]')

    // 1. Add by pointer click.
    const pointerText = 'Pointer note on permission check'
    await sidebar.getByRole('textbox', { name: 'Add a note' }).fill(pointerText)
    await sidebar.getByRole('button', { name: 'Add', exact: true }).click()
    const pointerNote = sidebar.getByRole('region', { name: 'Notes' }).getByRole('listitem').filter({ hasText: pointerText })
    await expect(pointerNote).toBeVisible()
    await expect
      .poll(async () => {
        const sb = (await scroller.boundingBox())!
        const cb = (await sidebar.locator('form').boundingBox())!
        const nb = (await pointerNote.boundingBox())!
        return nb.y >= sb.y && nb.y + nb.height <= Math.min(sb.y + sb.height, cb.y)
      })
      .toBe(true)

    // Scroll back to top so the next Add must scroll again. The smooth scroll to the note may still be running once the note
    // is in view, and it would carry on past an instant scroll to the top, so wait for it to stand still first.
    await expect
      .poll(() =>
        scroller.evaluate(
          (el) =>
            new Promise<boolean>((resolve) => {
              const at = el.scrollTop
              requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve(el.scrollTop === at))))
            }),
        ),
      )
      .toBe(true)
    await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }))
    await expect.poll(async () => scroller.evaluate((el) => el.scrollTop)).toBe(0)

    // 2. Add by Mod+Enter (composer stays expanded over the foot of the list).
    const keyText = 'Keyboard note on permission check'
    const field = sidebar.getByRole('textbox', { name: 'Add a note' })
    await field.click()
    await field.fill(keyText)
    await page.keyboard.press('ControlOrMeta+Enter')
    const keyNote = sidebar.getByRole('region', { name: 'Notes' }).getByRole('listitem').filter({ hasText: keyText })
    await expect(keyNote).toBeVisible()
    await expect
      .poll(async () => {
        const sb = (await scroller.boundingBox())!
        const cb = (await sidebar.locator('form').boundingBox())!
        const nb = (await keyNote.boundingBox())!
        return nb.y >= sb.y && nb.y + nb.height <= Math.min(sb.y + sb.height, cb.y)
      })
      .toBe(true)
  })

  test('with reduced motion the new note does not flash and the panel does not scroll smoothly', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openExample(page, EXAMPLES[0])
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await pickPart(page, 'permission-check')

    // Intercept scrollTo calls on the scroller to record the behavior used.
    await sidebar.locator('[data-scroll]').evaluate((el) => {
      const orig = el.scrollTo.bind(el)
      ;(window as unknown as { __scrollBehaviors: string[] }).__scrollBehaviors = []
      el.scrollTo = (...args: unknown[]) => {
        const first = args[0] as ScrollToOptions | number | undefined
        if (first && typeof first === 'object' && first.behavior) {
          ;(window as unknown as { __scrollBehaviors: string[] }).__scrollBehaviors.push(first.behavior)
        }
        return (orig as (...a: unknown[]) => void)(...args)
      }
    })

    const noteText = 'Reduced motion note'
    await sidebar.getByRole('textbox', { name: 'Add a note' }).fill(noteText)
    await sidebar.getByRole('button', { name: 'Add', exact: true }).click()
    const note = sidebar.getByRole('region', { name: 'Notes' }).getByRole('listitem').filter({ hasText: noteText })
    await expect(note).toBeVisible()

    // No flash attribute and no running animation.
    await expect(note).not.toHaveAttribute('data-flash', /.*/)
    const animations = await note.evaluate((el) => el.getAnimations({ subtree: true }).length)
    expect(animations).toBe(0)

    // Scroll behavior never used 'smooth'.
    const behaviors = await page.evaluate(() => (window as unknown as { __scrollBehaviors: string[] }).__scrollBehaviors)
    expect(behaviors).not.toContain('smooth')
  })
})

test.describe('two left edges across sidebar views', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('the first view, a connection and Review each use at most two distinct text left edges, and a part with a note three', async ({ page }) => {
    await openExample(page, EXAMPLES[0])
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })

    // First view: every heading, row and line starts on the one edge of the panel.
    await expectEdges(sidebar, 2, 'the first view')

    // Part view (with explanation, connections, open items, notes)
    await pickPart(page, 'permission-check')
    await sidebar.getByRole('textbox', { name: 'Add a note' }).fill('Alignment check')
    await sidebar.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(sidebar.getByRole('region', { name: 'Notes' })).toBeVisible()
    // The words of a thread start one column in, past the word of who spoke, so a part with a note has that edge besides the two of its rows.
    await expectEdges(sidebar, 3, 'the part view')

    // Connection view
    await open(page, REFUND)
    await pickConnection(page, 'proposes a payout')
    await expect(sidebar.getByRole('heading', { level: 2, name: 'proposes a payout' })).toBeVisible()
    await expectEdges(sidebar, 2, 'the connection view')
    // All four property values (From, Kind, To, Source) share one left edge.
    const ddLefts = await sidebar.locator('dl dd').evaluateAll((els) =>
      els.map((dd) => {
        const range = document.createRange()
        const walker = document.createTreeWalker(dd, NodeFilter.SHOW_TEXT)
        let n: Node | null
        while ((n = walker.nextNode())) {
          if (n.textContent?.trim()) {
            range.selectNodeContents(n)
            const r = range.getClientRects()[0]
            if (r) return Math.round(r.left)
          }
        }
        return -1
      }),
    )
    const uniqueDd = ddLefts
      .filter((x) => x >= 0)
      .reduce<number[]>((acc, x) => {
        if (!acc.some((c) => Math.abs(c - x) <= 2)) acc.push(x)
        return acc
      }, [])
    expect(uniqueDd.length).toBe(1)
  })

  test('Review on every-state uses at most two distinct text left edges', async ({ page }) => {
    await openStates(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await showReview(page)
    await expect(sidebar.getByRole('region', { name: 'Answers' })).toBeVisible()
    await expectEdges(sidebar, 2)
  })
})

test.describe('worst-text', () => {
  test('worst-text has no horizontal overflow in the sidebar', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, WORST)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    const scroller = sidebar.locator('[data-scroll]')
    const overflow = () => scroller.evaluate((el) => el.scrollWidth - el.clientWidth)

    // Board view
    expect(await overflow()).toBeLessThanOrEqual(1)

    // Part view
    const firstId = await page.evaluate(() => document.querySelector('.react-flow__node-card')?.getAttribute('data-id') ?? '')
    expect(firstId).not.toBe('')
    await pickPart(page, firstId)
    expect(await overflow()).toBeLessThanOrEqual(1)
  })
})

test.describe('the other sidebar views read as Props rows', () => {
  const AT = '2026-11-14T00:00:00.000Z'

  async function openSeeded(page: Page) {
    const { text, layer } = await everyState()
    const own = layer as unknown as Record<string, unknown>
    own.notes = []
    own.answers = []
    own.marks = [{ id: 'mark-oval01', kind: 'ellipse', x: -4000, y: -4000, width: 12000, height: 12000, createdAt: AT }]
    await seedFolder(page, text, own)
    await page.goto('/')
    await expect(page.locator('[data-detail]')).toBeAttached()
    if (await page.getByTestId('overview').isVisible()) await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
  }

  const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
  const row = (page: Page, label: string) => sidebar(page).locator('dl > div', { has: page.getByText(label, { exact: true }) })

  test.use({ viewport: { width: 1440, height: 900 } })

  test('a mark states what it surrounds in a row, and a long list is cut with a button for the rest', async ({ page }) => {
    await openSeeded(page)
    await sidebar(page)
      .getByRole('button', { name: /Circle/ })
      .first()
      .click()
    const around = row(page, 'Around')
    await expect(around).toBeVisible()
    const more = around.getByRole('button', { name: /^Show \d+ more$/ })
    await expect(more).toBeVisible()
    const cut = await around.getByRole('button').count()
    await more.click()
    await expect(around.getByRole('button', { name: 'Show less' })).toBeVisible()
    expect(await around.getByRole('button').count()).toBeGreaterThan(cut)
    await around.getByRole('button', { name: 'Show less' }).click()
    await expect(more).toBeVisible()
  })

  test('a connection keeps a way to the part at each end', async ({ page }) => {
    await openSeeded(page)
    await pickConnection(page, 'GET short code')
    await expect(row(page, 'From')).toBeVisible()
    await row(page, 'To')
      .getByRole('button', { name: /^Go to / })
      .click()
    await expect(sidebar(page).getByRole('heading', { level: 2 })).not.toHaveText('GET short code')
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1)
  })

  test('Takes in and Gives out are bullet lists', async ({ page }) => {
    await openExample(page, EXAMPLES[1])
    await pickPart(page, 'human-overlay')
    for (const label of ['Takes in', 'Gives out']) {
      const heading = sidebar(page).getByRole('heading', { level: 4, name: label })
      await expect(heading).toBeVisible()
      expect(await heading.locator('xpath=following-sibling::ul[1]/li').count()).toBeGreaterThan(0)
    }
  })

  test('a part has one gap above each section, and more above Takes in than under it', async ({ page }) => {
    await openExample(page, EXAMPLES[1])
    await pickPart(page, 'human-overlay')
    const panel = sidebar(page)
    const explanation = panel.getByRole('region', { name: 'Explanation' })
    const connections = panel.getByRole('region', { name: 'Connections' })
    const word = panel.getByText('In', { exact: true })
    await expect(word).toHaveCSS('flex-shrink', '0')
    const under = async (above: Locator, below: Locator) => {
      const [a, b] = [await above.boundingBox(), await below.boundingBox()]
      return b!.y - (a!.y + a!.height)
    }
    const check = async () => {
      expect(Math.abs((await under(word, explanation)) - (await under(explanation, connections)))).toBeLessThanOrEqual(1)
      for (const label of ['Takes in', 'Gives out']) {
        const heading = panel.getByRole('heading', { level: 4, name: label })
        const block = heading.locator('xpath=..')
        const above = await under(block.locator('xpath=preceding-sibling::*[1]'), heading)
        expect(Math.abs(above - 12), `${label}: the space above`).toBeLessThanOrEqual(1)
        expect(await under(heading, block.getByRole('list')), `${label}: the space under`).toBeLessThan(above)
      }
    }
    await check()
    const more = explanation.getByRole('button', { name: /^Show \d+ more|^See \d+ more/ })
    if (await more.count()) {
      await more.first().click()
      await check()
    }
  })
})
