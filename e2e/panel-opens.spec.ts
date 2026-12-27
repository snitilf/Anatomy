/// <reference lib="dom" />
/**
 * The panel opens by itself for a click or a drawing, at both widths. The map keeps its place, unless the panel would hide
 * what was chosen: then it moves sideways, just far enough. Escape, a click on the empty map or Space closes it again.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  dragLine,
  dragMap,
  drawCircle,
  drawerRested,
  expectShifted,
  grabbable,
  openStandInFolder,
  places,
  pressSpace,
  settleMap,
  viewport,
  walkStart,
} from './helpers.ts'

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const REFUND = 'e2e/fixtures/refund-approval.board.json'
/** Opens in the far view at these sizes, where the lines of two groups are one bundle. */
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'
const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]

type Point = { x: number; y: number }

const panel = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const mapOf = async (page: Page) => (await page.locator('.react-flow').boundingBox())!
const boxOf = async (of: Locator) => (await of.boundingBox())!
const middleOf = async (of: Locator) => {
  const b = await boxOf(of)
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const toolBar = (page: Page) => page.getByRole('toolbar', { name: 'Whiteboard tools' })

/** Opens a board in a browser where the user has closed the panel, so that only a click or a drawing shows it. */
async function openClosed(page: Page, board: string, size = SIZES[0]!) {
  await page.setViewportSize(size)
  await page.addInitScript(() => {
    if (localStorage.getItem('anatomy:sidebar') === null) localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, groups: {} }))
  })
  await openStandInFolder(page, board)
}

/** The panel has come or gone, and the map stands still for longer than it takes to answer a new size. */
async function rested(page: Page) {
  await drawerRested(page)
  await settleMap(page, 300)
}

/** Moves the map so that the thing ends a little left of the right edge of the map, where the panel comes. */
async function toRightEdge(page: Page, thing: Locator) {
  const map = await mapOf(page)
  const box = await boxOf(thing)
  await dragMap(page, map.x + map.width - 60 - (box.x + box.width), 0)
  await settleMap(page)
}

async function fitted(page: Page) {
  await page.keyboard.press('Shift+1')
  await rested(page)
}

/** A click with a tool, `v` for Select or `h` for the Hand, where the fit puts the thing or near the right edge of the map. */
type Click = readonly [tool: 'v' | 'h', near: boolean]

// What a tool does with a press does not depend on the width of the window. So each tool is crossed with each place at the
// wide size, and the narrow size takes each tool and each place once.
const CLICKS: readonly (readonly Click[])[] = [
  [
    ['v', false],
    ['v', true],
    ['h', false],
    ['h', true],
  ],
  [
    ['v', false],
    ['h', true],
  ],
]

/** Where Fit puts every box is where they stand. */
async function expectFitted(page: Page, what: string) {
  const at = await places(page)
  await fitted(page)
  expectShifted(at, await places(page), 0, what)
}

/**
 * Clicks the thing. The panel opens, and the map moves only if the panel would lie over the thing. Escape closes it: a view
 * that was fitted is fitted again, and one that was moved by hand stays.
 */
async function clicks(page: Page, ways: readonly Click[], thing: Locator, pointOf: () => Promise<Point> = () => middleOf(thing)) {
  for (const [tool, near] of ways) {
    const what = `${tool === 'v' ? 'Select' : 'Hand'}, ${near ? 'near the right edge' : 'as fitted'}`
    await page.keyboard.press(tool)
    await fitted(page)
    if (near) await toRightEdge(page, thing)
    await expect(panel(page), what).toBeHidden()
    const before = await places(page)
    const was = await boxOf(thing)
    const at = await pointOf()
    await page.mouse.click(at.x, at.y)
    await expect(panel(page), what).toBeVisible()
    await rested(page)
    const moved = (await boxOf(thing)).x - was.x
    expectShifted(before, await places(page), moved, what)
    const edge = (await boxOf(panel(page))).x
    const box = await boxOf(thing)
    // Near the right edge the panel would lie over the thing, so the map has to move.
    if (near) expect(moved, what).toBeLessThan(0)
    if (moved !== 0) {
      expect(moved, what).toBeLessThan(0)
      expect(box.x + box.width, what).toBeLessThanOrEqual(edge)
    }
    const open = await places(page)
    await page.keyboard.press('Escape')
    await expect(panel(page), what).toBeHidden()
    await rested(page)
    if (near) expectShifted(open, await places(page), 0, `${what}, closed`)
    else await expectFitted(page, `${what}, closed`)
  }
}

