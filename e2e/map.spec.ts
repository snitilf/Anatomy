/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { cardTransform, grabbable, nextFrame, open, settleMap, viewport } from './helpers.ts'

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
/** An example too large to read whole on a laptop window, so it opens at the start of its flow. */
const ANATOMY = 'src/examples/anatomy.board.json'
const SIXTEEN = 'e2e/fixtures/sixteen-parts.board.json'
const FORTY = 'e2e/fixtures/forty-parts.board.json'

const zoomOf = async (page: Page) => {
  const match = /scale\(([\d.]+)\)/.exec(await viewport(page))
  return match ? Number(match[1]) : 0
}
/** Waits until the camera is at rest: the map says `data-camera="settled"` once a glide has landed. */
/** Waits for a camera glide to end. Right after a click the glide may not have started yet, so it also waits for the map to stop moving. */
const glided = async (page: Page) => {
  await expect(page.locator('.react-flow')).not.toHaveAttribute('data-camera', 'gliding')
  await settleMap(page)
}
const level = (page: Page) => page.getByRole('toolbar', { name: 'Zoom' }).getByRole('button', { name: /^Zoom \d+%/ })

interface Box {
  id: string
  left: number
  top: number
  right: number
  bottom: number
}

const cardBoxes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((n) => {
      const r = n.getBoundingClientRect()
      return { id: n.dataset.id ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom }
    }),
  )

function overlapping(boxes: readonly Box[]): string[] {
  const out: string[] = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!
      const b = boxes[j]!
      if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) out.push(`${a.id}+${b.id}`)
    }
  }
  return out
}

async function slowDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 24) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
    await nextFrame(page)
  }
}

