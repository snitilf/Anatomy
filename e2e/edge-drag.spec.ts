/// <reference lib="dom" />
/**
 * A part, a box or the end of an arrow that is held near the edge of the map takes the map with it. The speed, and the
 * wait after a press near an edge, are unit tests (`src/canvas/edgePan.test.ts`), so nothing here depends on the clock.
 */
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { expect, test } from './test.ts'
import { cardCenter, dragLine, nextFrame, open, settleMap, viewport, walkStart } from './helpers.ts'

test.use({ viewport: { width: 1440, height: 900 } })

const BOARDS = ['e2e/fixtures/sixteen-parts.board.json', 'e2e/fixtures/url-shortener.board.json']
const REFUND = 'e2e/fixtures/refund-approval.board.json'

type Point = { x: number; y: number }

/** The view of the map: how far it is moved, in screen pixels, and its zoom. */
async function view(page: Page) {
  const [x = 0, y = 0, zoom = 1] = (await viewport(page)).match(/-?[\d.]+/g)?.map(Number) ?? []
  return { x, y, zoom }
}

const mapOf = async (page: Page) => (await page.locator('.react-flow').boundingBox())!

/** Where a card is on the board, whatever the view. */
const onBoard = async (page: Page, id: string): Promise<Point> => {
  const at = await page.locator(`.react-flow__node-card[data-id="${id}"]`).evaluate((el) => (el as HTMLElement).style.transform)
  const [x = 0, y = 0] = at.match(/-?[\d.]+/g)!.map(Number)
  return { x, y }
}

const onScreen = async (page: Page, id: string): Promise<Point> => (await page.locator(`.react-flow__node-card[data-id="${id}"]`).boundingBox())!

/** Where the pointer is from a place, such as the corner of the card in hand. */
const from = (pointer: Point, at: Point): Point => ({ x: pointer.x - at.x, y: pointer.y - at.y })

/** Picks up at `press` and holds the pointer just inside the right edge of the map. */
async function holdAtRightEdge(page: Page, press: Point, held?: () => Promise<Point>) {
  const map = await mapOf(page)
  const to = { x: map.x + map.width - 3, y: press.y }
  const start = await held?.()
  await page.mouse.move(press.x, press.y)
  await page.mouse.down()
  // A short first move picks the thing up, and the second takes it along.
  await page.mouse.move(press.x + 8, press.y)
  await page.mouse.move(press.x + 16, press.y)
  // Where the pointer is on the thing in hand.
  let grip = { x: 0, y: 0 }
  if (held && start) {
    await expect.poll(async () => (await held()).x - start.x, 'picked up').toBeGreaterThan(4)
    grip = from({ x: press.x + 16, y: press.y }, await held())
  }
  await page.mouse.move(to.x, to.y, { steps: 6 })
  return { to, grip }
}

/** Waits until the map has gone this far to the left of where it was. */
const gone = (page: Page, since: number, by: number) => expect.poll(async () => since - (await view(page)).x, 'the map moved along').toBeGreaterThan(by)

/** Waits until the map stands still for a run of frames, which it does not while it moves along. */
const stopped = (page: Page) =>
  expect
    .poll(
      async () => {
        const was = await view(page)
        for (let frame = 0; frame < 5; frame++) await nextFrame(page)
        return (await view(page)).x - was.x
      },
      { message: 'the map stopped', timeout: 8000 },
    )
    .toBe(0)

/** Takes a part, or a box by its name, over the right edge: Escape first, then a drop outside the first view, then undo. */
async function overTheEdge(page: Page, pick: () => Promise<Point>, card: string) {
  const [first, home, map] = [await view(page), await onBoard(page, card), await mapOf(page)]
  const press = await pick()
  const held = () => onScreen(page, card)

  await holdAtRightEdge(page, press)
  await gone(page, first.x, 100)
  await page.keyboard.press('Escape')
  await expect.poll(() => view(page), 'Escape puts the view back').toEqual(first)
  expect(await onBoard(page, card)).toEqual(home)
  await nextFrame(page)
  expect(await view(page), 'the map stays').toEqual(first)
  await page.mouse.up()

  const { to, grip } = await holdAtRightEdge(page, press, held)
  await gone(page, first.x, 250)
  // The map stops where the room around the board ends.
  await stopped(page)
  const now = from(to, await held())
  // A part may line up with another one a few pixels away.
  expect(Math.abs(now.x - grip.x), 'still under the pointer, across').toBeLessThan(12)
  expect(Math.abs(now.y - grip.y), 'and down').toBeLessThan(12)
  await page.mouse.up()
  await settleMap(page)
  expect((await onBoard(page, card)).x, 'it landed outside the first view').toBeGreaterThan((map.width - first.x) / first.zoom)

  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(() => onBoard(page, card), 'one undo').toEqual(home)
}

