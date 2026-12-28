/**
 * How a walkthrough starts, moves, and ends: the view of a step depends on the step and the size of the window, never on
 * where the reader left the map, and closing gives focus back without a ring for a pointer.
 */
import type { Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { expect, test } from './test.ts'
import { dragMap, focusOf, open, play, raw, showSidebar, viewport, walkStart, RING_SHOWN } from './helpers.ts'

const BOARDS = [
  ['how claude code works', 'src/examples/how-claude-code-works.board.json'],
  ['how anatomy works', 'src/examples/how-anatomy-works.board.json'],
  ['how language models work', 'src/examples/how-language-models-work.board.json'],
  ['claude code harness', 'e2e/fixtures/claude-code-harness.board.json'],
  ['anatomy', 'e2e/fixtures/anatomy.board.json'],
  ['large language model', 'e2e/fixtures/how-an-llm-works.board.json'],
  ['refund approval', 'e2e/fixtures/refund-approval.board.json'],
  ['url shortener', 'e2e/fixtures/url-shortener.board.json'],
  ['agent loop hub', 'e2e/fixtures/agent-loop-hub.board.json'],
  ['sixty parts', 'e2e/fixtures/sixty-parts-walkthrough.board.json'],
  ['worst text', 'e2e/fixtures/worst-text.board.json'],
] as const

/** Under this zoom cards are tiles with no words of their own. */
const SMALLEST = 0.49

test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

/** The view once the camera rests and nothing on the page moves it again. */
async function rested(page: Page) {
  await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
  // The frames are counted in the page, so a slow machine does not pay a round trip for each.
  const last = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const now = () => document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? ''
        let last = ''
        let same = 0
        const frame = () => {
          const at = now()
          same = at === last ? same + 1 : 0
          last = at
          if (same >= 4) resolve(at)
          else requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      }),
  )
  const [x, y, zoom] = last.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number) as [number, number, number]
  return { x: Math.round(x), y: Math.round(y), zoom: Math.round(zoom * 1000) / 1000 }
}

/** The reader zooms around a corner and pans away. */
async function wander(page: Page, way: 'in' | 'out') {
  const before = await viewport(page)
  const map = (await page.locator('.react-flow').boundingBox())!
  await page.mouse.move(map.x + map.width / 4, map.y + map.height / 4)
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, way === 'in' ? -120 : 120)
  // A map at its fit cannot be zoomed out or panned (it keeps 32 px around the board), so it is zoomed in a little before it is panned.
  if (way === 'out') for (let i = 0; i < 2; i++) await page.mouse.wheel(0, -120)
  await dragMap(page, -233, -171)
  await expect.poll(() => viewport(page)).not.toBe(before)
  await rested(page)
}

/** The board open and its walkthrough playing on the first step: the view that every later start must come back to. */
async function begin(page: Page, file: string) {
  const walk = raw(file).scenarios[0]!
  await open(page, file)
  const bar = await play(page, walk.title)
  return { walk, bar, first: await rested(page) }
}

/** The boards that Play starts again on: an example, a small one and sixty parts. Every step of every board is held further down. */
const REPLAYED = ['how claude code works', 'url shortener', 'sixty parts']

// Two tests for a board, so that a board of sixty parts on a slow machine does not need one test for all of it.
for (const [name, file] of BOARDS.filter(([name]) => REPLAYED.includes(name))) {
  test(`Play starts on the same view after it was finished or closed halfway: ${name}`, async ({ page }) => {
    const { walk, bar, first } = await begin(page, file)

    for (let i = 1; i < walk.steps.length; i++) await page.keyboard.press('ArrowRight')
    await bar.getByRole('button', { name: 'Done' }).click()
    await expect(bar).toBeHidden()
    await rested(page)
    await wander(page, 'out')
    await play(page, walk.title)
    expect(await rested(page), 'played again after it was finished').toEqual(first)

    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Escape')
    await expect(bar).toBeHidden()
    await rested(page)
    await wander(page, 'in')
    await play(page, walk.title)
    expect(await rested(page), 'played again after it was closed halfway').toEqual(first)
  })

  test(`Play starts on the same view when it is restarted while it runs: ${name}`, async ({ page }) => {
    const { walk, bar, first } = await begin(page, file)

    await page.keyboard.press('ArrowRight')
    await rested(page)
    await wander(page, 'out')
    await play(page, walk.title)
    await expect(bar.getByText(`Step 1 of ${walk.steps.length}`)).toBeVisible()
    expect(await rested(page), 'restarted while it ran').toEqual(first)

    // Restarted on its first step, after the reader moved the map.
    await wander(page, 'in')
    await play(page, walk.title)
    expect(await rested(page), 'restarted on its first step').toEqual(first)
  })
}

