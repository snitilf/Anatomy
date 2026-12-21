/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Page, TestInfo } from '@playwright/test'
import { nextFrame, open, settleMap } from './helpers.ts'

/** The room kept around the content, in screen pixels (`FIT_ROOM`). */
const ROOM = 32
const MAX_ZOOM = 2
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

const BOARDS = [
  {
    name: '1 part',
    file: (info: TestInfo) => partsBoard(info, 1),
    loose: false,
  },
  {
    name: '6 parts',
    file: (info: TestInfo) => partsBoard(info, 6),
    loose: false,
  },
  {
    name: '60 parts',
    file: async () => 'e2e/fixtures/sixty-parts.board.json',
    loose: true,
    // Every step reads every part of the board, so the big one is held at three places, as the 200 percent window is.
    places: 3,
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
    const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform)!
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
 * Waits for the view to show what a wheel event did: the transform changes, and one frame later it is drawn. At a limit it does
 * not change, and the wait ends after a quarter of a second. A busy machine needs more than one frame for it.
 */
const afterWheel = (page: Page, was: string) =>
  page.evaluate(
    (previous) =>
      new Promise<void>((resolve) => {
        const start = performance.now()
        const tick = () => {
          if (document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform !== previous) requestAnimationFrame(() => resolve())
          else if (performance.now() - start > 250) resolve()
          else requestAnimationFrame(tick)
        }
        tick()
      }),
    was,
  )

const PLACES = [
  [0.5, 0.5],
  [0.3, 0.4],
  [0.7, 0.6],
  [0.2, 0.7],
  [0.85, 0.25],
] as const

/**
 * Whether an axis of the view stands inside the content on both sides, so no limit holds the view on it. On an axis the limits
 * hold, a view is pulled back to them and the pointer is no longer the center of the zoom, by design.
 */
const free = (v: View, axis: 'x' | 'y') =>
  axis === 'x' ? v.content.left < -2 && v.content.right > v.width + 2 : v.content.top < -2 && v.content.bottom > v.height + 2

for (const board of BOARDS) {
  test.describe(board.name, () => {
    test.use({ viewport: { width: 1440, height: 900 } })

    // One test for each place of the pointer, so a slow machine has no one test that walks every place within its time.
    for (const kind of ['notch', 'pinch', 'cmd'] as const) {
      for (const [fx, fy] of PLACES.slice(0, board.places ?? PLACES.length)) {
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
          // A board that fits the map on an axis is centered there, so the pointer cannot hold on it: a board of one part has no free axis at all.
          if (board.name !== '1 part') expect(checked, 'axes checked').toBeGreaterThanOrEqual(2)
          expect(first.zoom).toBeLessThanOrEqual(1 + 1e-6)
        })
      }
    }

    test('a two-finger swipe pans and does not zoom', async ({ page }, testInfo) => {
      await open(page, await board.file(testInfo))
      const box = await mapBox(page)
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      for (let i = 0; i < 4; i++) {
        await page.mouse.wheel(0, -120)
        await nextFrame(page)
      }
      await settleMap(page, 250, 3000)
      const before = await view(page)
      expect(before.zoom).toBeGreaterThan(0)
      // Small, fractional deltas with a sideways part, as a trackpad sends them.
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(-7.5, 5.5)
        await nextFrame(page)
      }
      const after = await view(page)
      expect(after.zoom).toBeCloseTo(before.zoom, 6)
      // The view pans unless a limit holds it on both axes, as on a board of one part.
      if (board.name !== '1 part') expect(Math.abs(after.x - before.x) + Math.abs(after.y - before.y)).toBeGreaterThan(1)
      for (const key of ['x', 'y'] as const) {
        if (!free(before, key === 'x' ? 'x' : 'y') || !free(after, key === 'x' ? 'x' : 'y')) continue
        // Pointer left of the content's edge on an axis that is free: the pan is the sum of the deltas, so the view moved with the fingers.
        expect(after[key] - before[key], `moved with the fingers on ${key}`).toBeCloseTo(key === 'x' ? 12 * 7.5 : -12 * 5.5, 0)
      }
    })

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

    test('a fitted view cannot be panned by dragging the empty map', async ({ page }, testInfo) => {
      await open(page, await board.file(testInfo))
      const before = await view(page)
      const pane = await emptyMap(page)
      await dragFrom(page, pane, -300, -200)
      const after = await view(page)
      expect(after.zoom).toBeCloseTo(before.zoom, 6)
      // Free on neither axis it fits; on the axis it does not fit, it moves by no more than the margin.
      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(ROOM + 1)
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(ROOM + BOTTOM_EXTRA + 1)
    })

    test('panning by dragging the empty map stops at the edge of the board plus the margin, on every side', async ({ page }, testInfo) => {
      test.setTimeout(150_000)
      await open(page, await board.file(testInfo))
      const box = await mapBox(page)
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      for (let i = 0; i < 40; i++) {
        await page.mouse.wheel(0, -120)
        await nextFrame(page)
      }
      await settleMap(page, 250, 3000)
      const v = await view(page)
      expect(v.zoom).toBeCloseTo(MAX_ZOOM, 3)
      const sides = [
        {
          name: 'left',
          dx: 4000,
          dy: 0,
          edge: (c: View['content']) => c.left,
          want: ROOM,
        },
        {
          name: 'top',
          dx: 0,
          dy: 4000,
          edge: (c: View['content']) => c.top,
          want: ROOM,
        },
        {
          name: 'right',
          dx: -4000,
          dy: 0,
          edge: (c: View['content']) => v.width - c.right,
          want: ROOM,
        },
        {
          name: 'bottom',
          dx: 0,
          dy: -4000,
          edge: (c: View['content']) => v.height - c.bottom,
          want: ROOM + BOTTOM_EXTRA,
        },
      ]
      for (const side of sides) {
        // Drag in strokes the size of the window until the view stops.
        for (let i = 0; i < 60; i++) {
          const was = await view(page)
          await dragFrom(page, await emptyMap(page, side.dx < 0, side.dy < 0), Math.sign(side.dx) * 900, Math.sign(side.dy) * 600)
          const moved = await view(page)
          if (Math.abs(moved.x - was.x) + Math.abs(moved.y - was.y) < 0.5) break
        }
        const now = await view(page)
        const axisFits =
          side.dx !== 0 ? now.content.right - now.content.left < now.width - 2 * ROOM : now.content.bottom - now.content.top < now.height - 2 * ROOM
        const gap = side.edge(now.content)
        if (axisFits) {
          // The board is smaller than the map on this axis at this zoom: it stays centered, with at least the margin on both sides.
          expect(gap, `${side.name}: room on a board that fits`).toBeGreaterThanOrEqual(ROOM - 1)
          continue
        }
        // The edge of the board is the margin inside the edge of the map, never further. A board with the routes of the far view in its box may stand nearer.
        expect(gap, `${side.name}: never further than the margin`).toBeLessThanOrEqual(side.want + 1.5 + (board.loose ? 400 : 0))
        expect(gap, `${side.name}: not past the edge of the map`).toBeGreaterThanOrEqual(ROOM - 1.5)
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

/** Zooms in at three places of the map with one kind of wheel, and holds the point under the pointer within 1 px. */
async function holdsPointer(page: Page, kind: Kind) {
  await open(page, 'e2e/fixtures/sixteen-parts.board.json')
  const mac = await isMac(page)
  const box = await mapBox(page)
  let checked = 0
  for (const [fx, fy] of PLACES.slice(0, 3)) {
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
    await page.getByRole('button', { name: 'Fit board' }).click()
    await settleMap(page, 250, 3000)
  }
  expect(checked, 'axes checked').toBeGreaterThan(3)
}

test.describe('at 200 percent browser zoom', () => {
  // 200 percent is half the window in CSS pixels, with twice the density.
  // A synthetic wheel at that density reports half the `wheelDeltaY` of a real notch, so only the pinch and Cmd with the wheel, whose
  // kind does not depend on it, are driven here. The notch is driven in a window of the same size below.
  test.use({ viewport: SMALL, deviceScaleFactor: 2 })
  for (const kind of ['pinch', 'cmd'] as const) test(`${kind} zoom keeps the point under the pointer`, ({ page }) => holdsPointer(page, kind))
})

test.describe('in a small window', () => {
  test.use({ viewport: SMALL })
  test('notch zoom keeps the point under the pointer', ({ page }) => holdsPointer(page, 'notch'))
})
