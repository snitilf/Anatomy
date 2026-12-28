/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Page, TestInfo } from '@playwright/test'
import { dragMap, nextFrame, open, settleMap } from './helpers.ts'

/** The room kept around the content, in screen pixels (`FIT_ROOM`). */
const ROOM = 32
const MAX_ZOOM = 2
/** The least of the board that a drag leaves in view, in screen pixels (`KEEP_IN_VIEW`). */
const KEEP = 160
/** The room at the bottom that the bars and a toast take, and a margin. */
const BARS = 120
/** The room a toast takes above the bottom controls (`TOAST_ROOM`). */
const TOAST_ROOM = 46
/** The zoom bar keeps the bottom row of cards clear: the room at the bottom grows by this much. */
const BOTTOM_EXTRA = 48 + 8

interface Board {
  groups: { id: string }[]
  components: { id: string; group?: string }[]
  relationships: { from: string; to: string }[]
  items: unknown[]
  scenarios: unknown[]
}

/** The refund board cut down to this many parts, with only the groups and lines that remain. */
async function partsBoard(testInfo: TestInfo, count: number): Promise<string> {
  const board = JSON.parse(await readFile('e2e/fixtures/refund-approval.board.json', 'utf8')) as Board
  board.components = board.components.slice(0, count)
  const kept = new Set(board.components.map((c) => c.id))
  const groups = new Set(board.components.map((c) => c.group))
  board.groups = board.groups.filter((g) => groups.has(g.id))
  board.relationships = board.relationships.filter((r) => kept.has(r.from) && kept.has(r.to))
  board.items = []
  board.scenarios = []
  const file = testInfo.outputPath(`${count}-parts.board.json`)
  await writeFile(file, JSON.stringify(board))
  return file
}

/** Each board takes the checks that differ with its size. */
const BOARDS: {
  name: string
  file: (info: TestInfo) => Promise<string>
  loose: boolean
  /** The wheels that zoom, each at its place of the pointer. */
  zooms: [Kind, number, number][]
  /** Whether a drag is checked against the pointer. */
  drags: boolean
  /** The views, zoomed in or fitted, from which a drag goes to the limit. */
  limits: boolean[]
}[] = [
  {
    name: '1 part',
    file: (info) => partsBoard(info, 1),
    loose: false,
    zooms: [],
    drags: false,
    limits: [false],
  },
  {
    name: '6 parts',
    file: (info) => partsBoard(info, 6),
    loose: false,
    zooms: [['notch', 0.7, 0.6]],
    drags: false,
    limits: [],
  },
  {
    name: '60 parts',
    file: async () => 'e2e/fixtures/sixty-parts.board.json',
    loose: true,
    zooms: [
      ['notch', 0.3, 0.4],
      ['pinch', 0.7, 0.6],
      ['cmd', 0.5, 0.5],
    ],
    drags: true,
    limits: [true],
  },
]

interface View {
  x: number
  y: number
  zoom: number
  /** The transform as the page has it, to tell when it changed. */
  transform: string
  width: number
  height: number
  /** The box of all the parts and groups, in the pixels of the map. */
  content: { left: number; top: number; right: number; bottom: number }
}

const view = (page: Page): Promise<View> =>
  page.evaluate(() => {
    const flow = document.querySelector<HTMLElement>('.react-flow')!.getBoundingClientRect()
    const m = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.]+)\)/.exec(
      document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform,
    )!
    const content = {
      left: Infinity,
      top: Infinity,
      right: -Infinity,
      bottom: -Infinity,
    }
    for (const node of document.querySelectorAll<HTMLElement>('.react-flow__node')) {
      const r = node.getBoundingClientRect()
      content.left = Math.min(content.left, r.left - flow.left)
      content.top = Math.min(content.top, r.top - flow.top)
      content.right = Math.max(content.right, r.right - flow.left)
      content.bottom = Math.max(content.bottom, r.bottom - flow.top)
    }
    return {
      x: Number(m[1]),
      y: Number(m[2]),
      zoom: Number(m[3]),
      transform: document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform,
      width: flow.width,
      height: flow.height,
      content,
    }
  })