/** The part furthest to the right that is well clear of the edge: nothing past it keeps it from landing there. */
const rightmost = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const cards = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((node) => {
      const r = node.getBoundingClientRect()
      return { node, id: node.dataset.id!, x: r.x + r.width / 2, y: r.y + r.height / 2 }
    })
    const free = cards.filter((c) => c.x < map.right - 60 && c.node.contains(document.elementFromPoint(c.x, c.y)))
    const { id, x, y } = free.sort((a, b) => b.x - a.x)[0]!
    return { id, x, y }
  })

for (const board of BOARDS) {
  const name = board.split('/').pop()!.replace('.board.json', '')

  test(`a part held at the edge takes the map along: ${name}`, async ({ page }) => {
    await open(page, board)
    const spot = await rightmost(page)
    await overTheEdge(page, async () => spot, spot.id)
  })

  test(`a box held at the edge takes the map along: ${name}`, async ({ page }) => {
    await open(page, board)
    const group = page.locator('[data-group-name]').first()
    const id = await group.getAttribute('data-group-name')
    const text = JSON.parse(readFileSync(board, 'utf8')) as { components: { id: string; group?: string }[] }
    const card = text.components.find((c) => c.group === id)!.id
    await overTheEdge(
      page,
      async () => {
        const r = (await group.boundingBox())!
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      },
      card,
    )
  })
}

test('the end of an arrow held at the edge takes the map along, drawn or moved', async ({ page }) => {
  await open(page, REFUND)
  const [a, b] = [(await cardCenter(page, 'refund-request'))!, (await cardCenter(page, 'payout-ledger'))!]
  const first = await view(page)

  // A new arrow, put back half way.
  await page.keyboard.press('a')
  await holdAtRightEdge(page, a)
  await gone(page, first.x, 100)
  await page.keyboard.press('Escape')
  await expect.poll(() => view(page)).toEqual(first)
  await page.mouse.up()
  await expect(page.locator('[data-mark]')).toHaveCount(0)

  await dragLine(page, a, b)
  await page.keyboard.press('v')
  const tip = () =>
    page
      .locator('[data-end="to"] circle')
      .first()
      .evaluate((el) => {
        const r = el.getBoundingClientRect()
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      })
  const { to } = await holdAtRightEdge(page, await tip())
  await gone(page, first.x, 250)
  await stopped(page)
  expect(Math.abs((await tip()).x - to.x), 'the end is under the pointer').toBeLessThan(2)
  await page.mouse.up()
  await settleMap(page)
  const end = await tip()
  const [map, now] = [await mapOf(page), await view(page)]
  expect((end.x - map.x - now.x) / now.zoom, 'it landed outside the first view').toBeGreaterThan((map.width - first.x) / first.zoom)
})

test('a part beside the walkthrough bar is dragged at its height, and the map stays', async ({ page }) => {
  await page.clock.install()
  await open(page, 'src/examples/how-an-llm-works.board.json')
  await (await walkStart(page.getByRole('complementary', { name: 'Sidebar' }))).click()
  const player = page.getByRole('region', { name: /^Walkthrough:/ })
  await player.getByRole('button', { name: /^Next/ }).click()
  await expect(player.getByText(/^Step 2 of/)).toBeVisible()
  await settleMap(page, 400)
  const bar = (await player.boundingBox())!
  const press = (await cardCenter(page, 'attention'))!
  expect(press.x + 40, 'beside the bar').toBeLessThan(bar.x)
  expect(press.y, 'and level with it').toBeGreaterThan(bar.y)
  const first = await view(page)

  // The page's clock stands still but where it is run, so the time that the part is held is the same on every machine.
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await page.mouse.move(press.x, press.y)
  await page.mouse.down()
  await page.mouse.move(press.x + 8, press.y)
  await page.mouse.move(press.x + 40, press.y)
  await page.clock.runFor(1500)
  expect(await view(page)).toEqual(first)
  // The map still moves along at its own edge below, on the same clock.
  await page.mouse.move(press.x + 40, page.viewportSize()!.height - 2)
  await page.clock.runFor(500)
  expect((await view(page)).y).toBeLessThan(first.y - 100)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.clock.resume()
})
