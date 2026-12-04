/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { cardTransform, chooseTheme, drag, open, settleMap, zoomOf } from './helpers.ts'
import { expect, test } from './test.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const FORTY = 'e2e/fixtures/forty-parts.board.json'
const CLAUDE = 'src/examples/claude-code-harness.board.json'

interface Marker {
  part: string
  /** The corner of the card the mark sits in. Empty in the far view. */
  corner: string
  name: string
  box: { left: number; top: number; width: number; height: number }
  card: { left: number; top: number; width: number; height: number }
  /** The mark is a child of the card, so it dims, lifts, and hovers with it. */
  inCard: boolean
  /** The contrast of the glyph and of the border against the surface of the card (WCAG ratio, from the computed colors). */
  glyphOnCard: number
  borderOnCard: number
  /** A filled disc is loud: the mark has no background of its own. */
  filled: boolean
  borderWidth: number
  hasShape: boolean
  /** What the box of the mark overlaps on the map: line labels, group names, counts, the note dot, and the words on the card. */
  overlaps: string[]
}

/** Every flow-start marker on the map, with where it is on screen, how it reads, and what it overlaps. */
function markers(page: Page): Promise<Marker[]> {
  return page.evaluate(() => {
    const rgb = (value: string): [number, number, number, number] => {
      const c = document.createElement('canvas').getContext('2d')!
      c.fillStyle = '#000'
      c.fillStyle = value
      c.fillRect(0, 0, 1, 1)
      const d = c.getImageData(0, 0, 1, 1).data
      return [d[0]!, d[1]!, d[2]!, d[3]!]
    }
    const lum = ([r, g, b]: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!)
    }
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [lum(rgb(a)), lum(rgb(b))].sort((x, y) => y - x)
      return (hi! + 0.05) / (lo! + 0.05)
    }
    type Box = { left: number; top: number; right: number; bottom: number }
    const hit = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(el).opacity !== '0' && getComputedStyle(el).visibility !== 'hidden'
    }
    const words = (el: Element): Box[] => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
    }
    return [...document.querySelectorAll<HTMLElement>('[data-flow-start]')].map((el) => {
      // On a card the mark is its child. In the far view the layer draws it and names the part it belongs to.
      const id = el.closest<HTMLElement>('.react-flow__node')?.dataset.id ?? el.dataset.for ?? ''
      const node = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)!
      const cardEl = node.querySelector<HTMLElement>('[data-card]')!
      const box = el.getBoundingClientRect()
      const card = cardEl.getBoundingClientRect()
      const glyph = el.querySelector('svg')
      const surface = getComputedStyle(cardEl).backgroundColor
      const overlaps: string[] = []
      const check = (what: string, boxes: Box[]) => {
        if (boxes.some((b) => hit(box, b))) overlaps.push(what)
      }
      check(
        'a line label',
        [...document.querySelectorAll('[data-label]:not([data-hidden])')].filter(seen).map((e) => e.getBoundingClientRect()),
      )
      check(
        'a group name',
        [...document.querySelectorAll('[data-far-label]')].filter(seen).map((e) => e.getBoundingClientRect()),
      )
      check(
        'a count',
        [...document.querySelectorAll('button[data-bundle]')].filter(seen).map((e) => e.getBoundingClientRect()),
      )
      check(
        'the note dot',
        [...cardEl.querySelectorAll('[class*="_dot_"]')].filter(seen).map((e) => e.getBoundingClientRect()),
      )
      check('the title', [...cardEl.querySelectorAll('[class*="_label_"], [class*="_tileName_"]')].filter(seen).flatMap(words))
      check(
        'the lesson or note badge',
        [...cardEl.querySelectorAll('[class*="_lesson_"], [class*="_mine_"]')].filter(seen).map((e) => e.getBoundingClientRect()),
      )
      // The resize control has the bottom right corner of the card (D247). It is hidden until the pointer comes, but it takes the pointer's place.
      check(
        'the resize control',
        (el.closest('.react-flow__node') ? [...node.querySelectorAll('.react-flow__resize-control')] : []).map((e) => e.getBoundingClientRect()),
      )
      const style = getComputedStyle(el)
      return {
        part: node.dataset.id ?? '',
        corner: el.dataset.corner ?? '',
        name: node.getAttribute('aria-description') ?? '',
        box: { left: box.left, top: box.top, width: box.width, height: box.height },
        card: { left: card.left, top: card.top, width: card.width, height: card.height },
        inCard: cardEl.contains(el),
        glyphOnCard: glyph ? ratio(getComputedStyle(glyph).fill, surface) : 0,
        borderOnCard: ratio(style.borderTopColor, surface),
        filled: rgb(style.backgroundColor)[3] > 0,
        borderWidth: Number.parseFloat(style.borderTopWidth),
        hasShape: !!glyph?.querySelector('path, polygon'),
        overlaps,
      }
    })
  })
}

