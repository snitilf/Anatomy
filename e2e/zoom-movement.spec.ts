/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { open, settleMap, viewport } from './helpers.ts'
import { expect, test } from './test.ts'

/** The shape of the movement of the map under the zoom buttons and keys, frame by frame. */

const BOARDS = ['e2e/fixtures/sixty-parts.board.json', 'e2e/fixtures/forty-parts.board.json', 'src/examples/anatomy.board.json']
const FORTY = BOARDS[1]!
const FRAME = 16

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Zoom' })
const pane = (page: Page) => page.locator('.react-flow__pane')

// The end of each test reads the page on its own timers, so the clock runs again.
test.afterEach(async ({ page }) => {
  await page.clock.resume()
})

/** The zoom now, and how much of the map shows. */
const look = (page: Page) =>
  page.evaluate(() => {
    const view = new DOMMatrix(document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform)
    return { zoom: view.a, x: view.e, y: view.f, detail: document.querySelector('[data-detail]')!.getAttribute('data-detail')! }
  })

/** Opens a board on a clock that moves only as the test says, so each sample is one frame, on a slow machine too. */
async function openStill(page: Page, board: string) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.clock.install()
  await open(page, board)
  await settleMap(page)
  await page.clock.pauseAt(Date.now() + 60_000)
  await page.clock.runFor(500)
}

/** The next `count` frames. `before` runs ahead of the frame with its number, such as a press. */
async function frames(page: Page, count: number, before: Record<number, () => Promise<unknown>> = {}) {
  const seen = [await look(page)]
  for (let i = 0; i < count; i++) {
    await before[i]?.()
    await page.clock.runFor(FRAME)
    seen.push(await look(page))
  }
  return seen
}

/** How far each frame went, in doublings of the zoom. */
const steps = (seen: { zoom: number }[]) => seen.slice(1).map((s, i) => Math.log2(s.zoom / seen[i]!.zoom))
/** The frames that move, from the first to the last of them. */
const moving = (by: number[]) => by.slice(0, by.findLastIndex((d) => Math.abs(d) > 1e-6) + 1)

for (const board of BOARDS) {
  test(`one press of a key and of a button moves at once and slows down, to the exact zoom: ${board}`, async ({ page }) => {
    await openStill(page, board)
    await page.keyboard.press('Shift+Digit0')
    await page.clock.runFor(500)
    for (const [press, end] of [
      [() => page.keyboard.press('+'), 1.25],
      [() => bar(page).getByRole('button', { name: 'Zoom out' }).click(), 1],
    ] as const) {
      const seen = await frames(page, 30, { 0: press })
      const by = moving(steps(seen)).map(Math.abs)
      expect(by.length, 'a glide, not a jump').toBeGreaterThan(5)
      expect(by[0], 'it sets off with the first frame').toBeGreaterThan(0)
      expect(Math.max(...by), 'no frame takes a large part of the way').toBeLessThan(Math.log2(1.25) / 2)
      const top = by.indexOf(Math.max(...by))
      for (let i = top + 1; i < by.length; i++) expect(by[i], `it slows down, frame ${i}`).toBeLessThanOrEqual(by[i - 1]! + 1e-3)
      expect(seen.at(-1)!.zoom, 'the exact end').toBeCloseTo(end, 6)
    }
  })
}

test('quick presses are one movement that never stops on the way, across both changes of detail', async ({ page }) => {
  await openStill(page, FORTY)
  // The board opens fitted, from where five steps up to 100% cross both changes of detail.
  expect((await look(page)).zoom).toBeLessThan(0.33)
  const press = () => page.keyboard.press('+')
  const seen = await frames(page, 45, { 0: press, 4: press, 8: press, 12: press, 16: press })
  const by = moving(steps(seen))
  for (const [i, d] of by.entries()) {
    expect(d, `it goes on, frame ${i}`).toBeGreaterThan(0)
    expect(d, `no jump, frame ${i}`).toBeLessThan(0.2)
  }
  expect(seen.at(-1)!.zoom, 'five steps further, exactly').toBeCloseTo(1, 6)
  expect(seen.map((s) => s.detail).filter((d, i, all) => d !== all[i - 1])).toEqual(['far', 'title', 'full'])
})

test('plus and then minus turns round without a jump', async ({ page }) => {
  await openStill(page, FORTY)
  await page.keyboard.press('Shift+Digit0')
  await page.clock.runFor(500)
  const seen = await frames(page, 40, { 0: () => page.keyboard.press('+'), 1: () => page.keyboard.press('-') })
  const by = moving(steps(seen))
  expect(by[1], 'it keeps its speed for a moment').toBeGreaterThan(0)
  const turn = by.findIndex((d) => d < 0)
  expect(turn).toBeGreaterThan(1)
  for (const [i, d] of by.entries()) {
    expect(i < turn ? d >= 0 : d <= 0, `it turns once, frame ${i}`).toBe(true)
    expect(Math.abs(d), `no jump, frame ${i}`).toBeLessThan(Math.log2(1.25) / 2)
  }
  expect(seen.at(-1)!.zoom).toBeCloseTo(1, 6)
})