/** How much further the map could move on an axis until no card or group shows enough any more, in screen pixels. */
const spareOf = (page: Page, axis: 'x' | 'y', bars: number) =>
  page.evaluate(
    ([axis, bars, keep]) => {
      const map = document.querySelector('.react-flow')!.getBoundingClientRect()
      return Math.max(
        ...[...document.querySelectorAll('.react-flow__node')].map((el) => {
          const r = el.getBoundingClientRect()
          const across = Math.min(r.right, map.right) - Math.max(r.left, map.left) - Math.min(keep, r.width)
          const down = Math.min(r.bottom - map.top, bars) - Math.max(r.top - map.top, 0) - Math.min(keep, r.height)
          // A part that is out of sight on the other axis does not hold the map.
          return (axis === 'x' ? down : across) < -1.5 ? -Infinity : axis === 'x' ? across : down
        }),
      )
    },
    [axis, bars, KEEP] as const,
  )

const mapBox = async (page: Page) => (await page.locator('.react-flow').boundingBox())!
const isMac = (page: Page) => page.evaluate(() => /Mac/i.test(navigator.platform))

type Kind = 'notch' | 'pinch' | 'cmd'

/** The key that a kind of wheel holds down, if any. */
const keyOf = (kind: Kind) => (kind === 'pinch' ? 'Control' : kind === 'cmd' ? 'Meta' : undefined)

/** One wheel event of a kind, at the pointer, in or out. The key of a pinch or of Cmd is held by the caller. */
async function wheel(page: Page, kind: Kind, direction: 1 | -1, mac: boolean) {
  if (kind === 'notch') return page.mouse.wheel(0, -120 * direction)
  // A pinch on a Mac and Cmd with the wheel send small deltas that the map amplifies. Elsewhere Ctrl and the wheel come a notch at a time.
  // Each event is about one step of the wheel, so a big board reaches its limit in a few dozen events on a slow machine too.
  const delta = kind === 'pinch' && !mac ? 120 : 12
  await page.mouse.wheel(0, -delta * direction)
}

/**
 * Waits for the view to show what a wheel event did: the transform changes, and then stands still for three frames, since a notch
 * is eased. At a limit it does not change, and the wait ends after a quarter of a second. A busy machine needs more than one
 * frame for it.
 */
