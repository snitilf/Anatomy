/// <reference lib="dom" />
/**
 * Mid width (below 1100 px): the sidebar is a drawer over the right of the map, closed on first view.
 * The map keeps the whole panel, so opening and closing the drawer never moves it.
 */
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { drawerRested, nextFrame, open, settleMap, viewport, walkStart } from './helpers.ts'

/** The hub board: one part with a line to almost every other part, and a far view at these sizes. */
const HARNESS = 'e2e/fixtures/agent-loop-hub.board.json'
const CLAUDE = 'src/examples/claude-code-harness.board.json'
const ENDS = Object.fromEntries(
  (JSON.parse(readFileSync(HARNESS, 'utf8')) as { relationships: { id: string; from: string; to: string }[] }).relationships.map((r) => [r.id, [r.from, r.to]]),
) as Record<string, string[]>
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'
const WINDOWS = [
  { width: 1024, height: 768, panel: 1024 },
  { width: 900, height: 700, panel: 900 },
] as const

const drawer = (page: Page) => page.locator('aside[data-drawer]')
const toggle = (page: Page) => page.getByRole('button', { name: /^(Show|Hide) sidebar$/ })
const card = (page: Page, id: string) => page.locator(`.react-flow__node-card[data-id="${id}"]`)
const mapBox = (page: Page) =>
  page.locator('.react-flow').evaluate((el) => {
    const r = el.getBoundingClientRect()
    return { left: r.left, right: r.right, width: r.width, height: r.height }
  })
/** The cards that are not whole between the left of the map and this line, such as the left edge of the drawer. */
const cardsOutside = (page: Page, edge: number) =>
  page.evaluate((edge) => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    return [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')]
      .filter((n) => {
        const r = n.getBoundingClientRect()
        return r.left < map.left - 0.5 || r.right > edge + 0.5
      })
      .map((n) => n.dataset.id)
  }, edge)
/** How far the cards reach to the left and to the right, on screen. */
const cardSpread = (page: Page) =>
  page.evaluate(() => {
    const rects = [...document.querySelectorAll('.react-flow__node-card')].map((n) => n.getBoundingClientRect())
    return { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)) }
  })
/** Waits until the view has not moved for three frames: Fit board and Zoom to selection glide, and only a step marks its glide. */
async function viewStill(page: Page) {
  let last = await viewport(page)
  for (let same = 0; same < 3;) {
    await nextFrame(page)
    const now = await viewport(page)
    same = now === last ? same + 1 : 0
    last = now
  }
}
/** The pan and zoom of a viewport transform. */
const viewOf = (transform: string) => {
  const [x = 0, y = 0, zoom = 0] = (transform.match(/-?[\d.]+(e-?\d+)?/g) ?? []).map(Number)
  return { x, y, zoom }
}
/** The drawer is at rest: a pointer open takes 200 ms to slide in. */
const rested = (page: Page) => drawerRested(page)
/** A point on the empty map, left of the drawer. Scanning from the right gives a point with room to drag to the left. */
const emptyPoint = (page: Page, from: 'left' | 'right' = 'left') =>
  page.evaluate((from) => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const side = document.querySelector('aside[data-drawer]')?.getBoundingClientRect()
    const edge = side && side.width > 0 ? side.left : map.right
    const xs: number[] = []
    for (let x = map.left + 100; x < edge - 20; x += 20) xs.push(x)
    if (from === 'right') xs.reverse()
    for (let y = map.top + 60; y < map.bottom - 120; y += 20) {
      for (const x of xs) if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
    }
    return undefined
  }, from)

