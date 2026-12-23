/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { MAP_BOARDS, open, play, raw, settleMap, zoomOf } from './helpers.ts'

/** The zooms the labels are read at, from the closest: the map draws them larger the further out it is. */
const ZOOMS = [1.5, 1, 0.83, 0.65, 0.45]

/** Zooms about the middle of the map with Cmd and wheel events, until the map is at the zoom or goes no further. */
async function zoomTo(page: Page, target: number) {
  for (let i = 0; i < 40; i++) {
    const was = await zoomOf(page)
    const need = Math.log2(target / was)
    if (Math.abs(need) < 0.002) break
    await page.evaluate((octaves) => {
      const map = document.querySelector('.react-flow')!
      const r = map.getBoundingClientRect()
      // Cmd and wheel zooms by a fiftieth of an octave for each 1 of its delta, and at most about a quarter in one event.
      const deltaY = -Math.max(-0.25, Math.min(0.25, octaves)) / 0.02
      const at = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }
      map.dispatchEvent(new WheelEvent('wheel', { ...at, deltaY, metaKey: true, bubbles: true, cancelable: true }))
    }, need)
    await settleMap(page, 30)
    if (Math.abs((await zoomOf(page)) - was) < 1e-5) break
  }
}

type Lights = { kind: 'part' | 'line' | 'card'; id: string }[] | 'step'

/**
 * Lights each thing in turn, as a click on a part, a pointer on a line, or a pointer on a card does, and says where a lit
 * label covers a card, a group name, or another lit label. A walkthrough step is lit already.
 */
function coveredBy(page: Page, lights: Lights) {
  return page.evaluate(async (lights) => {
    const map = document.querySelector('.react-flow')!
    const next = () => new Promise((resolve) => requestAnimationFrame(resolve))
    const overlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
    const boxes = (all: string) => [...document.querySelectorAll(all)].map((el) => el.getBoundingClientRect())
    const found: string[] = []
    const look = (what: string, lit: (label: Element) => boolean) => {
      const cards = boxes('.react-flow__node-card')
      const names = boxes('[data-group-name] [data-cutout]')
      const labels = [...document.querySelectorAll('[data-label]')]
        // The far view draws the selected label alone, and a held-back label shows only where it was given a place.
        .filter((l) => lit(l) && getComputedStyle(l).visibility === 'visible' && !l.matches('[data-far] [data-label]:not([data-selected])'))
        .filter((l) => !l.matches('[data-hidden]:not([data-lit="at"], [data-selected], [data-highlighted], [data-hover])'))
        .map((l) => ({ words: l.textContent, boxes: [...l.querySelectorAll('[data-cutout]')].map((c) => c.getBoundingClientRect()) }))
      for (const [i, label] of labels.entries()) {
        const hits = (others: DOMRect[]) => label.boxes.some((b) => others.some((o) => overlap(b, o)))
        if (hits(cards)) found.push(`${what}: “${label.words}” covers a card`)
        if (hits(names)) found.push(`${what}: “${label.words}” covers a group name`)
        for (const other of labels.slice(i + 1)) if (hits(other.boxes)) found.push(`${what}: “${label.words}” covers “${other.words}”`)
      }
    }
    const byItself = (l: Element) => l.matches('[data-highlighted], [data-selected], [data-active], [data-hover]')
    if (lights === 'step') {
      look('the step', byItself)
      return found
    }
    for (const { kind, id } of lights) {
      const card = map.querySelector(`.react-flow__node-card[data-id="${CSS.escape(id)}"]`)
      const line = map.querySelector(`g[data-edge="${CSS.escape(id)}"]`)
      if (kind === 'part') {
        card?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        await next()
        look(`part ${id} selected`, byItself)
      } else if (kind === 'line') {
        line?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body }))
        await next()
        look(`line ${id} under the pointer`, byItself)
        line?.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }))
      } else if (card) {
        const r = card.getBoundingClientRect()
        card.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.x + 3, clientY: r.y + 3 }))
        await next()
        look(`card ${id} under the pointer`, (l) => (l.getAttribute('data-ends') ?? '').split(' ').includes(id))
      }
    }
    map.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 1, clientY: 1 }))
    return found
  }, lights)
}

for (const file of MAP_BOARDS) {
  test(`a lit label covers no card, group name or other lit label: ${file}`, async ({ page }) => {
    test.slow()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // A small window, where a board fits at a low zoom and the map draws its labels large.
    await page.setViewportSize({ width: 900, height: 640 })
    const board = raw(file)
    const ids = (all: readonly { id: string }[] | undefined, kind: 'part' | 'line' | 'card') => (all ?? []).map(({ id }) => ({ kind, id }))
    const found: string[] = []
    const atEveryZoom = async (where: string, lights: () => Lights) => {
      for (const zoom of ZOOMS) {
        await zoomTo(page, zoom)
        found.push(...(await coveredBy(page, lights())).map((line) => `${where}at ${zoom}, ${line}`))
      }
    }
    await open(page, file)
    // Lines first, while no part is selected.
    await atEveryZoom('', () => [...ids(board.relationships, 'line'), ...ids(board.components, 'card'), ...ids(board.components, 'part')])
    for (const scenario of board.scenarios ?? []) {
      await page.keyboard.press('Escape')
      const bar = await play(page, scenario.title)
      for (let i = 0; i < scenario.steps.length; i++) {
        if (i > 0) await page.keyboard.press('ArrowRight')
        await expect(bar.getByText(`Step ${i + 1} of ${scenario.steps.length}`)).toBeVisible()
        await settleMap(page, 30)
        await atEveryZoom(`${scenario.id} step ${i + 1} `, () => 'step')
      }
      await page.keyboard.press('Escape')
    }
    expect(found.slice(0, 20), `${found.length} lit labels cover something`).toEqual([])
  })
}