/** With motion on, a focused card that is off screen could cut the glide short, as the map pans to it. */
test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' })
  const FILE = 'e2e/fixtures/how-an-llm-works.board.json'
  const walk = raw(FILE).scenarios[0]!

  /** Zoomed in and panned until no card of the first step is on screen. */
  async function leave(page: Page) {
    await wander(page, 'in')
    await dragMap(page, -1500, -1000)
    await expect(page.locator(`.react-flow__node-card[data-id="${focusOf(raw(FILE), walk.steps[0]!.highlight)[0]}"]`)).not.toBeInViewport()
    await rested(page)
  }

  // The camera pulls back on its way to parts far off. A change of level there renders the whole map in mid glide.
  test('a glide between close views keeps the level of detail it starts and ends at', async ({ page }, info) => {
    const forty = raw('e2e/fixtures/forty-parts.board.json')
    const steps = ['r-0', 'r-20', 'r-38', 'r-0'].map((id, i) => ({ caption: `Step ${i + 1}.`, highlight: [id] }))
    const file = info.outputPath('forty-parts-walk.board.json')
    writeFileSync(file, JSON.stringify({ ...forty, scenarios: [{ id: 'across', title: 'Across the board', steps }] }))
    await open(page, file)
    const bar = await play(page, 'Across the board')
    await rested(page)
    const level = page.locator('[data-detail]')
    await expect(level).toHaveAttribute('data-detail', 'title')
    await level.evaluate((el) => {
      const seen: string[] = []
      ;(window as unknown as { __levels: string[] }).__levels = seen
      new MutationObserver(() => seen.push(el.getAttribute('data-detail') ?? '')).observe(el, { attributes: true, attributeFilter: ['data-detail'] })
    })
    for (let step = 2; step <= steps.length; step++) {
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText(`Step ${step} of ${steps.length}`)).toBeVisible()
      await rested(page)
    }
    expect(await page.evaluate(() => (window as unknown as { __levels: string[] }).__levels)).toEqual([])
  })

  test('a restart from the command menu ends on the first view', async ({ page }) => {
    await open(page, FILE)
    const bar = await play(page, walk.title)
    const first = await rested(page)
    await page.keyboard.press('ArrowRight')
    await rested(page)
    await leave(page)
    await play(page, walk.title)
    await expect(bar.getByText(`Step 1 of ${walk.steps.length}`)).toBeVisible()
    expect(await rested(page)).toEqual(first)
  })

  test('a step taken from the map, after the reader left, ends where it ends from Next', async ({ page }) => {
    await open(page, FILE)
    const bar = await play(page, walk.title)
    await rested(page)
    await bar.getByRole('button', { name: 'Next' }).click()
    const second = await rested(page)
    await page.keyboard.press('ArrowLeft')
    await rested(page)
    await leave(page)
    await page.locator('[data-map-focus]').focus()
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText(`Step 2 of ${walk.steps.length}`)).toBeVisible()
    expect(await rested(page)).toEqual(second)
  })
})

/**
 * The zoom, and where the parts of a step sit against the free part of the map: below the notices, above the bottom
 * controls with the toast slot and clear of the walkthrough bar, along the edge it stands at. `off` is how far the middle
 * of the parts that show whole is from the middle of that area.
 */