for (const [index, size] of SIZES.entries()) {
  const ways = CLICKS[index]!
  test(`a click on a card or a line opens the panel at ${size.width} wide, and no box moves but to stay in sight`, async ({ page }) => {
    await openClosed(page, REFUND, size)
    await clicks(page, ways, page.locator('.react-flow__node-card[data-id="refund-request"]'))
    const label = page.locator('[data-label]').filter({ hasText: 'proposes a payout' }).first()
    await clicks(page, ways, label)
  })

  test(`a click on a bundle opens the panel at ${size.width} wide, and no box moves but to stay in sight`, async ({ page }) => {
    await openClosed(page, SIXTY, size)
    // A bundle of several lines: one of a single line opens its connection at a zoom of its own.
    await clicks(page, ways, page.locator('[data-unit] button[aria-label$="Show them."]').first())
  })

  test(`a click on a circle or an arrow opens the panel at ${size.width} wide, and no box moves but to stay in sight`, async ({ page }) => {
    await openClosed(page, SHORTENER, size)
    const map = await mapOf(page)
    const at = (x: number, up: number) => ({ x: map.x + x, y: map.y + map.height - up })
    await page.keyboard.press('p')
    await drawCircle(page, at(60, 200), at(200, 110))
    await page.keyboard.press('a')
    await dragLine(page, at(260, 110), at(360, 190))
    await expect(page.locator('[data-mark]')).toHaveCount(2)
    await page.keyboard.press('v')
    const circle = page.locator('[data-mark]').nth(0)
    // The circle is taken on its line, at its left end, and the arrow in its middle.
    await clicks(page, ways, circle, async () => {
      const b = await boxOf(circle)
      return { x: b.x + 6, y: b.y + b.height / 2 }
    })
    await clicks(page, ways, page.locator('[data-mark]').nth(1))
  })
}

/**
 * Notes where the tool bar stands at every frame, in `window.bar`. Its glide plays five times slower meanwhile, so that a
 * machine that draws few frames still draws some on the way.
 */
const filmToolBar = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { bar: { x: number; y: number }[] }
    const filming = w.bar !== undefined
    w.bar = []
    if (filming) return
    const bar = document.querySelector('[role="toolbar"][aria-label="Whiteboard tools"]')!
    const look = () => {
      for (const glide of bar.getAnimations()) glide.playbackRate = 0.2
      const { x, y } = bar.getBoundingClientRect()
      w.bar.push({ x, y })
      requestAnimationFrame(look)
    }
    look()
  })
const toolBarFilm = (page: Page) => page.evaluate(() => (window as unknown as { bar: { x: number; y: number }[] }).bar)
/** The glide of the tool bar is over. */
const toolBarRested = (page: Page) =>
  page.waitForFunction(() => document.querySelector('[role="toolbar"][aria-label="Whiteboard tools"]')!.getAnimations().length === 0)

test('each drawing opens the panel on release, the focus stays on the map, and the tool bar glides over once', async ({ page }) => {
  await openClosed(page, SHORTENER)
  const map = await mapOf(page)
  const before = await places(page)
  await page.keyboard.press('p')
  await filmToolBar(page)
  const start = (await boxOf(toolBar(page))).x
  for (let i = 0; i < 4; i++) {
    const x = map.x + 60 + i * 130
    const y = map.y + map.height - 150
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 90, y - 30, { steps: 6 })
    if (i === 0) await expect(panel(page)).toBeHidden()
    await page.mouse.up()
    await expect(page.locator('[data-mark]')).toHaveCount(i + 1)
    await expect(panel(page)).toBeVisible()
    await expect(page.locator('[data-map-focus]')).toBeFocused()
    await rested(page)
    await toolBarRested(page)
  }
  expectShifted(before, (await places(page)).slice(0, before.length), 0, 'four drawings')
  const xs = (await toolBarFilm(page)).map(({ x }) => x)
  const end = (await boxOf(toolBar(page))).x
  expect(end).toBeLessThan(start - 100)
  expect(xs.every((x, i) => i === 0 || x <= xs[i - 1]! + 0.5)).toBe(true)
  expect(new Set(xs.filter((x) => x < start - 1 && x > end + 1).map(Math.round)).size).toBeGreaterThan(3)
})