test('a held key moves at an even speed across both changes of detail, and stops when let go', async ({ page }) => {
  await openStill(page, FORTY)
  // The board opens fitted, from where five steps up to 100% cross both changes of detail.
  expect((await look(page)).zoom).toBeLessThan(0.33)
  // Each further `down` of a key that is down is one of its repeats.
  const repeat = () => page.keyboard.down('+')
  const held = await frames(page, 60, Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i * 2, repeat])))
  const by = steps(held).slice(20)
  const even = by.reduce((sum, d) => sum + d, 0) / by.length
  expect(even).toBeGreaterThan(0.01)
  for (const [i, d] of by.entries()) expect(Math.abs(d - even), `an even speed, frame ${i + 20}`).toBeLessThan(even * 0.1)
  expect(held.at(-1)!.zoom, 'past 75%').toBeGreaterThan(0.75)
  const after = await frames(page, 30, { 0: () => page.keyboard.up('+') })
  const rest = steps(after)
  expect(Math.log2(after.at(-1)!.zoom / after[0]!.zoom), 'a short slow down').toBeLessThan(0.1)
  expect(rest.slice(-10).every((d) => d === 0)).toBe(true)
})

test('a held key ends exactly at the largest zoom, and at the fit of the whole board', async ({ page }) => {
  await openStill(page, FORTY)
  const fitted = await look(page)
  for (const [key, end] of [
    ['+', 2],
    ['-', fitted.zoom],
  ] as const) {
    const seen = await frames(page, 260, Object.fromEntries(Array.from({ length: 130 }, (_, i) => [i * 2, () => page.keyboard.down(key)])))
    await page.keyboard.up(key)
    const by = moving(steps(seen)).map(Math.abs)
    expect(Math.max(...by), 'no jump').toBeLessThan(0.25)
    expect(seen.at(-1)!.zoom).toBeCloseTo(end, 6)
  }
  const back = await look(page)
  expect(back.x).toBeCloseTo(fitted.x, 0)
  expect(back.y).toBeCloseTo(fitted.y, 0)
})

test('the fit that Space starts glides to the same view as the fit button', async ({ page }) => {
  await openStill(page, FORTY)
  const fitted = await look(page)
  await page.keyboard.press('Shift+Digit0')
  await page.clock.runFor(500)
  const seen = await frames(page, 40, { 0: () => page.keyboard.press('Space') })
  const by = moving(steps(seen))
  expect(by.length).toBeGreaterThan(5)
  for (const [i, d] of by.entries()) expect(d, `one way, frame ${i}`).toBeLessThanOrEqual(0)
  const end = seen.at(-1)!
  expect(end.zoom).toBeCloseTo(fitted.zoom, 6)
  expect(end.x).toBeCloseTo(fitted.x, 0)
  expect(end.y).toBeCloseTo(fitted.y, 0)
})

test('a press on the map, a drag and a wheel turn take over from where the map is', async ({ page }) => {
  await openStill(page, FORTY)
  await page.keyboard.press('Shift+Digit0')
  await page.clock.runFor(500)
  const box = (await pane(page).boundingBox())!
  await page.mouse.move(box.x + 8, box.y + 8)

  await page.keyboard.press('+')
  await page.clock.runFor(FRAME * 3)
  await page.mouse.down()
  const pressed = await viewport(page)
  await page.clock.runFor(FRAME * 10)
  expect(await viewport(page), 'a press holds the map').toBe(pressed)
  await page.mouse.move(box.x + 48, box.y + 38, { steps: 4 })
  await page.clock.runFor(FRAME)
  await page.mouse.up()
  const dragged = await look(page)
  await page.clock.runFor(FRAME * 10)
  expect(await look(page), 'the drag keeps the map').toEqual(dragged)
  expect(dragged.zoom).toBeLessThan(1.25)

  await page.keyboard.press('+')
  await page.clock.runFor(FRAME * 2)
  const before = (await look(page)).zoom
  await page.mouse.wheel(0, 100)
  const seen = await frames(page, 30)
  expect(seen.at(-1)!.zoom, 'the wheel leads now').toBeLessThan(before)
})

test('with reduced motion a key and Space are there at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openStill(page, FORTY)
  const fitted = await look(page)
  await page.keyboard.press('Shift+Digit0')
  await page.keyboard.press('+')
  await page.clock.runFor(FRAME)
  expect((await look(page)).zoom).toBeCloseTo(1.25, 6)
  await page.keyboard.press('Space')
  await page.clock.runFor(FRAME)
  expect((await look(page)).zoom).toBeCloseTo(fitted.zoom, 6)
})