const afterWheel = (page: Page, was: string) =>
  page.evaluate(
    (previous) =>
      new Promise<void>((resolve) => {
        const start = performance.now()
        let last = previous
        let still = 0
        const tick = () => {
          const now = document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform
          still = now === last ? still + 1 : 0
          last = now
          if (now !== previous && still >= 3) resolve()
          else if (now === previous && performance.now() - start > 250) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    was,
  )

/**
 * Whether more of the board shows on an axis of the view than a move must leave there, so no limit holds the view on it. Where a
 * zoom would leave less, the limit wins and the pointer is no longer its center, by design.
 */
const free = (v: View, axis: 'x' | 'y') => {
  const [low, high, size] = axis === 'x' ? [v.content.left, v.content.right, v.width] : [v.content.top, v.content.bottom, v.height - BARS]
  return Math.min(high, size) - Math.max(low, 0) > KEEP + 2
}

for (const board of BOARDS) {
  test.describe(board.name, () => {
    test.use({ viewport: { width: 1440, height: 900 } })

    // One test for each place of the pointer, so a slow machine has no one test that walks every place within its time.
    for (const [kind, fx, fy] of board.zooms) {
      test(`${kind} zoom keeps the point under the pointer within 1 px, until a limit, at ${fx},${fy}`, async ({ page }, testInfo) => {
        await open(page, await board.file(testInfo))
        const mac = await isMac(page)
        const box = await mapBox(page)
        const first = await view(page)
        let checked = 0
        let zoomed = false
        const px = box.width * fx
        const py = box.height * fy
        await page.mouse.move(box.x + px, box.y + py)
        for (const direction of [1, -1] as const) {
          const key = keyOf(kind)
          if (key) await page.keyboard.down(key)
          let before = await view(page)
          for (let i = 0; i < 60; i++) {
            const bx = (px - before.x) / before.zoom
            const by = (py - before.y) / before.zoom
            await wheel(page, kind, direction, mac)
            await afterWheel(page, before.transform)
            const after = await view(page)
            const was = before
            before = after
            if (Math.abs(after.zoom - was.zoom) < 1e-6) break
            zoomed = true
            for (const axis of ['x', 'y'] as const) {
              if (!free(after, axis) || !free(was, axis)) continue
              const at = axis === 'x' ? bx * after.zoom + after.x : by * after.zoom + after.y
              expect(
                Math.abs(at - (axis === 'x' ? px : py)),
                `${kind} ${direction > 0 ? 'in' : 'out'} at ${fx},${fy} on ${axis}, zoom ${after.zoom}`,
              ).toBeLessThanOrEqual(1)
              checked++
            }
          }
          if (key) await page.keyboard.up(key)
        }
        expect(zoomed, 'the wheel zoomed').toBe(true)
        expect(checked, 'axes checked').toBeGreaterThanOrEqual(2)
        expect(first.zoom).toBeLessThanOrEqual(1 + 1e-6)
      })
    }

    test('zooming out stops at the fit, with the whole board in view and no more than the margin around it', async ({ page }, testInfo) => {
      await open(page, await board.file(testInfo))
      const box = await mapBox(page)
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.6)
      // In first, so the way out is long.
      for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -120)
      await settleMap(page, 250, 3000)
      let last = Infinity
      for (let i = 0; i < 80; i++) {
        await page.mouse.wheel(0, 120)
        await nextFrame(page)
        const now = (await view(page)).zoom
        if (Math.abs(now - last) < 1e-6) break
        last = now
      }
      await settleMap(page, 250, 3000)
      const v = await view(page)
      const c = v.content
      expect(c.left, 'left').toBeGreaterThanOrEqual(-1)
      expect(c.top, 'top').toBeGreaterThanOrEqual(-1)
      expect(c.right, 'right').toBeLessThanOrEqual(v.width + 1)
      expect(c.bottom, 'bottom').toBeLessThanOrEqual(v.height + 1)
      // Another notch out changes nothing.
      await page.mouse.wheel(0, 120)
      await settleMap(page, 250, 3000)
      expect((await view(page)).zoom).toBeCloseTo(v.zoom, 6)
      if (v.zoom >= 1 - 1e-6) {
        // A board smaller than the map stops at 100%, in the middle.
        expect(v.zoom).toBeCloseTo(1, 6)
        expect(Math.abs(c.left + c.right - v.width)).toBeLessThanOrEqual(2)
        return
      }
      // The board fits by one of its axes: there the room around it is the margin, on both sides. Sides a notice or the bottom controls cover keep more.
      // A board in the far view has its lines in the box too, and they are not parts: there only the whole board in view is held.
      if (board.loose) return
      const tightX = c.left <= ROOM + 4 && v.width - c.right <= ROOM + 4
      const tightY = c.top <= ROOM + 4 && v.height - c.bottom <= ROOM + BOTTOM_EXTRA + 4
      expect(tightX || tightY, `fits with the margin on an axis: ${JSON.stringify(c)}`).toBe(true)
    })

    if (board.drags)
      test('a drag moves the whole board in view, as far as the pointer goes, both ways', async ({ page }, testInfo) => {
        await open(page, await board.file(testInfo))
        const start = await view(page)
        const from = await emptyMap(page)
        for (const [dx, dy] of [
          [90, 0],
          [0, 60],
          [-150, -110],
        ] as const) {
          const before = await view(page)
          await dragFrom(page, from, dx, dy)
          const after = await view(page)
          expect(after.zoom).toBeCloseTo(start.zoom, 6)
          expect(Math.abs(after.x - before.x - dx), `across by ${dx}`).toBeLessThanOrEqual(1)
          expect(Math.abs(after.y - before.y - dy), `down by ${dy}`).toBeLessThanOrEqual(1)
        }
      })

    for (const zoomed of board.limits)
      test(`a drag never takes the last ${KEEP} px of the board off the free part of the map, ${zoomed ? 'zoomed in' : 'fitted'}`, async ({
        page,
      }, testInfo) => {
        test.setTimeout(150_000)
        await open(page, await board.file(testInfo))
        const box = await mapBox(page)
        if (zoomed) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
          for (let i = 0; i < 40; i++) {
            await page.mouse.wheel(0, -120)
            await nextFrame(page)
          }
          await settleMap(page, 250, 3000)
          expect((await view(page)).zoom).toBeCloseTo(MAX_ZOOM, 3)
        }
        const bars = await page
          .locator('.react-flow [role="toolbar"]')
          .evaluateAll((all) => Math.min(...all.map((el) => el.getBoundingClientRect().top - el.closest('.react-flow')!.getBoundingClientRect().top)))
        for (const [name, dx, dy] of [
          ['left', -1, 0],
          ['right', 1, 0],
          ['up', 0, -1],
          ['down', 0, 1],
        ] as const) {
          // Strokes the size of the window, until the view stops.
          for (let i = 0; i < 60; i++) {
            const was = await view(page)
            await dragMap(page, dx * 900, dy * 600)
            const moved = await view(page)
            if (Math.abs(moved.x - was.x) + Math.abs(moved.y - was.y) < 0.5) break
          }
          const { content: c, width } = await view(page)
          const axis = dx !== 0 ? 'x' : 'y'
          const shows = axis === 'x' ? Math.min(c.right, width) - Math.max(c.left, 0) : Math.min(c.bottom, bars) - Math.max(c.top, 0)
          const least = Math.min(KEEP, axis === 'x' ? c.right - c.left : c.bottom - c.top)
          expect(shows, `${name}: what still shows`).toBeGreaterThanOrEqual(least - 1.5)
          // Past the bars, the room of a toast is kept free too.
          const spare = name === 'down' ? TOAST_ROOM + 8 : 0
          expect(await spareOf(page, axis, bars), `${name}: no more is held back`).toBeLessThanOrEqual(1.5 + spare)
        }
      })
  })
}

