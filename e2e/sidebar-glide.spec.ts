/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, play, raw, settleMap } from './helpers.ts'

/* The map moves with the sidebar: one movement, frame by frame, to where the view would be if nothing moved at all. */

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const CARDS = raw(REFUND)
  .components.slice(0, 3)
  .map(({ id }) => id)

/** What one painted frame shows: where three cards and the panel stand, and where the map ends. */
interface Frame {
  cards: number[]
  panel: number
  right: number
  width: number
}

type Filming = Window & { film?: { frames: Frame[]; on: boolean } }

/** Where the cards and the panel stand now. */
const look = (page: Page) =>
  page.evaluate((ids) => ids.map((id) => document.querySelector(`.react-flow__node-card[data-id="${id}"]`)!.getBoundingClientRect().x), CARDS)

/** Every frame that is painted while `act` runs and until the map rests. */
async function film(page: Page, act: () => Promise<void>): Promise<Frame[]> {
  await page.evaluate((ids) => {
    const film = { frames: [] as Frame[], on: true }
    ;(window as Filming).film = film
    // The first frame is filmed before anything happens.
    let started: () => void
    const first = new Promise<void>((resolve) => (started = resolve))
    const read = () => {
      const map = document.querySelector('.react-flow')!.getBoundingClientRect()
      // The panel on its way in has the name of the sidebar, and the picture of one on its way out has not.
      const panel = document.querySelector('main aside#sidebar') ?? document.querySelector('main aside')
      film.frames.push({
        cards: ids.map((id) => document.querySelector(`.react-flow__node-card[data-id="${id}"]`)!.getBoundingClientRect().x),
        panel: panel ? panel.getBoundingClientRect().x : window.innerWidth,
        right: map.right,
        width: map.width,
      })
      started()
      if (film.on) requestAnimationFrame(later)
    }
    // Read once the frame's own callbacks have run, so what is read is what is painted.
    const later = () => setTimeout(read, 0)
    requestAnimationFrame(later)
    return first
  }, CARDS)
  await act()
  await settleMap(page, 300)
  return page.evaluate(() => {
    const film = (window as Filming).film!
    film.on = false
    return film.frames
  })
}

const toggle = (page: Page) => () => page.getByRole('button', { name: /^(Show|Hide) sidebar$/ }).click()

/** The cards go one way, in step with the panel, the map is laid out again once, and no strip shows beside the panel. */
function expectOneMovement(frames: Frame[], what: string) {
  const first = frames[0]!
  const last = frames.at(-1)!
  const way = (from: number, to: number, at: number) => (at - from) / (to - from)
  for (const [i, frame] of frames.entries()) {
    const panel = way(first.panel, last.panel, frame.panel)
    for (const [card, x] of frame.cards.entries()) {
      const [from, to] = [first.cards[card]!, last.cards[card]!]
      if (Math.abs(to - from) < 8) continue
      const done = way(from, to, x)
      expect(Math.abs(done - panel), `${what}, frame ${i}: the panel has gone ${panel.toFixed(2)} of its way, a card ${done.toFixed(2)}`).toBeLessThan(0.3)
      if (i > 0) expect((x - frames[i - 1]!.cards[card]!) * Math.sign(to - from), `${what}, frame ${i}: a card turns back`).toBeGreaterThan(-0.5)
    }
    expect(frame.panel, `${what}, frame ${i}: an empty strip beside the panel`).toBeLessThan(frame.right + 0.5)
  }
  expect(new Set(frames.map((f) => Math.round(f.width))).size, `${what}: the map takes a new width once`).toBe(2)
  expect(
    first.cards.some((x, card) => Math.abs(last.cards[card]! - x) >= 8),
    `${what}: the cards move`,
  ).toBe(true)
}

/** Where the cards stand with the sidebar closed and open again, when nothing may move. */
async function still(page: Page, setUp: () => Promise<void>) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(page, REFUND)
  await setUp()
  const ends: number[][] = []
  for (let i = 0; i < 2; i++) {
    await toggle(page)()
    await settleMap(page, 300)
    ends.push(await look(page))
  }
  return ends
}

const near = (got: number[], want: number[], what: string) => {
  for (const [i, x] of got.entries()) expect(Math.abs(x - want[i]!), what).toBeLessThan(1)
}

for (const [name, setUp] of [
  ['on the fitted map', async () => {}],
  [
    'on a step of a walkthrough',
    async (page: Page) => {
      const scenario = raw(REFUND).scenarios[0]!
      const bar = await play(page, scenario.title)
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText(`Step 2 of ${scenario.steps.length}`)).toBeVisible()
      await settleMap(page, 300)
    },
  ],
] as const) {
  test(`the map moves with the sidebar ${name}, and ends where it would with no motion`, async ({ browser, page }) => {
    const without = await (await browser.newContext()).newPage()
    const ends = await still(without, () => setUp(without))
    await without.context().close()

    await open(page, REFUND)
    await setUp(page)
    for (const [i, what] of ['closing', 'opening'].entries()) {
      expectOneMovement(await film(page, toggle(page)), what)
      near(await look(page), ends[i]!, `${what} ends where it would with no motion`)
    }
  })
}

test('the map and the sidebar move together on a slow machine', async ({ page }) => {
  await open(page, REFUND)
  // A sixth of the speed, so the frame in which the panel comes or goes is a long one.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setCPUThrottlingRate', { rate: 6 })
  for (const what of ['closing', 'opening']) expectOneMovement(await film(page, toggle(page)), what)
})

// As on a busy machine: the page changes while a frame is being drawn, so the new size of the map is reported in that frame.
for (const [name, press] of [
  ['while a frame is drawn', false],
  // The press changes the page too, so parts of the app measure the map while the panel is still changing.
  ['while a frame is drawn, with the press in the same change', true],
] as const) {
  test(`the map and the sidebar move together when the panel goes ${name}`, async ({ page }) => {
    await open(page, REFUND)
    const inFrame = () =>
      page.getByRole('button', { name: /^(Show|Hide) sidebar$/ }).evaluate(
        (button: HTMLElement, press) =>
          new Promise<void>((done) =>
            requestAnimationFrame(() => {
              if (press) button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
              button.click()
              done()
            }),
          ),
        press,
      )
    for (const what of ['closing', 'opening']) expectOneMovement(await film(page, inFrame), what)
  })
}

test('a sidebar that turns round on its way takes the map back with it', async ({ page }) => {
  await open(page, REFUND)
  const before = await look(page)
  const frames = await film(page, async () => {
    await toggle(page)()
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 60)))
    await toggle(page)()
  })
  near(await look(page), before, 'back where it was')
  for (const [i, frame] of frames.entries()) expect(frame.panel, `frame ${i}: an empty strip beside the panel`).toBeLessThan(frame.right + 0.5)
})

test('after a key the sidebar and the map are there at once', async ({ page }) => {
  await open(page, REFUND)
  const frames = await film(page, () => page.keyboard.press(']'))
  const moved = frames.findIndex((f) => f.width !== frames[0]!.width)
  expect(moved).toBeGreaterThanOrEqual(0)
  // The frame after the map takes its width has the view in its end place.
  near(frames[moved + 1]!.cards, frames.at(-1)!.cards, 'at once')
})