// The map left of the docked panel is narrow enough here that the tool bar has to stand above the zoom bar.
test('at 1211 wide the tool bar glides up over the zoom bar and back, and does not jump there', async ({ page }) => {
  await openClosed(page, SHORTENER, { width: 1211, height: 800 })
  const card = page.locator('.react-flow__node-card').first()
  const topWhile = async (act: () => Promise<unknown>) => {
    await filmToolBar(page)
    const start = (await boxOf(toolBar(page))).y
    await act()
    await rested(page)
    await toolBarRested(page)
    const end = (await boxOf(toolBar(page))).y
    const tops = (await toolBarFilm(page)).map(({ y }) => y)
    const between = tops.filter((y) => y > Math.min(start, end) + 1 && y < Math.max(start, end) - 1)
    return { moved: end - start, steps: new Set(between.map(Math.round)).size }
  }
  const at = await middleOf(card)
  const up = await topWhile(() => page.mouse.click(at.x, at.y))
  expect(up.moved).toBeLessThan(-30)
  expect(up.steps).toBeGreaterThan(3)
  const down = await topWhile(() => page.keyboard.press('Escape'))
  expect(down.moved).toBeGreaterThan(30)
  // A key moves nothing by itself: what it starts is there on the next frame.
  expect(down.steps).toBe(0)
})

test('a press or a drag opens nothing, and a click on what is chosen already opens the panel again', async ({ page }) => {
  await openClosed(page, SHORTENER)
  const card = page.locator('.react-flow__node-card').first()
  const at = await middleOf(card)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await settleMap(page)
  await expect(panel(page)).toBeHidden()
  await page.mouse.move(at.x + 30, at.y + 10, { steps: 6 })
  await page.mouse.up()
  await rested(page)
  await expect(panel(page)).toBeHidden()

  // With the Hand the same drag moves the map, from a card or the words of a line, and opens nothing.
  await page.keyboard.press('h')
  for (const thing of [card, page.locator('[data-label]').first()]) {
    const from = await middleOf(thing)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 40, from.y + 20, { steps: 6 })
    await page.mouse.up()
    await rested(page)
    await expect(panel(page)).toBeHidden()
  }
  await page.keyboard.press('v')

  // A press that moved a few pixels is a click all the same, and the map keeps its view.
  const view = await viewport(page)
  const now = await middleOf(card)
  await page.mouse.move(now.x, now.y)
  await page.mouse.down()
  await page.mouse.move(now.x + 3, now.y, { steps: 2 })
  await page.mouse.up()
  await expect(panel(page)).toBeVisible()
  await rested(page)
  expect(await viewport(page)).toBe(view)

  const toggle = page.getByRole('button', { name: /^(Show|Hide) sidebar$/ })
  for (const thing of [card, page.locator('[data-label]').first()]) {
    const click = async () => {
      const p = await middleOf(thing)
      await page.mouse.click(p.x, p.y)
    }
    await click()
    await expect(panel(page)).toBeVisible()
    await toggle.click()
    await expect(panel(page)).toBeHidden()
    await rested(page)
    await click()
    await expect(panel(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await rested(page)
  }

  // A drawing that is dragged opens nothing.
  const map = await mapOf(page)
  await page.keyboard.press('p')
  await drawCircle(page, { x: map.x + 60, y: map.y + map.height - 200 }, { x: map.x + 200, y: map.y + map.height - 110 })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  const ring = await boxOf(page.locator('[data-mark]'))
  await page.mouse.move(ring.x + 6, ring.y + ring.height / 2)
  await page.mouse.down()
  await expect(page.locator('[data-mark]')).toHaveAttribute('data-selected', 'true')
  await expect(panel(page)).toBeHidden()
  await page.mouse.move(ring.x + 50, ring.y + ring.height / 2, { steps: 6 })
  await page.mouse.up()
  await rested(page)
  await expect(panel(page)).toBeHidden()

  // The choice of the user is still "closed" after a reload.
  await page.reload()
  await expect(card).toBeVisible()
  await expect(panel(page)).toBeHidden()
})

test('a double click near the right edge leaves the panel open on the thing', async ({ page }) => {
  await openClosed(page, REFUND)
  const card = page.locator('.react-flow__node-card[data-id="refund-request"]')
  await toRightEdge(page, card)
  const at = await middleOf(card)
  await page.mouse.dblclick(at.x, at.y, { delay: 60 })
  await rested(page)
  await expect(panel(page).getByRole('heading', { level: 2 })).toHaveText(/request/i)
  await expect(card).toHaveClass(/selected/)
})

test('the empty map and Space close it too, words that are not saved hold it, and a zoom beside it stays', async ({ page }) => {
  await openClosed(page, SHORTENER)
  const card = page.locator('.react-flow__node-card').first()
  const open = async () => {
    const p = await middleOf(card)
    await page.mouse.click(p.x, p.y)
    await expect(panel(page)).toBeVisible()
    await rested(page)
  }
  const empty = async () => {
    const map = await mapOf(page)
    await page.mouse.click(map.x + 20, map.y + map.height / 2)
  }
  await open()
  await empty()
  await expect(panel(page)).toBeHidden()

  await rested(page)
  await open()
  await page.keyboard.press(' ')
  await expect(panel(page)).toBeHidden()

  await rested(page)
  await open()
  const note = panel(page).getByRole('textbox')
  await note.fill('look at this')
  // Escape leaves the field, and then clears the choice. The panel stays for the words.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(card).not.toHaveClass(/selected/)
  await expect(panel(page)).toBeVisible()
  // The field in front has no words now, so the next one closes it. The words wait for their part.
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await rested(page)
  await open()
  await expect(note).toHaveValue('look at this')
  for (const press of [empty, () => page.keyboard.press(' ')]) {
    await note.fill('look at this')
    await press()
    await expect(panel(page)).toBeVisible()
    await rested(page)
    await open()
  }
  await note.fill('')
  await page.keyboard.press('Escape')

  // Zoomed all the way out beside the panel, a view that closing leaves below the lowest zoom of the wide map stays.
  for (let i = 0; i < 6; i++) await page.keyboard.press('-')
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await rested(page)
  const zoom = async () => (await viewport(page)).match(/scale\([^)]*\)/)![0]
  const was = await zoom()
  await dragMap(page, 60, 20)
  await settleMap(page)
  expect(await zoom()).toBe(was)
})