/** A place on the empty map to press, away from every part, group and the controls. */
async function emptyMap(page: Page, fromRight = false, fromBottom = false): Promise<{ x: number; y: number }> {
  const found = await page.evaluate(
    ([right, bottom]) => {
      const map = document.querySelector('.react-flow__pane')!.getBoundingClientRect()
      for (let i = 0; ; i++) {
        const y = bottom ? map.bottom - 120 - i * 23 : map.top + 80 + i * 23
        if (y < map.top + 80 || y > map.bottom - 120) return undefined
        for (let j = 0; j < 60; j++) {
          const x = right ? map.right - 20 - j * 23 : map.left + 20 + j * 23
          if (x < map.left + 20 || x > map.right - 20) break
          if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
        }
      }
    },
    [fromRight, fromBottom] as const,
  )
  if (!found) throw new Error('no empty place on the map')
  return found
}

async function dragFrom(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 12 })
  await page.mouse.up()
  await settleMap(page, 250, 3000)
}

const SMALL = { width: 720, height: 450 }

/** Zooms in at one place of the map with one kind of wheel, and holds the point under the pointer within 1 px. */
async function holdsPointer(page: Page, kind: Kind, [fx, fy]: readonly [number, number]) {
  await open(page, 'e2e/fixtures/sixteen-parts.board.json')
  const mac = await isMac(page)
  const box = await mapBox(page)
  let checked = 0
  const px = box.width * fx
  const py = box.height * fy
  await page.mouse.move(box.x + px, box.y + py)
  const key = keyOf(kind)
  if (key) await page.keyboard.down(key)
  let before = await view(page)
  for (let i = 0; i < 30; i++) {
    const bx = (px - before.x) / before.zoom
    const by = (py - before.y) / before.zoom
    await wheel(page, kind, 1, mac)
    await afterWheel(page, before.transform)
    const after = await view(page)
    const was = before
    before = after
    if (Math.abs(after.zoom - was.zoom) < 1e-6) break
    for (const axis of ['x', 'y'] as const) {
      if (!free(after, axis) || !free(was, axis)) continue
      const at = axis === 'x' ? bx * after.zoom + after.x : by * after.zoom + after.y
      expect(Math.abs(at - (axis === 'x' ? px : py)), `${kind} at ${fx},${fy} on ${axis}, zoom ${after.zoom}`).toBeLessThanOrEqual(1)
      checked++
    }
  }
  if (key) await page.keyboard.up(key)
  expect(checked, 'axes checked').toBeGreaterThanOrEqual(2)
}