const byPart = (list: Marker[]) => Object.fromEntries(list.map((m) => [m.part, m]))

/**
 * A quiet mark: a small outlined circle with a play shape, in the ink of the other icons, inside its own card, that touches no
 * label, name, count, dot, or word. It reads without color: a shape, and a border and glyph that stand apart from the card.
 */
function expectQuietMark(m: Marker, level: string, far = false) {
  // Inside the rect of its card, so no label, group name, or bundle line that keeps off the card can meet it.
  const slack = 0.5
  // On a card the mark is a child of it, so it dims and lifts with it. In the far view the layer of the far view draws it over the tile.
  if (!far) expect(m.inCard, `${m.part} holds its mark in the card`).toBe(true)
  expect(m.box.left, `left of the mark of ${m.part} at ${level}`).toBeGreaterThanOrEqual(m.card.left - slack)
  expect(m.box.top, `top of the mark of ${m.part} at ${level}`).toBeGreaterThanOrEqual(m.card.top - slack)
  expect(m.box.left + m.box.width, `right of the mark of ${m.part} at ${level}`).toBeLessThanOrEqual(m.card.left + m.card.width + slack)
  expect(m.box.top + m.box.height, `bottom of the mark of ${m.part} at ${level}`).toBeLessThanOrEqual(m.card.top + m.card.height + slack)
  expect(m.overlaps, `what the mark of ${m.part} overlaps at ${level}`).toEqual([])
  expect(m.corner, `the corner of the mark of ${m.part} at ${level}`).not.toBe('br')
  const side = Math.min(m.box.width, m.box.height)
  expect(side, `size of the mark of ${m.part} at ${level}`).toBeGreaterThanOrEqual(far ? 10.5 : 12.5)
  expect(Math.max(m.box.width, m.box.height), `size of the mark of ${m.part} at ${level}`).toBeLessThanOrEqual(16)
  // Quiet: an outline and a glyph, no filled disc.
  expect(m.filled, `the mark of ${m.part} has no fill`).toBe(false)
  expect(m.borderWidth, `border of the mark of ${m.part} at ${level}`).toBeGreaterThan(0)
  // Readable without color: a shape, and a glyph and a border that stand apart from the surface of the card in luminance.
  expect(m.hasShape, `a shape in the mark of ${m.part}`).toBe(true)
  expect(m.glyphOnCard, `glyph on card, ${m.part} at ${level}`).toBeGreaterThanOrEqual(3)
  expect(m.borderOnCard, `border on card, ${m.part} at ${level}`).toBeGreaterThanOrEqual(3)
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`where a walkthrough starts, in the ${scheme} theme`, () => {
    test.use({ colorScheme: scheme })
    test.beforeEach(({ page }) => chooseTheme(page, scheme))

    test('marks the first part of each walkthrough, at 100 percent', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, REFUND)
      await page.keyboard.press('Shift+Digit0')
      await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'full')
      const found = await markers(page)
      expect(found.map((m) => m.part).sort()).toEqual(['manager-approval', 'payout-ledger', 'payout-preview', 'refund-request'])
      const named = byPart(found)
      expect(named['refund-request']!.name).toContain('Starts the walkthrough Approve and pay.')
      expect(named['payout-ledger']!.name).toContain('Starts the walkthrough A repeated payout is blocked.')
      for (const m of found) expectQuietMark(m, '100%')
      // The app tooltip names the walkthrough for the pointer, and the mark has no native title and is not a Tab stop.
      const mark = page.locator('.react-flow__node[data-id="refund-request"] [data-flow-start]')
      await expect(mark).not.toHaveAttribute('title', /.+/)
      await expect(mark).toHaveAttribute('tabindex', '-1')
      await mark.hover()
      await expect(page.getByRole('tooltip')).toHaveText('Starts the walkthrough Approve and pay')
      // A part that no walkthrough starts at carries none.
      await expect(page.locator('.react-flow__node[data-id="policy-check"] [data-flow-start]')).toHaveCount(0)
    })

    test('names every walkthrough that starts at the same part', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, SHORTENER)
      await page.keyboard.press('Shift+Digit0')
      const found = byPart(await markers(page))
      expect(Object.keys(found).sort()).toEqual(['visitor-browser', 'web-form'])
      expect(found['visitor-browser']!.name).toContain('Starts the walkthroughs Open an existing short link and Open a short code that does not exist.')
      await expect(page.locator('.react-flow__node[data-id="visitor-browser"] [data-flow-start]')).toHaveCount(1)
    })

    test('plays the walkthrough when the mark is clicked, and does not select the card', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, REFUND)
      await page.keyboard.press('Shift+Digit0')
      const node = page.locator('.react-flow__node[data-id="refund-request"]')
      await node.locator('[data-flow-start]').click()
      await expect(page.getByRole('region', { name: 'Walkthrough: Approve and pay' })).toBeVisible()
      await expect(node.locator('[data-card][data-selected]')).toHaveCount(0)
      // Escape closes the walkthrough, and focus is on the card: the mark is hidden from the screen reader.
      await page.keyboard.press('Escape')
      await expect(page.getByRole('region', { name: 'Walkthrough: Approve and pay' })).toHaveCount(0)
      await expect(node).toBeFocused()
      await expect(node.locator('[data-card][data-selected]')).toHaveCount(0)
    })

    test('plays the first walkthrough named when several start at the part', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, SHORTENER)
      await page.keyboard.press('Shift+Digit0')
      await page.locator('.react-flow__node[data-id="visitor-browser"] [data-flow-start]').click()
      await expect(
        page.getByRole('region', {
          name: 'Walkthrough: Open an existing short link',
        }),
      ).toBeVisible()
    })

    test('drags the card from the mark, and plays nothing', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, REFUND)
      await page.keyboard.press('Shift+Digit0')
      const node = page.locator('.react-flow__node[data-id="refund-request"]')
      const before = await cardTransform(page, 'refund-request')
      const box = (await node.locator('[data-flow-start]').boundingBox())!
      const from = {
        id: 'refund-request',
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
      }
      await drag(page, from, 40, 40)
      expect(await cardTransform(page, 'refund-request')).not.toBe(before)
      await expect(page.getByRole('region', { name: /^Walkthrough:/ })).toHaveCount(0)
    })

    test('is a pointer with a 24px hit area, and is hot under the pointer', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, REFUND)
      await page.keyboard.press('Shift+Digit0')
      const node = page.locator('.react-flow__node[data-id="refund-request"]')
      const mark = node.locator('[data-flow-start]')
      await expect(mark).toHaveCSS('cursor', 'pointer')
      const box = (await mark.boundingBox())!
      const card = (await node.locator('[data-card]').boundingBox())!
      // 4px outside the drawn mark, toward the middle of the card, so it stays inside the card.
      const toward = box.x + box.width / 2 < card.x + card.width / 2 ? 1 : -1
      const at = {
        x: box.x + box.width / 2 + toward * (box.width / 2 + 4),
        y: box.y + box.height / 2,
      }
      // The ink of rest and of hover, resolved from the tokens.
      const ink = (token: string) =>
        page.evaluate((name) => {
          const probe = document.createElement('i')
          probe.style.color = `var(${name})`
          document.body.append(probe)
          const color = getComputedStyle(probe).color
          probe.remove()
          return color
        }, token)
      await page.mouse.move(0, 0)
      await expect(mark).toHaveCSS('color', await ink('--fg-3'))
      await page.mouse.move(at.x, at.y)
      await expect(mark).toHaveCSS('color', await ink('--fg'))
      await expect(mark.locator('svg')).toHaveCSS('fill', await ink('--fg'))
      await page.mouse.down()
      await page.mouse.up()
      await expect(page.getByRole('region', { name: 'Walkthrough: Approve and pay' })).toBeVisible()
    })

    test('is never a Tab stop', async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, REFUND)
      await page.keyboard.press('Shift+Digit0')
      for (let i = 0; i < 40; i++) {
        await page.keyboard.press('Tab')
        expect(await page.evaluate(() => document.activeElement?.hasAttribute('data-flow-start') ?? false)).toBe(false)
      }
    })

    test('stays readable at the title level', async ({ page }) => {
      await page.setViewportSize({ width: 1024, height: 768 })
      await open(page, REFUND)
      await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'title')
      const zoom = await zoomOf(page)
      expect(zoom).toBeGreaterThanOrEqual(0.45)
      expect(zoom).toBeLessThan(0.75)
      const found = await markers(page)
      expect(found).toHaveLength(4)
      for (const m of found) expectQuietMark(m, `the title level (${zoom.toFixed(2)})`)
    })

    // The 1024 window is short, because its map has the whole panel and a taller one would fit the board above the far view.
    for (const [width, height] of [
      [640, 480],
      [1024, 576],
    ] as const) {
      test(`keeps clear of group names and bundle lines in the far view of the harness at ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height })
        await open(page, CLAUDE)
        await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'far')
        const found = await markers(page)
        // A tile that a group name covers too much of has no room for a mark and goes without; the others have one, and each touches nothing.
        const all = ['hooks', 'model', 'tools', 'you']
        if (width > 400) expect(found.map((m) => m.part).sort()).toEqual(all)
        expect(found.length).toBeGreaterThanOrEqual(3)
        for (const m of found) expect(all).toContain(m.part)
        for (const m of found) expectQuietMark(m, `the far view at ${width}`, true)
      })
    }

    test('stays on the tile in the far view', async ({ page }, testInfo) => {
      const board = JSON.parse(await readFile(FORTY, 'utf8')) as { components: { id: string }[]; scenarios?: unknown[] }
      const start = board.components[3]!.id
      board.scenarios = [{ id: 'walk', title: 'Walk the board', steps: [{ caption: 'It starts here.', highlight: [start] }] }]
      const path = testInfo.outputPath('forty-with-walk.board.json')
      await writeFile(path, JSON.stringify(board))
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, path)
      await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'far')
      const found = await markers(page)
      expect(found.map((m) => m.part)).toEqual([start])
      expectQuietMark(found[0]!, 'the far view', true)
    })
  })
}

test('draws with the colors of the system under forced colors, so the border and the glyph do not disappear', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await page.keyboard.press('Shift+Digit0')
  const state = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-flow-start]')!
    const style = getComputedStyle(el)
    const glyph = getComputedStyle(el.querySelector('svg')!)
    const card = getComputedStyle(el.closest('.react-flow__node')!.querySelector('[data-card]')!)
    return { border: style.borderTopColor, color: style.color, fill: glyph.fill, surface: card.backgroundColor, width: style.borderTopWidth }
  })
  expect(Number.parseFloat(state.width)).toBeGreaterThan(0)
  // The border and the glyph take the text color of the system, which is the color that the card's own words get.
  expect(state.border).toBe(state.color)
  expect(state.fill).toBe(state.color)
  expect(state.border).not.toBe(state.surface)
})

test('is reached from the keyboard, and is in its end state at once under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await page.keyboard.press('Shift+Digit0')
  // Tab walks the parts: the screen reader hears the start in the description of the part.
  let description = ''
  for (let i = 0; i < 60 && !description.includes('Starts the walkthrough'); i++) {
    await page.keyboard.press('Tab')
    description = await page.evaluate(() => document.activeElement?.getAttribute('aria-description') ?? '')
  }
  expect(description).toContain('Starts the walkthrough')
  // The marker has no motion to wait for: nothing runs on it, and it is fully drawn.
  const state = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>('[data-flow-start]')!
    return { running: el.getAnimations({ subtree: true }).length, opacity: getComputedStyle(el).opacity, transition: getComputedStyle(el).transitionProperty }
  })
  expect(state.running).toBe(0)
  expect(state.opacity).toBe('1')
  // The app's reduced-motion rule leaves fades of opacity only: nothing on the marker moves or scales.
  expect(state.transition).toBe('opacity')
})

test('leads the row of badges when line labels take both top corners of a card with a lesson', async ({ page }) => {
  // Two columns of cards with a line down each, and a wide card between them whose top corners meet the two labels. Each label
  // keeps its room at every zoom, so it stays where it is, and the card sits just clear of both: close enough that the pill of
  // each label reaches the mark on that top corner at the largest label scale.
  const source = { kind: 'agent-explanation' }
  const part = (id: string, label: string, extra: object = {}) => ({ id, label, summary: `${label} does its one job.`, source, ...extra })
  const board = {
    format: 'anatomy-board',
    schemaVersion: 1,
    id: 'corner-test',
    revision: 1,
    title: 'Corners',
    goal: 'See where a start mark goes.',
    scope: { includes: ['The corners of a card'], excludes: ['Everything else'] },
    components: [
      part('intake', 'Intake'),
      part('archive', 'Archive'),
      part('pricing', 'Pricing'),
      part('billing', 'Billing'),
      part('review', 'Manager review', { lesson: 'approval-gate' }),
      part('distant', 'Distant part'),
    ],
    relationships: [
      { id: 'intake-archive', from: 'intake', to: 'archive', kind: 'sends-data-to', label: 'every request', source },
      { id: 'pricing-billing', from: 'pricing', to: 'billing', kind: 'sends-data-to', label: 'the price', source },
    ],
    scenarios: [{ id: 'check', title: 'Check a request', steps: [{ caption: 'The manager reads the request.', highlight: ['review'] }] }],
  }
  const positions = {
    intake: { x: 0, y: 0 },
    archive: { x: 0, y: 300 },
    pricing: { x: 416, y: 0 },
    billing: { x: 416, y: 300 },
    review: { x: 168, y: 160 },
    distant: { x: 166, y: 1400 },
  }
  const layer = {
    format: 'anatomy-layer',
    schemaVersion: 2,
    boardId: board.id,
    positions,
    sizes: { review: { width: 294, height: 128 } },
    notes: [],
    links: [],
    marks: [],
    proposals: [],
    reconnects: [],
    archive: [],
    answers: [],
  }
  await page.addInitScript(
    ([body, saved]) => {
      localStorage.setItem(
        'anatomy:test-folder',
        JSON.stringify({
          name: 'project',
          files: { 'board.json': { text: body, lastModified: 1 }, 'layer.json': { text: saved, lastModified: 1 } },
          remembered: false,
        }),
      )
    },
    [JSON.stringify(board), JSON.stringify(layer)] as const,
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await page.keyboard.press('Shift+Digit0')
  await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'full')
  // Both labels have room at every zoom: neither is ever left out, so they hold the corners from where they are drawn.
  await expect(page.locator('[data-label]:not([data-hidden])')).toHaveCount(2)
  await expect(page.locator('[data-label][data-no-room]')).toHaveCount(0)
  const [found] = await markers(page)
  expect(found!.corner).toBe('bl')
  expectQuietMark(found!, 'the bottom left')
  // The mark is the first badge of the row: on the left edge of the title, and centred on the lesson badge.
  const row = await page.evaluate(() => {
    const card = document.querySelector('.react-flow__node[data-id="review"] [data-card]')!
    const box = (selector: string) => card.querySelector(selector)!.getBoundingClientRect()
    const [mark, title, lesson] = [box('[data-flow-start]'), box('[class*="_label_"]'), box('[class*="_lesson_"]')]
    return {
      markLeft: mark.left,
      titleLeft: title.left,
      markMiddle: mark.top + mark.height / 2,
      lessonMiddle: lesson.top + lesson.height / 2,
      lessonLeft: lesson.left,
      markRight: mark.right,
    }
  })
  expect(Math.abs(row.markLeft - row.titleLeft)).toBeLessThanOrEqual(0.5)
  expect(Math.abs(row.markMiddle - row.lessonMiddle)).toBeLessThanOrEqual(0.5)
  expect(row.lessonLeft).toBeGreaterThan(row.markRight)
  // The row is one size: at every zoom and detail level the mark is as tall on screen as the lesson icon beside it.
  const sizes = () =>
    page.evaluate(() => {
      const card = document.querySelector('.react-flow__node[data-id="review"] [data-card]')!
      const [mark, icon] = [card.querySelector('[data-flow-start]')!, card.querySelector('[class*="_lesson_"] svg')!].map((e) => e.getBoundingClientRect())
      return { mark: mark!.height, icon: icon!.height, detail: document.querySelector('[data-detail]')!.getAttribute('data-detail') }
    })
  const seen: string[] = []
  for (const key of ['ControlOrMeta+Equal', 'Shift+Digit0', 'ControlOrMeta+Minus', 'ControlOrMeta+Minus', 'ControlOrMeta+Minus']) {
    await page.keyboard.press(key)
    await settleMap(page)
    const size = await sizes()
    seen.push(size.detail!)
    expect(Math.abs(size.mark - size.icon), `${size.detail} after ${key}`).toBeLessThanOrEqual(0.75)
  }
  expect(seen).toContain('title')
  await page.locator('.react-flow__node[data-id="review"] [data-flow-start]').hover()
  await expect(page.getByRole('tooltip')).toHaveText('Starts the walkthrough Check a request')
})