test('a panel that the user took stays, and its button closes it onto the fitted map', async ({ page }) => {
  await openClosed(page, REFUND)
  const card = page.locator('.react-flow__node-card[data-id="refund-request"]')
  const p = await middleOf(card)
  await page.mouse.click(p.x, p.y)
  await expect(panel(page)).toBeVisible()
  await rested(page)
  // C asks for the note field, which makes the panel the user's.
  await page.keyboard.press('c')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(card).not.toHaveClass(/selected/)
  await expect(panel(page)).toBeVisible()
  await rested(page)
  await page.getByRole('button', { name: 'Hide sidebar' }).click()
  await rested(page)
  await expectFitted(page, 'closed')
})

test('Enter on a card opens it too, and with less motion the map still keeps its place', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openClosed(page, REFUND)
  const card = page.locator('.react-flow__node-card[data-id="refund-request"]')
  const before = await places(page)
  await card.focus()
  await page.keyboard.press('Enter')
  await expect(panel(page)).toBeVisible()
  await expect(card).toBeFocused()
  await rested(page)
  expectShifted(before, await places(page), 0, 'open')
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  await rested(page)
  await expectFitted(page, 'closed')
})

test('a press during the glide stops the map where it is, so nothing moves under the pointer', async ({ page }) => {
  await openClosed(page, REFUND)
  const first = page.locator('.react-flow__node-card[data-id="refund-request"]')
  const second = page.locator('.react-flow__node-card[data-id="spending-limit"]')
  await toRightEdge(page, first)
  const view = await viewport(page)
  const p = await middleOf(first)
  await page.mouse.click(p.x, p.y)
  // The map is on its way to uncover the card.
  await page.waitForFunction((was) => document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform !== was, view, { polling: 'raf' })
  const q = await middleOf(second)
  await page.mouse.move(q.x, q.y)
  await page.mouse.down()
  const held = await viewport(page)
  await rested(page)
  expect(await viewport(page)).toBe(held)
  await page.mouse.up()
})

test('a walkthrough that comes back leaves the drawer open for words that are not saved', async ({ page }) => {
  await openClosed(page, REFUND, SIZES[1])
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  await (await walkStart(panel(page), 'Approve and pay')).click()
  const walk = page.getByRole('region', { name: 'Walkthrough: Approve and pay' })
  await expect(walk).toBeVisible()
  await expect(panel(page)).toBeHidden()
  await rested(page)
  const card = page.locator('.react-flow__node-card[data-id="refund-request"]')
  const p = await middleOf(card)
  await page.mouse.click(p.x, p.y)
  await panel(page).getByRole('textbox').fill('look at this')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(card).not.toHaveClass(/selected/)
  await rested(page)
  await expect(panel(page)).toBeVisible()
})