test.describe('at 200 percent browser zoom', () => {
  // 200 percent is half the window in CSS pixels, with twice the density.
  // A synthetic wheel at that density reports half the `wheelDeltaY` of a real notch, so only a wheel whose kind does not depend
  // on it, the pinch, is driven here. The notch is driven in a window of the same size below.
  test.use({ viewport: SMALL, deviceScaleFactor: 2 })
  test('pinch zoom keeps the point under the pointer at 0.7,0.6', ({ page }) => holdsPointer(page, 'pinch', [0.7, 0.6]))
})

test.describe('in a small window', () => {
  test.use({ viewport: SMALL })
  test('notch zoom keeps the point under the pointer at 0.3,0.4', ({ page }) => holdsPointer(page, 'notch', [0.3, 0.4]))
})

test.describe('with a mouse that has one wheel', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('Shift and the wheel move the map right, and only sideways', async ({ page }) => {
    await open(page, 'e2e/fixtures/sixteen-parts.board.json')
    const box = await mapBox(page)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    const before = await view(page)
    await page.keyboard.down('Shift')
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 120)
    await settleMap(page, 250, 3000)
    // A Mac turns the wheel sideways itself while Shift is held.
    const first = await view(page)
    await page.mouse.wheel(120, 0)
    await page.keyboard.up('Shift')
    await settleMap(page, 250, 3000)
    const after = await view(page)
    expect(before.x - first.x).toBeGreaterThan(100)
    expect(first.x - after.x).toBeGreaterThan(30)
    expect(after.y).toBeCloseTo(before.y, 1)
    expect(after.zoom).toBeCloseTo(before.zoom, 6)
  })

  for (const tool of ['select', 'pen'] as const)
    test(`the middle button drags the map from anywhere, with the ${tool} tool`, async ({ page }) => {
      await open(page, 'e2e/fixtures/refund-approval.board.json')
      if (tool === 'pen') await page.keyboard.press('p')
      for (const on of ['.react-flow__node-card', '[data-group-name]', '[data-label]', '.react-flow__pane']) {
        const spot = await page.evaluate((selector) => {
          for (const el of document.querySelectorAll(selector)) {
            const r = el.getBoundingClientRect()
            if (r.width > 0 && getComputedStyle(el).visibility !== 'hidden')
              return { x: r.x + Math.min(r.width / 2, 200), y: r.y + Math.min(r.height / 2, 200) }
          }
        }, on)
        expect(spot, on).toBeDefined()
        const before = await view(page)
        await page.mouse.move(spot!.x, spot!.y)
        await page.mouse.down({ button: 'middle' })
        await page.mouse.move(spot!.x + 70, spot!.y + 50, { steps: 4 })
        await page.mouse.up({ button: 'middle' })
        const after = await view(page)
        expect(Math.abs(after.x - before.x - 70), `${on} across`).toBeLessThanOrEqual(1)
        expect(Math.abs(after.y - before.y - 50), `${on} down`).toBeLessThanOrEqual(1)
      }
      await expect(page.locator('[data-mark]')).toHaveCount(0)
    })
})
