/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { open, settleMap } from './helpers.ts'

/** The least of a card or group that a drag leaves in view, across and down, in screen pixels (`KEEP_IN_VIEW`). */
const KEEP = 160
/** The boards that differ in how far they spread: one part, a few, many, a far view, and a hub. */
const BOARDS = [
  'e2e/fixtures/one-part.board.json',
  'e2e/fixtures/six-parts.board.json',
  'e2e/fixtures/sixty-parts.board.json',
  'e2e/fixtures/forty-parts.board.json',
  'e2e/fixtures/agent-loop-hub.board.json',
]
/** A narrow desktop window and a wide one. */
const SIZES = [
  { width: 1211, height: 800 },
  { width: 1920, height: 1080 },
]
/** Every side and corner of the map, as the way a drag goes. */
const WAYS = [
  ['left', -1, 0],
  ['right', 1, 0],
  ['up', 0, -1],
  ['down', 0, 1],
  ['up and left', -1, -1],
  ['up and right', 1, -1],
  ['down and left', -1, 1],
  ['down and right', 1, 1],
] as const

const transform = (page: Page) =>
  page.evaluate(() => {
    const m = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\) scale\(([\d.]+)\)/.exec(
      document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform,
    )!
    return { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) }
  })

/** A place on the empty map to press, as far back from where the drag goes as there is one. */
const emptyPlace = (page: Page, dx: number, dy: number) =>
  page.evaluate(
    ([dx, dy]) => {
      const box = document.querySelector('.react-flow__pane')!.getBoundingClientRect()
      const places: { x: number; y: number }[] = []
      for (let x = box.left + 12; x < box.right - 12; x += 19) for (let y = box.top + 72; y < box.bottom - 130; y += 19) places.push({ x, y })
      places.sort((a, b) => a.x * dx + a.y * dy - (b.x * dx + b.y * dy))
      return places.find((p) => document.elementFromPoint(p.x, p.y)?.classList.contains('react-flow__pane'))
    },
    [dx, dy] as const,
  )

/** Drags the empty map this way with the main button until it goes no further. */
async function dragToLimit(page: Page, dx: number, dy: number) {
  for (let i = 0; i < 12; i++) {
    const from = await emptyPlace(page, dx, dy)
    expect(from, 'an empty place on the map').toBeDefined()
    const was = await transform(page)
    await page.mouse.move(from!.x, from!.y)
    await page.mouse.down()
    await page.mouse.move(from!.x + dx * 1200, from!.y + dy * 800, { steps: 8 })
    await page.mouse.up()
    const now = await transform(page)
    if (Math.abs(now.x - was.x) + Math.abs(now.y - was.y) < 0.5) return
  }
  throw new Error('the map never came to a limit')
}

/**
 * How much of the card or group that shows most is in the free part of the map: 1 for all that has to show, less for less. A card
 * in a group does not count for itself: whole, it can be a strip of a few pixels at the edge of the map.
 */
const shows = (page: Page) =>
  page.evaluate((keep) => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const under = [...document.querySelectorAll('.react-flow [role="toolbar"]')].map((el) => el.getBoundingClientRect().top)
    const over = [...document.querySelectorAll('[data-notices] > *')].map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0)
    const free = { left: map.left, right: map.right, top: Math.max(map.top, ...over.map((r) => r.bottom)), bottom: Math.min(map.bottom, ...under) }
    const boxes = (selector: string) => [...document.querySelectorAll(selector)].map((el) => el.getBoundingClientRect())
    const groups = boxes('.react-flow__node-group-area')
    const inGroup = (r: DOMRect) => groups.some((g) => r.left >= g.left - 1 && r.right <= g.right + 1 && r.top >= g.top - 1 && r.bottom <= g.bottom + 1)
    const parts = [...groups, ...boxes('.react-flow__node-card').filter((r) => !inGroup(r))]
    return Math.max(
      ...parts.map((r) => {
        const across = Math.min(r.right, free.right) - Math.max(r.left, free.left)
        const down = Math.min(r.bottom, free.bottom) - Math.max(r.top, free.top)
        return Math.min(across / Math.min(keep, r.width), down / Math.min(keep, r.height))
      }),
    )
  }, KEEP)

for (const file of BOARDS)
  for (const size of SIZES)
    test(`every limit of a drag leaves a card or group in sight: ${file.replace(/^.*\/|\.board\.json$/g, '')} at ${size.width}`, async ({ page }) => {
      await page.setViewportSize(size)
      await open(page, file)
      const least: Record<string, number> = {}
      for (const [name, dx, dy] of WAYS) {
        await page.keyboard.press('Shift+Digit1')
        await settleMap(page)
        await dragToLimit(page, dx, dy)
        least[name] = await shows(page)
      }
      // A pixel or so for rounding, on the smallest card.
      expect(Object.entries(least).filter(([, part]) => part < 0.97)).toEqual([])
    })