const toggle = (page: Page) => page.getByRole('button', { name: /^(Show|Hide) sidebar$/ })

/** The card furthest to the right of a fitted board, where the panel comes. */
async function lastCard(page: Page) {
  const id = await page.evaluate(() => {
    const right = (el: Element) => el.getBoundingClientRect().right
    return [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].sort((a, b) => right(b) - right(a))[0]!.dataset.id!
  })
  return page.locator(`.react-flow__node-card[data-id="${id}"]`)
}

async function press(page: Page, key: string) {
  await page.keyboard.press(key)
  await rested(page)
}

async function clickOn(page: Page, thing: Locator) {
  const at = await middleOf(thing)
  await page.mouse.click(at.x, at.y)
  await rested(page)
}

/** Each way that the reader closes the panel. */
const CLOSINGS: readonly (readonly [string, (page: Page) => Promise<unknown>])[] = [
  ['Escape', (page) => page.keyboard.press('Escape')],
  ['the button', (page) => toggle(page).click()],
  [']', (page) => page.keyboard.press(']')],
  [
    'a click on the empty map',
    async (page) => {
      const at = await page.evaluate(() => {
        const map = document.querySelector('.react-flow')!.getBoundingClientRect()
        for (let x = map.left + 20; x < map.right; x += 20)
          for (let y = map.top + 60; y < map.bottom - 120; y += 20) if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
        throw new Error('no empty spot on the map')
      })
      await page.mouse.click(at.x, at.y)
    },
  ],
]

async function closeBy(page: Page, close: (page: Page) => Promise<unknown>, what: string) {
  await close(page)
  await expect(panel(page), what).toBeHidden()
  await rested(page)
}

for (const board of [SHORTENER, REFUND, 'e2e/fixtures/sixteen-parts.board.json']) {
  for (const size of SIZES) {
    test(`every way to close the panel ends where Space does: ${board.split('/').pop()} at ${size.width} wide`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await openClosed(page, board, size)
      const card = await lastCard(page)
      await clickOn(page, card)
      await pressSpace(page)
      await rested(page)
      const end = await places(page)
      for (const [what, close] of CLOSINGS) {
        await clickOn(page, card)
        await closeBy(page, close, what)
        expectShifted(end, await places(page), 0, what)
      }
      // A panel that the user opened closes to the same place.
      await toggle(page).click()
      await rested(page)
      await closeBy(page, CLOSINGS[1]![1], 'opened by the user')
      expectShifted(end, await places(page), 0, 'opened by the user')
    })
  }
}

for (const size of SIZES) {
  test(`a view that the user moved stays, whichever way the panel closes, at ${size.width} wide`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openClosed(page, REFUND, size)
    const card = page.locator('.react-flow__node-card[data-id="refund-request"]')
    // By turns: a zoom before the panel opens, and a drag while it is open.
    for (const [i, [what, close]] of CLOSINGS.entries()) {
      await page.keyboard.press('Shift+1')
      if (i % 2 === 0) await press(page, '+')
      await clickOn(page, card)
      if (i % 2 === 1) await dragMap(page, -30, 20)
      await settleMap(page)
      const view = await viewport(page)
      await closeBy(page, close, what)
      expect(await viewport(page), what).toBe(view)
    }
  })
}

test('a panel that the user opens over a moved map takes it along, and back, unless the map is moved again', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openClosed(page, REFUND)
  await press(page, '+')
  const left = await viewport(page)
  await press(page, ']')
  expect(await viewport(page)).not.toBe(left)
  await press(page, ']')
  expect(await viewport(page), 'as before the panel').toBe(left)
  await press(page, ']')
  await dragMap(page, -30, 20)
  await settleMap(page)
  const moved = await viewport(page)
  await press(page, ']')
  expect(await viewport(page), 'as left').toBe(moved)
})

/** As `openClosed`, without the first-run hint, which leaves on the first press and would move the fit. */
async function openHinted(page: Page, board: string, size = SIZES[0]!) {
  await page.addInitScript(() => localStorage.setItem('anatomy:map-hint-seen', '1'))
  await openClosed(page, board, size)
}