test.describe('zoom bar', () => {
  test('steps, resets to 100%, and fits, from the buttons and the keys', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, ANATOMY)
    const bar = page.getByRole('toolbar', { name: 'Zoom' })
    const start = await zoomOf(page)
    await expect(level(page)).toHaveText(`${Math.round(start * 100)}%`)

    await bar.getByRole('button', { name: 'Zoom in' }).click()
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(start)
    await level(page).click()
    await expect.poll(() => zoomOf(page)).toBeCloseTo(1, 3)
    await expect(level(page)).toHaveText('100%')

    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('ControlOrMeta+Equal')
    await expect.poll(() => zoomOf(page)).toBeCloseTo(1.25, 3)
    await page.keyboard.press('ControlOrMeta+Minus')
    await expect.poll(() => zoomOf(page)).toBeCloseTo(1, 3)
    await page.keyboard.press('ControlOrMeta+Equal')
    await page.keyboard.press('ControlOrMeta+Digit0')
    await expect.poll(() => zoomOf(page)).toBeCloseTo(1, 3)
    // The board opens fitted whole, and zooming out as far as it goes stops at that same fit zoom.
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press('ControlOrMeta+Minus')
      await glided(page)
    }
    const whole = await zoomOf(page)
    expect(start).toBeCloseTo(whole, 2)
    expect(whole).toBeGreaterThan(0.45)
    await page.keyboard.press('ControlOrMeta+Equal')
    await glided(page)
    await page.keyboard.press('Shift+Digit1')
    await expect.poll(() => zoomOf(page)).toBeCloseTo(whole, 3)
  })

  for (const file of [SHORTENER, FORTY]) {
    test(`zooming out stops where the whole board fits: ${file}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await open(page, file)
      const dismiss = page.getByRole('button', { name: 'Dismiss' })
      if (await dismiss.count()) await dismiss.first().click()
      const out = page.getByRole('toolbar', { name: 'Zoom' }).getByRole('button', { name: 'Zoom out' })
      // Each step glides; the button can turn disabled mid-glide, so let the zoom settle before checking it again.
      for (let i = 0; i < 12 && (await out.isEnabled()); i++) {
        await out.click()
        let last = Number.NaN
        await expect
          .poll(
            async () => {
              const now = await zoomOf(page)
              const settled = now === last
              last = now
              return settled
            },
            { intervals: [60] },
          )
          .toBe(true)
      }
      await expect(out).toBeDisabled()
      // The last step glides for 160 ms. A wheel past the limit, once it lands, changes nothing.
      await glided(page)
      const min = await zoomOf(page)
      const pane = (await page.locator('.react-flow__pane').boundingBox())!
      await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2)
      await page.keyboard.down('Control')
      await page.mouse.wheel(0, 600)
      await page.keyboard.up('Control')
      await settleMap(page, 200)
      expect(await zoomOf(page)).toBeCloseTo(min, 4)
      // Every card is on screen, and the board fills most of one side of the map.
      const boxes = await cardBoxes(page)
      for (const b of boxes) {
        expect(b.left).toBeGreaterThanOrEqual(pane.x - 1)
        expect(b.right).toBeLessThanOrEqual(pane.x + pane.width + 1)
        expect(b.top).toBeGreaterThanOrEqual(pane.y - 1)
        expect(b.bottom).toBeLessThanOrEqual(pane.y + pane.height + 1)
      }
      const width = Math.max(...boxes.map((b) => b.right)) - Math.min(...boxes.map((b) => b.left))
      const height = Math.max(...boxes.map((b) => b.bottom)) - Math.min(...boxes.map((b) => b.top))
      expect(Math.max(width / pane.width, height / pane.height)).toBeGreaterThan(0.6)
    })
  }

  test('the line key opens from the button beside the zoom bar', async ({ page }) => {
    await open(page, SHORTENER)
    await page.getByRole('button', { name: 'Line key' }).click()
    const key = page.getByRole('dialog', { name: 'Line key' })
    await expect(key).toContainText('Stores or reads data')
    // One row for each way a line is drawn and the proposal's edge, then, apart, the user's own: their link and their part.
    await expect(key.getByRole('list').first().getByRole('listitem')).toHaveText([
      'Calls, triggers, sends data',
      'Stores or reads data',
      'Depends on, not known',
      'Proposal, not decided',
      'Walkthrough step',
    ])
    await expect(key.getByRole('list').nth(1).getByRole('listitem')).toHaveText(['Your link', 'Your new part'])
    await expect(key.getByRole('listitem').nth(1)).toHaveAttribute('title', 'stores data in; reads data from')
  })
})

test.describe('moving and resizing cards', () => {
  test('a card dropped on another pushes it aside, and one undo puts both back', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SIXTEEN)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    const spot = await grabbable(page)
    const other = (await cardBoxes(page)).find((b) => b.id !== spot.id && b.left > 40 && b.top > 80 && b.bottom < 760)!
    const before = await cardBoxes(page)
    expect(overlapping(before)).toEqual([])
    await slowDrag(page, spot, {
      x: other.left + 30 + (spot.x - before.find((b) => b.id === spot.id)!.left),
      y: other.top + 20 + (spot.y - before.find((b) => b.id === spot.id)!.top),
    })
    await page.mouse.up()
    await settleMap(page)
    const after = await cardBoxes(page)
    expect(overlapping(after)).toEqual([])
    const moved = after.filter((b) => {
      const was = before.find((x) => x.id === b.id)!
      return Math.abs(was.left - b.left) > 1 || Math.abs(was.top - b.top) > 1
    })
    expect(moved.length).toBeGreaterThanOrEqual(2)

    await page.keyboard.press('ControlOrMeta+z')
    await settleMap(page)
    const undone = await cardBoxes(page)
    for (const b of before) {
      const now = undone.find((x) => x.id === b.id)!
      expect(Math.abs(now.left - b.left)).toBeLessThan(1.5)
      expect(Math.abs(now.top - b.top)).toBeLessThan(1.5)
    }
  })

  for (const file of [SIXTEEN, FORTY]) {
    test(`a card dropped into another group never leaves two group areas overlapping: ${file}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, file)
      const dismiss = page.getByRole('button', { name: 'Dismiss' })
      if (await dismiss.count()) await dismiss.first().click()
      await page.keyboard.press('Shift+Digit1')
      await glided(page)
      await settleMap(page)
      const board = JSON.parse(await readFile(file, 'utf8')) as { components: { id: string; group?: string }[] }
      const areas = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('.react-flow__node-group-area')].map((n) => {
            const r = n.getBoundingClientRect()
            return { id: n.dataset.id ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom }
          }),
        )
      const clear = (boxes: Awaited<ReturnType<typeof areas>>, zoom: number) => {
        const half = Math.max(0, 24 * zoom - 2) / 2
        const out: string[] = []
        for (let i = 0; i < boxes.length; i++) {
          for (let j = i + 1; j < boxes.length; j++) {
            const a = boxes[i]!
            const b = boxes[j]!
            if (a.left - half < b.right + half && a.right + half > b.left - half && a.top - half < b.bottom + half && a.bottom + half > b.top - half)
              out.push(`${a.id}+${b.id}`)
          }
        }
        return out
      }
      const zoom = (await viewport(page)).match(/scale\(([\d.]+)\)/)
      const z = zoom ? Number(zoom[1]) : 1
      const groups = await areas()
      expect(groups.length).toBeGreaterThanOrEqual(2)
      const mover = board.components.find((c) => c.group !== undefined)!
      const target = groups.find((g) => g.id !== `group:${mover.group}`)!
      const card = (await cardBoxes(page)).find((b) => b.id === mover.id)!
      const from = { x: (card.left + card.right) / 2, y: (card.top + card.bottom) / 2 }
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.react-flow__node-card')?.getAttribute('data-id'), from)
      expect(hit).toBe(mover.id)
      await slowDrag(page, from, { x: (target.left + target.right) / 2, y: (target.top + target.bottom) / 2 }, 30)
      await page.mouse.up()
      await settleMap(page)
      expect(clear(await areas(), z)).toEqual([])
      expect(overlapping(await cardBoxes(page))).toEqual([])
      // One undo puts every card back.
      const before = groups
      await page.keyboard.press('ControlOrMeta+z')
      // The group areas glide back after the cards, so wait for them to arrive.
      const drift = async () => {
        const undone = await areas()
        return Math.max(
          ...before.map((b) => {
            const now = undone.find((x) => x.id === b.id)
            return now ? Math.max(Math.abs(now.left - b.left), Math.abs(now.top - b.top)) : Infinity
          }),
        )
      }
      await expect.poll(drift, { message: 'one undo puts every group area back' }).toBeLessThan(2)
    })
  }

  test('a mouse wheel notch zooms around the pointer, and dragging empty map pans', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page, SHORTENER)
    await level(page).click()
    await glided(page)
    const pane = (await page.locator('.react-flow__pane').boundingBox())!
    const at = { x: pane.x + pane.width * 0.3, y: pane.y + pane.height * 0.4 }
    const view = async () => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\) scale\(([\d.]+)\)/.exec(await viewport(page))!
      return { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) }
    }
    const start = await view()
    await page.mouse.move(at.x, at.y)
    await page.mouse.wheel(0, -100)
    await expect.poll(async () => (await view()).zoom).toBeGreaterThan(start.zoom)
    const zoomed = await view()
    expect(zoomed.zoom / start.zoom).toBeLessThanOrEqual(1.21)
    // The board point under the pointer stays under it.
    const point = (v: { x: number; y: number; zoom: number }) => ({ x: (at.x - pane.x - v.x) / v.zoom, y: (at.y - pane.y - v.y) / v.zoom })
    expect(point(zoomed).x).toBeCloseTo(point(start).x, 0)
    expect(point(zoomed).y).toBeCloseTo(point(start).y, 0)
    await page.mouse.wheel(0, 100)
    await expect.poll(async () => (await view()).zoom).toBeLessThan(zoomed.zoom)
    // Dragging empty space pans.
    const before = await view()
    // Empty map: a spot with the pane itself under it, so no card, label, or control takes the press.
    const empty = await page.evaluate(() => {
      const box = document.querySelector('.react-flow__pane')!.getBoundingClientRect()
      for (let y = box.bottom - 12; y > box.top + 40; y -= 8) {
        for (let x = box.left + 12; x < box.right - 90; x += 8) {
          if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
        }
      }
      return undefined
    })
    expect(empty).toBeDefined()
    await page.mouse.move(empty!.x, empty!.y)
    await page.mouse.down()
    await page.mouse.move(empty!.x + 40, empty!.y - 34, { steps: 6 })
    await page.mouse.up()
    const panned = await view()
    expect(panned.zoom).toBeCloseTo(before.zoom, 4)
    expect(Math.abs(panned.x - before.x) + Math.abs(panned.y - before.y)).toBeGreaterThan(5)
  })

  test('a trackpad swipe pans the map without changing the zoom', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page, SHORTENER)
    await level(page).click()
    await glided(page)
    const pane = (await page.locator('.react-flow__pane').boundingBox())!
    await page.mouse.move(pane.x + pane.width * 0.5, pane.y + pane.height * 0.5)
    // Zoom in with mouse notches so there is room to pan on both axes.
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100)
    await settleMap(page)
    const view = async () => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\) scale\(([\d.]+)\)/.exec(await viewport(page))!
      return { x: Number(m[1]), y: Number(m[2]), zoom: Number(m[3]) }
    }
    const start = await view()
    // A trackpad sends small, fractional deltas, and a sideways part. The map follows the fingers.
    await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y)!
        el.dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, deltaX: 30, deltaY: 12.5, bubbles: true, cancelable: true }))
      },
      { x: pane.x + pane.width * 0.5, y: pane.y + pane.height * 0.5 },
    )
    await expect.poll(async () => (await view()).x).toBeLessThan(start.x - 20)
    const after = await view()
    expect(after.zoom).toBeCloseTo(start.zoom, 6)
    expect(after.x).toBeCloseTo(start.x - 30, 0)
    expect(after.y).toBeCloseTo(start.y - 12.5, 0)
  })

  test('alignment guides show while a card moves near a neighbor, and go when it drops', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    const spot = await grabbable(page)
    const boxes = await cardBoxes(page)
    const self = boxes.find((b) => b.id === spot.id)!
    // A neighbor in another column: the held card's top comes within 3 px of its top.
    const target = boxes.find((b) => b.id !== spot.id && Math.abs(b.left - self.left) > 300)!
    const dy = target.top + 3 - self.top
    await slowDrag(page, spot, { x: spot.x + 40, y: spot.y + dy })
    // The card trails the pointer by the distance a drag needs to start, so the pointer goes on by what is left to the neighbor's top.
    const trailing = (await cardBoxes(page)).find((b) => b.id === spot.id)!
    await page.mouse.move(spot.x + 40, spot.y + dy + (target.top + 3 - trailing.top), { steps: 4 })
    await nextFrame(page)
    const shown = await page.evaluate(
      () => [...document.querySelectorAll<SVGLineElement>('.react-flow__viewport-portal line')].filter((l) => l.style.visibility === 'visible').length,
    )
    expect(shown).toBeGreaterThan(0)
    // The card snapped: its top is on the neighbor's top.
    const held = (await cardBoxes(page)).find((b) => b.id === spot.id)!
    expect(Math.abs(held.top - target.top)).toBeLessThan(1)
    await page.mouse.up()
    await nextFrame(page)
    const after = await page.evaluate(
      () => [...document.querySelectorAll<SVGLineElement>('.react-flow__viewport-portal line')].filter((l) => l.style.visibility === 'visible').length,
    )
    expect(after).toBe(0)
  })

  test('after Escape, moving the pointer shows no alignment guides until the release', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    const spot = await grabbable(page)
    const boxes = await cardBoxes(page)
    const self = boxes.find((b) => b.id === spot.id)!
    const target = boxes.find((b) => b.id !== spot.id && Math.abs(b.left - self.left) > 300)!
    const dy = target.top + 3 - self.top
    const visible = () =>
      page.evaluate(
        () => [...document.querySelectorAll<SVGLineElement>('.react-flow__viewport-portal line')].filter((l) => l.style.visibility === 'visible').length,
      )
    await slowDrag(page, spot, { x: spot.x + 40, y: spot.y + dy })
    const trailing = (await cardBoxes(page)).find((b) => b.id === spot.id)!
    await page.mouse.move(spot.x + 40, spot.y + dy + (target.top + 3 - trailing.top), { steps: 4 })
    await nextFrame(page)
    expect(await visible()).toBeGreaterThan(0)
    await page.keyboard.press('Escape')
    await page.mouse.move(spot.x + 41, spot.y + dy + (target.top + 3 - trailing.top) + 1, { steps: 3 })
    await nextFrame(page)
    expect(await visible()).toBe(0)
    await page.mouse.up()
  })

  test('a card resized from its corner snaps to the grid, saves once, and undo restores it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    await level(page).click()
    await settleMap(page)
    const spot = await grabbable(page)
    const card = page.locator(`.react-flow__node-card[data-id="${spot.id}"]`)
    const box = (await card.boundingBox())!
    const width = () => card.evaluate((n) => (n as HTMLElement).style.width)
    const height = () => card.evaluate((n) => (n as HTMLElement).style.height)
    const before = [await width(), await height()]
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await slowDrag(page, { x: box.x + box.width - 5, y: box.y + box.height - 5 }, { x: box.x + box.width + 77, y: box.y + box.height + 51 })
    await page.mouse.up()
    await settleMap(page)
    const after = [await width(), await height()]
    expect(after).not.toEqual(before)
    const [w, h] = after.map((v) => Number.parseFloat(v ?? '0'))
    expect(w! % 1).toBe(0)
    expect(h! % 1).toBe(0)
    expect(w).toBeGreaterThan(Number.parseFloat(before[0]!))
    expect(overlapping(await cardBoxes(page))).toEqual([])

    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(async () => [await width(), await height()]).toEqual(before)
  })

  test('Escape during a resize puts the card back as it was', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    const spot = await grabbable(page)
    const card = page.locator(`.react-flow__node-card[data-id="${spot.id}"]`)
    const box = (await card.boundingBox())!
    const transform = await cardTransform(page, spot.id)
    const size = () => card.evaluate((n) => `${(n as HTMLElement).style.width} ${(n as HTMLElement).style.height}`)
    const before = await size()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await slowDrag(page, { x: box.x + box.width - 5, y: box.y + box.height - 5 }, { x: box.x + box.width + 90, y: box.y + box.height + 60 }, 12)
    expect(await size()).not.toBe(before)
    await page.keyboard.press('Escape')
    await nextFrame(page)
    expect(await size()).toBe(before)
    await page.mouse.up()
    await settleMap(page)
    expect(await size()).toBe(before)
    expect(await cardTransform(page, spot.id)).toBe(transform)
  })
})