for (const win of WINDOWS) {
  test.describe(`${win.width}x${win.height}`, () => {
    test.use({ viewport: { width: win.width, height: win.height } })

    test('opens closed with the whole panel for the map, and the toggle opens it without moving the map', async ({ page }) => {
      await open(page, HARNESS)
      await expect(drawer(page)).toBeHidden()
      expect((await mapBox(page)).width).toBe(win.panel)
      await expect(page.locator('[data-detail]').first()).not.toHaveAttribute('data-detail', 'far')

      const before = { box: await mapBox(page), view: await viewport(page) }
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      const box = await drawer(page).boundingBox()
      expect(box?.width).toBe(320)
      expect(Math.round((box?.x ?? 0) + (box?.width ?? 0))).toBe(Math.round(before.box.right))
      await expect(page.getByRole('button', { name: 'Hide sidebar' })).toHaveAttribute('aria-pressed', 'true')
      await expect(drawer(page).locator('h2').first()).toBeFocused()
      expect(await mapBox(page)).toEqual(before.box)
      expect(await viewport(page)).toBe(before.view)
    })

    test('selecting a part opens the drawer on it and moves the part clear of it', async ({ page }) => {
      await open(page, HARNESS)
      await card(page, 'context-window').click()
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page).locator('h2').first()).toHaveText('Context and memory files')
      await expect
        .poll(async () => {
          const c = await card(page, 'context-window').boundingBox()
          const d = await drawer(page).boundingBox()
          return c && d ? Math.round(d.x - (c.x + c.width)) >= 0 : false
        })
        .toBe(true)

      // Another card switches the drawer to it and leaves it open.
      await card(page, 'tools').click()
      await expect(drawer(page).locator('h2').first()).toHaveText('Tools')
      await expect(drawer(page)).toBeVisible()
    })

    test('after a part is moved clear of the drawer, dragging the map moves it by the drag and does not jump back', async ({ page }) => {
      await open(page, HARNESS)
      await card(page, 'context-window').click()
      await expect(drawer(page)).toBeVisible()
      await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
      await rested(page)
      const right = async () => {
        const c = (await card(page, 'context-window').boundingBox())!
        return c.x + c.width
      }
      const before = await right()
      const at = await emptyPoint(page)
      if (!at) throw new Error('no empty point on the map')
      await page.mouse.move(at.x, at.y)
      await page.mouse.down()
      // The part stands as far left of the drawer as the limits take the board (its edge 32 px clear of the drawer), so the drag goes the other way.
      await page.mouse.move(at.x + 20, at.y, { steps: 4 })
      await page.mouse.move(at.x + 40, at.y, { steps: 4 })
      await page.mouse.up()
      await expect(drawer(page)).toBeVisible()
      expect(Math.abs((await right()) - before - 40)).toBeLessThan(3)
    })

    test('picking a card up to drag it does not open the drawer or move the map', async ({ page }) => {
      await open(page, HARNESS)
      const from = (await card(page, 'context-window').boundingBox())!
      const view = await viewport(page)
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      // The card follows the hand from the first move that starts the drag, so a small first move loses little of the distance.
      await page.mouse.move(from.x + from.width / 2 - 2, from.y + from.height / 2)
      await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2, { steps: 4 })
      await page.mouse.move(from.x + from.width / 2 - 40, from.y + from.height / 2, { steps: 4 })
      await expect(drawer(page)).toBeHidden()
      // A busy machine draws the card some frames behind the pointer: it is let go when it has caught up.
      await settleMap(page, 100, 1000)
      await page.mouse.up()
      await expect(drawer(page)).toBeHidden()
      expect(await viewport(page)).toBe(view)
      const to = (await card(page, 'context-window').boundingBox())!
      // The card lands within a step of the pointer. A drop 60 px away sits where the group would touch the next group, and then
      // a free place a step further is the nearest, so the drag is shorter.
      expect(Math.abs(from.x - to.x - 40)).toBeLessThan(12)
    })

    test('a press that moves a few pixels on a card still counts as a click and opens the drawer', async ({ page }) => {
      await open(page, HARNESS)
      const c = (await card(page, 'agent-loop').boundingBox())!
      await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2)
      await page.mouse.down()
      await page.mouse.move(c.x + c.width / 2 + 3, c.y + c.height / 2, { steps: 2 })
      await page.mouse.up()
      await expect(drawer(page)).toBeVisible()
    })

    test('starting a walkthrough from the drawer closes it, so no step is framed under it', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await (await walkStart(drawer(page), 'Fix a failing test')).click()
      await expect(page.getByRole('region', { name: 'Walkthrough: Fix a failing test' })).toBeVisible()
      await expect(drawer(page)).toBeHidden()
      // Ending the walkthrough does not leave focus on the page: the Play button is out of reach, so focus goes to the map.
      await page.keyboard.press('Escape')
      await expect(page.getByRole('region', { name: 'Walkthrough: Fix a failing test' })).toBeHidden()
      await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true)
    })

    test('the Overview starts with the drawer shut, the toggle opens it over the page, and the toggle closes it', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
      await expect(page.getByTestId('overview')).toBeVisible()
      await expect(drawer(page)).toBeHidden()
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page)).not.toHaveAttribute('inert')
      await drawerRested(page)
      // The page keeps the whole panel, and the drawer floats over its right edge.
      const [pageBox, drawerBox] = await Promise.all([page.getByTestId('overview').boundingBox(), drawer(page).boundingBox()])
      expect(pageBox!.x + pageBox!.width).toBeGreaterThan(drawerBox!.x + 1)
      await toggle(page).click()
      await expect(drawer(page)).toBeHidden()
      await expect(drawer(page)).toHaveAttribute('inert')
    })

    test('Escape closes the drawer over the Overview and gives focus back to the page', async ({ page }) => {
      await open(page, HARNESS)
      await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
      await expect(page.getByTestId('overview')).toBeVisible()
      await page.keyboard.press(']')
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      await expect(drawer(page).getByRole('heading', { level: 2 })).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(drawer(page)).toBeHidden()
      await expect(page.getByTestId('overview')).toBeFocused()
    })

    test('on the Overview a click opens the row in place and leaves the drawer shut, Details opens the drawer, the row keys leave it alone, and Escape closes it before it closes the row', async ({
      page,
    }) => {
      await open(page, HARNESS)
      await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
      const overview = page.getByTestId('overview')
      await expect(overview).toBeVisible()
      await expect(drawer(page)).toBeHidden()
      const rows = overview.locator('[data-row^="part:"]')
      const picked = rows.nth(1)
      const name = ((await picked.locator('[data-name]').innerText()) ?? '').trim()
      await picked.click()
      await expect(picked).toHaveAttribute('aria-expanded', 'true')
      // Under 1100px a pick never opens the drawer: the row shows its own panel. Details opens the drawer.
      await expect(drawer(page)).toBeHidden()
      await overview
        .locator('[data-detail]')
        .getByRole('button', { name: /^Details/ })
        .click()
      await expect(drawer(page)).toBeVisible()
      // The row beside the drawer is still on screen.
      const [rowBox, drawerBox] = await Promise.all([picked.boundingBox(), drawer(page).boundingBox()])
      expect(rowBox!.x).toBeLessThan(drawerBox!.x)
      await expect(overview.getByText(name, { exact: true }).first()).toBeVisible()
      // J moves focus and leaves the open row and the open drawer alone.
      await picked.focus()
      await page.keyboard.press('j')
      await expect(rows.nth(2)).toBeFocused()
      await expect(picked).toHaveAttribute('aria-expanded', 'true')
      await expect(drawer(page)).toBeVisible()
      // Escape closes the drawer first and keeps the row.
      await page.keyboard.press('Escape')
      await expect(drawer(page)).toBeHidden()
      await expect(picked).toHaveAttribute('aria-expanded', 'true')
      // With the drawer shut, K and J never open it.
      await page.keyboard.press('k')
      await page.keyboard.press('j')
      await expect(drawer(page)).toBeHidden()
      // The second Escape closes the row.
      await page.keyboard.press('Escape')
      await expect(overview.locator('[data-row][data-picked="true"]')).toHaveCount(0)
    })

    test('Escape closes the drawer and keeps the part, then clears it, and focus goes back to the toggle', async ({ page }) => {
      await open(page, HARNESS)
      await card(page, 'you').click()
      await expect(drawer(page)).toBeVisible()
      const selected = page.locator('.react-flow__node-card[data-id="you"] [data-selected], .react-flow__node-card[data-id="you"][data-selected]')
      await expect(selected.first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(drawer(page)).toBeHidden()
      await expect(selected.first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(selected).toHaveCount(0)

      // Opened from the toggle, it gives focus back to the toggle.
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(drawer(page)).toBeHidden()
      await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeFocused()
    })

    test('a click on the empty map closes the drawer', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      const at = await emptyPoint(page)
      if (!at) throw new Error('no empty point on the map')
      await page.mouse.click(at.x, at.y)
      await expect(drawer(page)).toBeHidden()
    })

    for (const [name, file] of [
      ['harness', HARNESS],
      ['claude code', CLAUDE],
      ['sixty parts', SIXTY],
    ] as const) {
      test(`with the drawer open, no control sits under it (${name})`, async ({ page }) => {
        await open(page, file)
        await toggle(page).click()
        await rested(page)
        const clashes = await page.evaluate(() => {
          const rect = (el: Element) => el.getBoundingClientRect()
          const hit = (a: DOMRect, b: DOMRect) =>
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
          const side = rect(document.querySelector('aside[data-drawer]')!)
          const shown = (el: Element) => !el.closest('.react-flow__viewport') && rect(el).width > 0 && getComputedStyle(el).visibility !== 'hidden'
          const floating = [...document.querySelectorAll('[role="toolbar"], [data-testid="hidden-detail"], [role="note"], [data-notices] > *')].filter(shown)
          const out: string[] = []
          floating.forEach((el, i) => {
            const name = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.getAttribute('role') ?? el.tagName
            if (hit(rect(el), side)) out.push(`${name} is under the drawer`)
            floating.slice(i + 1).forEach((other) => {
              if (!el.contains(other) && !other.contains(el) && hit(rect(el), rect(other)))
                out.push(`${name} overlaps ${other.getAttribute('data-testid') ?? other.getAttribute('role')}`)
            })
          })
          return out
        })
        expect(clashes).toEqual([])
      })
    }

    for (const [name, file] of [
      ['harness', HARNESS],
      ['claude code', CLAUDE],
      ['sixty parts', SIXTY],
    ] as const) {
      test(`with the drawer open, Fit board fits the whole board left of it, and closing the drawer leaves the view (${name})`, async ({ page }) => {
        await open(page, file)
        await toggle(page).click()
        await expect(drawer(page)).toBeVisible()
        await rested(page)
        const before = await viewport(page)
        await page.getByRole('button', { name: 'Fit board' }).click()
        // Part of the board was under the drawer, so the fit moves the camera.
        await expect.poll(() => viewport(page)).not.toBe(before)
        await viewStill(page)
        const edge = (await drawer(page).boundingBox())!.x
        expect(await cardsOutside(page, edge)).toEqual([])
        // The board is centered in the part the drawer leaves, not under it. The fit centers the whole content, group areas and
        // the far view's lines with the cards, so the cards alone may sit a few pixels off the middle.
        const spread = await cardSpread(page)
        const map = await mapBox(page)
        expect(Math.abs(spread.left - map.left - (edge - spread.right))).toBeLessThan(8)
        // Closing the drawer never moves the camera (D227).
        const fitted = await viewport(page)
        await toggle(page).click()
        await expect(drawer(page)).toBeHidden()
        await rested(page)
        expect(await viewport(page)).toBe(fitted)
      })
    }

    test('a walkthrough started with the drawer open closes it first, and frames its first step in the whole map', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      await page.keyboard.press('ControlOrMeta+k')
      const menu = page.getByRole('dialog', { name: 'Command menu' })
      await menu.getByRole('combobox').fill('Play Fix a failing test')
      await page.keyboard.press('Enter')
      await expect(page.getByRole('region', { name: 'Walkthrough: Fix a failing test' })).toBeVisible()
      await expect(drawer(page)).toBeHidden()
      await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
      await viewStill(page)
      // Framed beside a drawer that then closed, the parts would sit left of the middle, with the drawer's width empty at the right.
      const spread = await cardSpread(page)
      const map = await mapBox(page)
      expect(Math.abs(spread.left - map.left - (map.right - spread.right))).toBeLessThan(8)
    })

    test('a walkthrough played from the drawer after Fit board plays centred in the whole map once the drawer has closed', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      await page.getByRole('button', { name: 'Fit board' }).click()
      await viewStill(page)
      await (await walkStart(drawer(page), 'Fix a failing test')).click()
      await expect(page.getByRole('region', { name: 'Walkthrough: Fix a failing test' })).toBeVisible()
      await expect(drawer(page)).toBeHidden()
      await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
      await viewStill(page)
      // A fit made beside the drawer left the board at the left, with the drawer's width empty at the right.
      const spread = await cardSpread(page)
      const map = await mapBox(page)
      expect(Math.abs(spread.left - map.left - (map.right - spread.right))).toBeLessThan(8)
    })

    test('after a fit beside the drawer and closing it, the wheel zooms around the pointer and a swipe pans without a zoom', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      await page.getByRole('button', { name: 'Fit board' }).click()
      await viewStill(page)
      await toggle(page).click()
      await expect(drawer(page)).toBeHidden()
      await rested(page)
      const map = await mapBox(page)
      const top = await page.locator('.react-flow').evaluate((el) => el.getBoundingClientRect().top)
      const pointer = { x: map.left + 300, y: top + 300 }
      await page.mouse.move(pointer.x, pointer.y)
      // The fit beside the drawer is below the lowest zoom of the whole map. A notch in zooms one step around the pointer,
      // not to a fit of the whole map. Across, the point under the pointer stays; up and down, a board shorter than the map
      // is kept in its middle.
      const fitted = viewOf(await viewport(page))
      await page.mouse.wheel(0, -100)
      await expect.poll(async () => viewOf(await viewport(page)).zoom).toBeGreaterThan(fitted.zoom)
      await viewStill(page)
      const zoomed = viewOf(await viewport(page))
      expect(zoomed.zoom).toBeGreaterThan(fitted.zoom)
      expect(zoomed.zoom).toBeLessThan(fitted.zoom * 1.21)
      const at = (pointer.x - map.left - fitted.x) / fitted.zoom
      expect(Math.abs(at * zoomed.zoom + zoomed.x - (pointer.x - map.left))).toBeLessThan(1)
      // A swipe pans: the zoom and the detail level stay.
      const level = await page.locator('[data-detail]').first().getAttribute('data-detail')
      await page.mouse.wheel(20, 0)
      await expect.poll(async () => viewOf(await viewport(page)).x).toBeLessThan(zoomed.x)
      await viewStill(page)
      const panned = viewOf(await viewport(page))
      expect(panned.zoom).toBe(zoomed.zoom)
      expect(panned.y).toBe(zoomed.y)
      expect(await page.locator('[data-detail]').first().getAttribute('data-detail')).toBe(level)
    })

    test('with the drawer open, Zoom to selection frames the part left of it', async ({ page }) => {
      await open(page, HARNESS)
      // The part furthest to the right, which a frame on the whole map would center under the drawer.
      const id = await page.evaluate(() => {
        let best = { id: '', right: -Infinity }
        for (const n of document.querySelectorAll<HTMLElement>('.react-flow__node-card')) {
          const r = n.getBoundingClientRect()
          if (r.right > best.right) best = { id: n.dataset.id ?? '', right: r.right }
        }
        return best.id
      })
      await card(page, id).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      await page.keyboard.press('Shift+Digit2')
      await viewStill(page)
      await expect
        .poll(async () => {
          const c = (await card(page, id).boundingBox())!
          const d = (await drawer(page).boundingBox())!
          const map = await mapBox(page)
          // Whole, left of the drawer, and in the middle of the room it leaves, or as near the middle as the limits let it: the board's right
          // edge (the part is the rightmost) stands 32 px clear of the drawer and no nearer.
          const edge = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.react-flow__node')].map((n) => n.getBoundingClientRect().right)))
          const centered = Math.abs(c.x + c.width / 2 - (map.left + d.x) / 2) < 2
          return c.x >= map.left && c.x + c.width <= d.x && (centered || Math.abs(d.x - edge - 32) < 2)
        })
        .toBe(true)
    })

    test('] opens and closes without motion, and a click on the toggle moves it', async ({ page }) => {
      await open(page, HARNESS)
      await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
      await page.keyboard.press(']')
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page)).toHaveAttribute('data-instant')
      await expect(drawer(page)).toHaveCSS('transition-duration', '0s')
      await page.keyboard.press(']')
      await expect(drawer(page)).toBeHidden()
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page)).not.toHaveAttribute('data-instant')
    })

    test('with reduced motion the open drawer does not move into place', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page)).toHaveCSS('transform', 'none')
      await expect(drawer(page)).toHaveCSS('opacity', '1')
    })

    test('the zoom buttons keep the middle of the uncovered rectangle still with the drawer open', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      const [map, side] = await Promise.all([mapBox(page), drawer(page).boundingBox()])
      const middleX = (side!.x - map.left) / 2
      /** The point of the map that a zoom step leaves where it is, worked out from the two views. */
      const fixedPoint = (a: ReturnType<typeof viewOf>, b: ReturnType<typeof viewOf>) => {
        const ratio = b.zoom / a.zoom
        return { x: (b.x - ratio * a.x) / (1 - ratio), y: (b.y - ratio * a.y) / (1 - ratio) }
      }
      /** Whether the board is wider (or taller) than the map on both sides of an axis. On an axis where it is not, the limits center it, and no point stays. */
      const spans = () =>
        page.evaluate(() => {
          const m = document.querySelector('.react-flow')!.getBoundingClientRect()
          const r = [...document.querySelectorAll('.react-flow__node')].map((n) => n.getBoundingClientRect())
          return {
            x: Math.min(...r.map((b) => b.left)) < m.left - 2 && Math.max(...r.map((b) => b.right)) > m.right + 2,
            y: Math.min(...r.map((b) => b.top)) < m.top - 2 && Math.max(...r.map((b) => b.bottom)) > m.bottom + 2,
          }
        })
      // In to a zoom where the board is larger than the map on both axes, then a step in, a step out, and a step in.
      while (!(await spans()).x || !(await spans()).y) {
        await page.getByRole('button', { name: /zoom in/i }).click()
        await viewStill(page)
      }
      const points: { x: number; y: number }[] = []
      for (const name of [/zoom out/i, /zoom in/i, /zoom in/i]) {
        const before = viewOf(await viewport(page))
        const wasSpans = await spans()
        await page.getByRole('button', { name }).click()
        await viewStill(page)
        const after = viewOf(await viewport(page))
        const nowSpans = await spans()
        expect(Math.abs(after.zoom - before.zoom)).toBeGreaterThan(0.01)
        // A step out can reach the limits, which hold the view; only a step the limits do not touch keeps the point.
        if (wasSpans.x && wasSpans.y && nowSpans.x && nowSpans.y) points.push(fixedPoint(before, after))
      }
      expect(points.length).toBeGreaterThan(0)
      for (const point of points) {
        expect(Math.abs(point.x - middleX)).toBeLessThan(1)
        expect(Math.abs(point.y - points[0]!.y)).toBeLessThan(1)
      }
      // The keys do the same.
      const before = viewOf(await viewport(page))
      await page.keyboard.press('=')
      await viewStill(page)
      const after = viewOf(await viewport(page))
      expect(after.zoom).toBeGreaterThan(before.zoom)
      expect(Math.abs(fixedPoint(before, after).x - middleX)).toBeLessThan(1)
    })

    /**
     * Where the drawer starts, and where a connection's label and its two end cards are, on screen. `whole` is the span of the
     * three. A span fits when it is narrower than the area left of the drawer by the 32px margin at both sides.
     */
    const spanOf = (page: Page, edge?: string) =>
      page.evaluate(
        ([edge, ends]) => {
          const label = (
            edge ? document.querySelector<HTMLElement>(`[data-label][data-edge="${edge}"]`) : document.querySelector<HTMLElement>('[data-label][data-selected]')
          )!
          const id = label.dataset.edge!
          const rects = [label, ...(ends[id] ?? []).map((c) => document.querySelector<HTMLElement>(`.react-flow__node-card[data-id="${c}"]`)!)].map((el) =>
            el.getBoundingClientRect(),
          )
          const map = document.querySelector('.react-flow')!.getBoundingClientRect()
          const drawer = document.querySelector('aside[data-drawer]')!.getBoundingClientRect().left
          const whole = { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)) }
          return {
            edge: id,
            right: label.getBoundingClientRect().right,
            whole,
            drawer,
            fits: whole.right - whole.left <= drawer - map.left - 64 + 0.5,
            startsAt: map.left,
          }
        },
        [edge, ENDS] as const,
      )
    const selectedLabel = (page: Page) => spanOf(page)

    // One connection of Tools that fits left of the drawer ends under it. Every one of Agent loop that fits is already clear.
    for (const { id, moves } of [
      { id: 'tools', moves: true },
      { id: 'agent-loop', moves: false },
    ]) {
      test(`a connection of ${id} chosen from the list ends clear of the drawer, and one already clear does not move the map`, async ({ page }) => {
        await open(page, HARNESS)
        let kept = 0
        let wholeMoved = 0
        if (await drawer(page).isVisible()) {
          await toggle(page).click()
          await rested(page)
        }
        await page.getByRole('button', { name: 'Fit board' }).click()
        await viewStill(page)
        await card(page, id).click()
        await expect(drawer(page)).toBeVisible()
        await rested(page)
        const rows = drawer(page).getByRole('region', { name: 'Connections' }).locator('li')
        const count = await rows.count()
        expect(count).toBeGreaterThan(0)
        for (let i = 0; i < count; i++) {
          // Every row starts from the same view: the whole board fitted with the drawer shut, then the part clicked, which
          // opens the drawer over the right of the map. The part was on screen when it was clicked, whatever the rows panned.
          if (i > 0) {
            await toggle(page).click()
            await rested(page)
            await page.getByRole('button', { name: 'Fit board' }).click()
            await viewStill(page)
            await card(page, id).click()
            await rested(page)
          }
          await viewStill(page)
          // Where every label is now, and where the drawer starts, read once.
          const before = Object.fromEntries(
            await Promise.all(Object.keys(ENDS).map(async (edge) => [edge, await spanOf(page, edge).catch(() => undefined)] as const)),
          )
          const view = await viewport(page)
          // Every other row by key, which moves the map at once, with no glide.
          const byKey = i % 2 === 1
          const row = rows.nth(i).getByRole('button').nth(1)
          if (byKey) {
            await row.focus()
            await page.keyboard.press('Enter')
          } else await row.click()
          await expect(page.locator('[data-label][data-selected]')).toHaveCount(1)
          await nextFrame(page)
          const first = await viewport(page)
          await viewStill(page)
          if (byKey) expect(await viewport(page)).toBe(first)
          const after = await selectedLabel(page)
          const was = before[after.edge]!
          // The label and both end cards clear the drawer when they fit left of it, and otherwise the label does, 32px from it.
          const clear = was.fits ? was.whole.right <= was.drawer + 0.5 : was.right <= was.drawer + 0.5
          if (clear) {
            expect(await viewport(page)).toBe(view)
            expect(after.right).toBeLessThanOrEqual(after.drawer + 0.5)
            kept++
          } else {
            // Panned, never zoomed, just far enough to leave the fit margin before the drawer.
            expect(viewOf(await viewport(page)).zoom).toBe(viewOf(view).zoom)
            if (was.fits) {
              expect(after.whole.right).toBeLessThanOrEqual(after.drawer + 0.5)
              expect(Math.abs(after.whole.right - (after.drawer - 32))).toBeLessThan(1)
              expect(after.whole.left).toBeGreaterThanOrEqual(after.startsAt + 32 - 1)
              wholeMoved++
            } else expect(Math.abs(after.right - (after.drawer - 32))).toBeLessThan(1)
          }
        }
        expect(wholeMoved > 0).toBe(moves)
        expect(kept).toBeGreaterThan(0)
      })
    }

    test('a line clicked where it shows, with its label under the drawer, pans the label clear', async ({ page }) => {
      await open(page, HARNESS)
      await card(page, 'tools').click()
      await rested(page)
      await viewStill(page)
      // Drag the map right until a label runs under the drawer while a long stretch of its line still shows left of it, whatever the layout put there.
      // The map stops panning a little past its content, so when no label can be brought there at this zoom, the view zooms in a step, which gives it more room.
      let spot: { edge: string; x: number; y: number } | undefined
      for (let attempt = 0; attempt < 3 && !spot; attempt++) {
        if (attempt > 0) {
          await page.keyboard.press('ControlOrMeta+Equal')
          await rested(page)
          await viewStill(page)
        }
        const shift = await page.evaluate(() => {
          const left = document.querySelector('aside[data-drawer]')!.getBoundingClientRect().left
          const labels = [...document.querySelectorAll<HTMLElement>('[data-label][data-edge]')].map((l) => {
            const path = document.querySelector<SVGPathElement>(`g[data-edge="${l.dataset.edge}"] .react-flow__edge-path`)!
            const toScreen = path.getScreenCTM()!
            let from = Infinity
            for (let at = 0; at <= path.getTotalLength(); at += 4) from = Math.min(from, path.getPointAtLength(at).matrixTransform(toScreen).x)
            return { right: l.getBoundingClientRect().right, from }
          })
          // A line that starts at least 120px left of the end of its label keeps a stretch in view once the label is 24px under the drawer.
          const usable = labels.filter((l) => l.right - l.from >= 120)
          if (usable.some((l) => l.right > left && l.from < left - 80)) return 0
          const right = Math.max(...usable.filter((l) => l.right <= left).map((l) => l.right))
          return Number.isFinite(right) ? Math.ceil(left - right) + 24 : 0
        })
        if (shift > 0) {
          const at = await emptyPoint(page, 'left')
          if (!at) throw new Error('no empty point on the map')
          await page.mouse.move(at.x, at.y)
          await page.mouse.down()
          await page.mouse.move(at.x + shift / 2, at.y, { steps: 4 })
          await page.mouse.move(at.x + shift, at.y, { steps: 4 })
          await page.mouse.up()
          await expect(drawer(page)).toBeVisible()
          await viewStill(page)
        }
        // A point on a line whose label lies under the drawer, on the part of the line that shows.
        spot = await page.evaluate(() => {
          const left = document.querySelector('aside[data-drawer]')!.getBoundingClientRect().left
          for (const label of document.querySelectorAll<HTMLElement>('[data-label][data-edge]')) {
            if (label.getBoundingClientRect().right <= left) continue
            const path = document.querySelector<SVGPathElement>(`g[data-edge="${label.dataset.edge}"] .react-flow__edge-path`)
            if (!path) continue
            const toScreen = path.getScreenCTM()!
            for (let at = 0; at <= path.getTotalLength(); at += 4) {
              const p = path.getPointAtLength(at).matrixTransform(toScreen)
              if (p.x > left - 40 || p.x < 20) continue
              if (document.elementFromPoint(p.x, p.y)?.closest(`g[data-edge="${label.dataset.edge}"]`)) return { edge: label.dataset.edge!, x: p.x, y: p.y }
            }
          }
          return undefined
        })
      }
      expect(spot).toBeDefined()
      const view = viewOf(await viewport(page))
      await page.mouse.click(spot!.x, spot!.y)
      await viewStill(page)
      const after = await selectedLabel(page)
      expect(after.edge).toBe(spot!.edge)
      // The label and both end cards clear the drawer when they fit left of it, and otherwise the label does, 32px from it.
      if (after.fits) {
        expect(after.whole.right).toBeLessThanOrEqual(after.drawer + 0.5)
        expect(after.whole.left).toBeGreaterThanOrEqual(after.startsAt + 32 - 1)
      } else expect(Math.abs(after.right - (after.drawer - 32))).toBeLessThan(1)
      expect(viewOf(await viewport(page)).zoom).toBe(view.zoom)
    })
  })
}

test('crossing a breakpoint: the docked sidebar comes back as it was, and a narrow window starts with the drawer closed', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await open(page, HARNESS)
  await toggle(page).click()
  await expect(drawer(page)).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.locator('aside[data-testid="inspector"]')).toBeVisible()
  await expect(page.locator('aside[data-testid="inspector"]')).not.toHaveAttribute('data-drawer')
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(drawer(page)).toBeHidden()
  await expect.poll(async () => (await mapBox(page)).width).toBe(1024)
})