/**
 * Stops the page's clock, which `page.clock.install` has taken, so a glide stands where `runFor` leaves it, on any machine.
 */
const standStill = async (page: Page) => page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)

test('a press on the map during the glide, on a box or beside it, still ends on the fitted board', async ({ page }) => {
  await page.clock.install()
  await openHinted(page, REFUND, SIZES[1])
  const card = await lastCard(page)
  const fit = await viewport(page)
  // A box that stays in the window all the way, and clear of the drawer.
  const other = page.locator('.react-flow__node-card[data-id="policy-check"]')
  const onTheWay = async (press: () => Promise<unknown>) => {
    await clickOn(page, card)
    const from = await viewport(page)
    await standStill(page)
    await toggle(page).click()
    await page.clock.runFor(48)
    const at = await viewport(page)
    expect(at, 'on the way').not.toBe(from)
    expect(at, 'on the way').not.toBe(fit)
    await press()
    await page.clock.resume()
    await rested(page)
  }
  await onTheWay(() => CLOSINGS[3]![1](page))
  expect(await viewport(page), 'a press beside the boxes').toBe(fit)
  await onTheWay(async () => {
    const at = await middleOf(other)
    await page.mouse.click(at.x, at.y)
  })
  await expect(panel(page)).toBeVisible()
  await closeBy(page, CLOSINGS[1]![1], 'a press on a box')
  expect(await viewport(page), 'a press on a box').toBe(fit)
})

test('a pan that follows the keys to a card is not the user moving the map', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openHinted(page, REFUND)
  const fit = await viewport(page)
  await clickOn(page, page.locator('.react-flow__node-card[data-id="refund-request"]'))
  for (let i = 0; i < 3; i++) await press(page, 'ArrowRight')
  expect(await viewport(page), 'the map followed the keys').not.toBe(fit)
  await press(page, 'Escape')
  await expect(panel(page)).toBeHidden()
  expect(await viewport(page)).toBe(fit)
})

test('a drawer closed while Space still glides beside it takes the map to the free fit in one movement', async ({ page }) => {
  await page.clock.install()
  await openHinted(page, REFUND, SIZES[1])
  const free = await viewport(page)
  await toggle(page).click()
  await rested(page)
  await pressSpace(page)
  await rested(page)
  const beside = await viewport(page)
  await press(page, '+')
  const zoomed = await viewport(page)
  await standStill(page)
  await pressSpace(page)
  await page.clock.runFor(16)
  const seen = [await viewport(page)]
  expect(seen[0], 'Space has set off').not.toBe(zoomed)
  await page.keyboard.press('Escape')
  await expect(panel(page)).toBeHidden()
  for (let frame = 0; frame < 30; frame++) {
    await page.clock.runFor(16)
    seen.push(await viewport(page))
  }
  await page.clock.resume()
  await rested(page)
  expect(await viewport(page)).toBe(free)
  const numbers = (transform: string) => transform.match(/-?[\d.]+/g)!.map(Number)
  const there = numbers(beside)
  const old = seen.filter((frame) => numbers(frame).every((n, i) => Math.abs(n - there[i]!) < (i === 2 ? 0.01 : 5)))
  expect(old, 'it never goes to the place beside the drawer').toEqual([])
})

for (const [board, width, way] of [
  [SHORTENER, 1211, -1],
  ['e2e/fixtures/sixteen-parts.board.json', 1440, 1],
] as const) {
  test(`] twice over a map dragged to its limit returns to the same view: ${board.split('/').pop()}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openHinted(page, board, { width, height: 800 })
    for (let i = 0; i < 3; i++) {
      await dragMap(page, way * (width - 200), 0)
      await settleMap(page)
    }
    const left = await viewport(page)
    for (const round of ['once', 'again']) {
      await press(page, ']')
      await press(page, ']')
      expect(await viewport(page), round).toBe(left)
    }
  })
}

for (const size of SIZES) {
  test(`] with a card in hand: the map fits once the card is dropped, at ${size.width} wide`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openHinted(page, REFUND, size)
    await clickOn(page, await lastCard(page))
    const view = await viewport(page)
    const at = await grabbable(page)
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + 24, at.y + 24, { steps: 4 })
    await press(page, ']')
    await expect(panel(page)).toBeHidden()
    expect(await viewport(page), 'nothing moves while it is held').toBe(view)
    await page.mouse.up()
    await rested(page)
    await expectFitted(page, 'dropped')
  })
}