test('the card under the pointer keeps its lines and the rest step back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, SHORTENER)
  const spot = await grabbable(page)
  await page.mouse.move(spot.x, spot.y)
  await page.waitForFunction((id) => {
    const rest = [...document.querySelectorAll<SVGGElement>('.react-flow__edge g[data-ends]')].filter((g) => !(g.dataset.ends ?? '').split(' ').includes(id))
    return rest.length > 0 && document.getAnimations().length === 0 && rest.every((g) => Number(getComputedStyle(g).opacity) <= 0.72)
  }, spot.id)
  const opacities = await page.evaluate((id) => {
    const lines = [...document.querySelectorAll<SVGGElement>('.react-flow__edge g[data-ends]')]
    const own = lines.filter((g) => (g.dataset.ends ?? '').split(' ').includes(id))
    const rest = lines.filter((g) => !(g.dataset.ends ?? '').split(' ').includes(id))
    return { own: own.map((g) => Number(getComputedStyle(g).opacity)), rest: rest.map((g) => Number(getComputedStyle(g).opacity)) }
  }, spot.id)
  expect(opacities.own.length).toBeGreaterThan(0)
  expect(Math.min(...opacities.own)).toBe(1)
  // Stepped-back lines keep one share, between half and three quarters, so every line stays traceable.
  expect(Math.max(...opacities.rest)).toBeLessThanOrEqual(0.72)
  expect(Math.min(...opacities.rest)).toBeGreaterThanOrEqual(0.5)

  // Labels of the other lines step back by color only: they keep their cutout and stay at 3 to 1 or more.
  const pills = await page.evaluate((id) => {
    const parse = (value: string) => {
      const n = (value.match(/[\d.e-]+/g) ?? []).map(Number)
      const [r = 0, g = 0, b = 0, a = 1] = value.startsWith('color(') ? [...n.slice(0, 3).map((v) => v * 255), n[3] ?? 1] : n
      return { r, g, b, a }
    }
    const lum = (c: { r: number; g: number; b: number }) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
    }
    return [...document.querySelectorAll<HTMLElement>('[data-label][data-ends]')]
      .filter((el) => !(el.dataset.ends ?? '').split(' ').includes(id) && getComputedStyle(el).visibility !== 'hidden' && el.dataset.hidden === undefined)
      .map((el) => {
        const text = parse(getComputedStyle(el).color)
        const cut = parse(getComputedStyle(el.querySelector('span') ?? el).backgroundColor)
        const mixed = { r: text.r * text.a + cut.r * (1 - text.a), g: text.g * text.a + cut.g * (1 - text.a), b: text.b * text.a + cut.b * (1 - text.a) }
        const [hi, lo] = [lum(mixed), lum(cut)].sort((a, b) => b - a) as [number, number]
        return { opacity: Number(getComputedStyle(el).opacity), ratio: (hi + 0.05) / (lo + 0.05) }
      })
  }, spot.id)
  expect(pills.length).toBeGreaterThan(0)
  for (const pill of pills) {
    expect(pill.opacity).toBe(1)
    expect(pill.ratio).toBeGreaterThanOrEqual(3)
  }
})