for (const file of ['e2e/fixtures/anatomy.board.json', 'e2e/fixtures/sixty-parts.board.json'])
  test(`a drag along the limits never jumps, and has the map in hand again when it comes back: ${file.replace(/^.*\/|\.board\.json$/g, '')}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, file)
    const from = (await emptyPlace(page, 0, 0))!
    const start = await transform(page)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    // Out past the limit, once around the board, and back. Each step is a few pixels, as a hand moves.
    const film = await page.evaluate(async ({ x, y }) => {
      const view = () => {
        const m = /translate\((-?[\d.e-]+)px, (-?[\d.e-]+)px\)/.exec(document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform)!
        return [Number(m[1]), Number(m[2])] as const
      }
      const stops = [
        [-1300, 0],
        [-1300, -900],
        [1300, -900],
        [1300, 900],
        [-1300, 900],
        [-1300, 0],
        [0, 0],
      ] as const
      let at = [0, 0] as readonly [number, number]
      let was = view()
      let most = 0
      for (const to of stops) {
        const steps = Math.ceil(Math.hypot(to[0] - at[0], to[1] - at[1]) / 10)
        for (let i = 1; i <= steps; i++) {
          const init = { clientX: x + at[0] + ((to[0] - at[0]) * i) / steps, clientY: y + at[1] + ((to[1] - at[1]) * i) / steps, buttons: 1, bubbles: true }
          document.dispatchEvent(new PointerEvent('pointermove', { ...init, pointerId: 1, pointerType: 'mouse', isPrimary: true }))
          document.dispatchEvent(new MouseEvent('mousemove', { ...init, view: window }))
          await new Promise((r) => setTimeout(r, 0))
          const now = view()
          most = Math.max(most, Math.hypot(now[0] - was[0], now[1] - was[1]))
          was = now
        }
        at = to
      }
      return { most }
    }, from)
    await page.mouse.up()
    // A map that catches up goes at twice the speed of the pointer on each axis, and a corner of the limits can turn it aside.
    expect(film.most, 'the furthest that a step of 10 px moved the map').toBeLessThanOrEqual(40)
    const end = await transform(page)
    expect(Math.abs(end.x - start.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(end.y - start.y)).toBeLessThanOrEqual(1)
  })

for (const [side, direction] of [
  ['left', 1],
  ['right', -1],
] as const)
  test(`Shift and the wheel leave a card or group in sight too, to the ${side} of a map that is dragged up`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, 'e2e/fixtures/sixty-parts.board.json')
    await dragToLimit(page, 0, -1)
    const was = await transform(page)
    const box = (await page.locator('.react-flow').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.down('Shift')
    for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 120 * direction)
    await page.keyboard.up('Shift')
    await settleMap(page, 250, 3000)
    expect(Math.abs((await transform(page)).x - was.x)).toBeGreaterThan(100)
    expect(await shows(page)).toBeGreaterThan(0.97)
  })

test.describe('with a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } })

  test('two fingers that take the board off the map bring it back when they let go, and one finger drags it to the limit', async ({ page }) => {
    await open(page, 'e2e/fixtures/six-parts.board.json')
    const touch = await page.context().newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number }[]) =>
      touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ ...p, id })) })
    const from = (await emptyPlace(page, -1, -1))!
    const start = await transform(page)
    const two = (dx: number, dy: number) => [
      { x: from.x + dx, y: from.y + dy },
      { x: from.x + dx - 40, y: from.y + dy - 40 },
    ]
    await send('touchStart', two(0, 0).slice(0, 1))
    await send('touchStart', two(0, 0))
    for (let i = 1; i <= 10; i++) await send('touchMove', two(-90 * i, -60 * i))
    await send('touchEnd', [])
    await settleMap(page, 250, 3000)
    const pinched = await transform(page)
    expect(pinched.x).toBeLessThan(start.x - 200)
    // The whole box of the board holds a zoom: 160 px of it.
    const sight = await page.evaluate(() => {
      const map = document.querySelector('.react-flow')!.getBoundingClientRect()
      const all = [...document.querySelectorAll('.react-flow__node')].map((el) => el.getBoundingClientRect())
      return [Math.max(...all.map((r) => r.right)) - map.left, Math.max(...all.map((r) => r.bottom)) - map.top]
    })
    for (const side of sight) expect(side).toBeGreaterThan(158)

    await page.keyboard.press('Shift+Digit1')
    await settleMap(page)
    await send('touchStart', [from])
    for (let i = 1; i <= 20; i++) await send('touchMove', [{ x: from.x - 45 * i, y: from.y - 30 * i }])
    await send('touchEnd', [])
    await settleMap(page)
    expect((await transform(page)).x).toBeLessThan(start.x - 200)
    expect(await shows(page)).toBeGreaterThan(0.97)
  })
})