const placed = (page: Page, ids: readonly string[]) =>
  page.evaluate((ids: readonly string[]) => {
    const el = document.querySelector<HTMLElement>('.react-flow')!
    const map = el.getBoundingClientRect()
    const shown = (r: DOMRect) => r.width > 0 && r.height > 0
    let top = map.top
    for (const n of document.querySelectorAll('[data-notices] > *')) {
      const r = n.getBoundingClientRect()
      if (shown(r) && r.bottom > map.top) top = Math.max(top, r.bottom + 8)
    }
    let bottom = map.bottom - 48
    for (const n of el.querySelectorAll('[role="toolbar"]')) {
      if (n.closest('.react-flow__viewport')) continue
      const r = n.getBoundingClientRect()
      if (shown(r) && r.top < map.bottom) bottom = Math.min(bottom, r.top - 8)
    }
    bottom -= 46
    for (const n of el.querySelectorAll('[role="note"], [data-testid="hidden-detail"]')) {
      if (n.closest('.react-flow__viewport')) continue
      const r = n.getBoundingClientRect()
      if (shown(r) && r.top < map.bottom) bottom = Math.min(bottom, r.top - 8)
    }
    const bar = document.querySelector<HTMLElement>('[data-covers-map]')!
    const host = bar.offsetParent as HTMLElement
    const barTop = host.getBoundingClientRect().top + host.clientTop + bar.offsetTop
    if (bar.dataset.place?.startsWith('top')) top = Math.max(top, barTop + bar.offsetHeight + 16)
    else bottom = Math.min(bottom, barTop - 16)
    const all = ids.map((id) => document.querySelector(`.react-flow__node-card[data-id="${id}"]`)!.getBoundingClientRect())
    const whole = all.filter((r) => r.left >= map.left - 1 && r.right <= map.right + 1 && r.top >= top - 1 && r.bottom <= bottom + 1)
    const mid = (low: number, high: number) => (low + high) / 2
    const off = whole.length
      ? {
          x: mid(Math.min(...whole.map((r) => r.left)), Math.max(...whole.map((r) => r.right))) - mid(map.left, map.right),
          y: mid(Math.min(...whole.map((r) => r.top)), Math.max(...whole.map((r) => r.bottom))) - mid(top, bottom),
        }
      : undefined
    const zoom = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a
    return { zoom, whole: whole.length, all: all.length, off }
  }, ids)

for (const [name, file] of BOARDS) {
  const board = raw(file)
  test(`every step sits in the middle of the free map, at a zoom where names read: ${name}`, async ({ page }) => {
    await open(page, file)
    for (const scenario of board.scenarios) {
      const bar = await play(page, scenario.title)
      for (const [index, step] of scenario.steps.entries()) {
        if (index > 0) await page.keyboard.press('ArrowRight')
        await expect(bar.getByText(`Step ${index + 1} of ${scenario.steps.length}`)).toBeVisible()
        await rested(page)
        const ids = focusOf(board, step.highlight)
        // A step that names nothing is the whole board, however small that draws it.
        if (ids.length === 0) continue
        const where = `step ${index + 1} of "${scenario.title}"`
        const seen = await placed(page, ids)
        expect(seen.zoom, `the zoom at ${where}`).toBeGreaterThanOrEqual(SMALLEST - 1e-3)
        expect(seen.zoom, `the zoom at ${where}`).toBeLessThanOrEqual(1 + 1e-3)
        // Parts are left out only where they cannot all show at the smallest zoom.
        if (seen.whole < seen.all) expect(seen.zoom, `the zoom at ${where}, with parts left out`).toBeCloseTo(SMALLEST, 3)
        expect(seen.whole, `parts shown whole at ${where}`).toBeGreaterThan(0)
        expect(Math.abs(seen.off!.x), `off the middle across at ${where}`).toBeLessThanOrEqual(2)
        expect(Math.abs(seen.off!.y), `off the middle down at ${where}`).toBeLessThanOrEqual(2)
      }
      await page.keyboard.press('Escape')
      await expect(bar).toBeHidden()
    }
  })
}

test.describe('closing a walkthrough', () => {
  const FILE = 'e2e/fixtures/refund-approval.board.json'
  const ring = (page: Page) => page.evaluate((shown) => document.activeElement?.matches(shown) ?? false, RING_SHOWN)

  async function openSidebarPlay(page: Page) {
    const walk = raw(FILE).scenarios[0]!
    await open(page, FILE)
    await showSidebar(page)
    const button = await walkStart(page.getByRole('complementary', { name: 'Sidebar' }), walk.title)
    return { button, bar: page.getByRole('region', { name: `Walkthrough: ${walk.title}` }) }
  }

  for (const [how, close] of [
    ['Escape', (page: Page) => page.keyboard.press('Escape')],
    ['the Close button', (page: Page) => page.getByRole('button', { name: 'Close walkthrough' }).click()],
  ] as const) {
    test(`with ${how} leaves no ring on Play for a pointer`, async ({ page }) => {
      const { button, bar } = await openSidebarPlay(page)
      await button.click()
      await expect(bar.getByRole('button', { name: 'Next' })).toBeFocused()
      await close(page)
      await expect(bar).toBeHidden()
      await expect(button).toBeFocused()
      expect(await ring(page)).toBe(false)
    })
  }

  test('gives focus back to Play, with its ring, when Tab brought the person who started it', async ({ page }) => {
    const { button, bar } = await openSidebarPlay(page)
    await page.keyboard.press('Tab')
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(bar.getByRole('button', { name: 'Next' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(bar).toBeHidden()
    await expect(button).toBeFocused()
    expect(await ring(page)).toBe(true)
  })
})
