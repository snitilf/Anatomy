/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { boardsOfRun, MAP_BOARDS, open, openedView, openKept, play, raw, settleMap, zoomOf } from './helpers.ts'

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
    // Read once the frame is painted: the cutout of a label that wrapped again is sized while the frame is drawn.
    const next = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
    const overlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
    // What follows the pointer waits until it has settled. That wait is not read here, and there are many things to light.
    const { setTimeout: wait } = window
    window.setTimeout = ((run: () => void, ms?: number) => wait(run, ms === 100 ? 0 : ms)) as typeof setTimeout
    let moves = 0
    const pointAt = async (el: Element) => {
      const { x, y } = el.getBoundingClientRect()
      el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: x + 3 + (moves++ % 2), clientY: y + 3 }))
      await new Promise((resolve) => wait(resolve, 0))
      await next()
    }
    const boxes = (all: string) => [...document.querySelectorAll(all)].map((el) => el.getBoundingClientRect())
    const found: string[] = []
    const look = (what: string, lit: (label: Element) => boolean) => {
      // A lit label that found no free place is not drawn at all.
      for (const l of document.querySelectorAll('[data-label][data-lit="none"]'))
        if (getComputedStyle(l).visibility === 'visible' && getComputedStyle(l).opacity !== '0') found.push(`${what}: “${l.textContent}” shows with no place`)
      const cards = boxes('.react-flow__node-card')
      const names = boxes('[data-group-name] [data-cutout]')
      const labels = [...document.querySelectorAll('[data-label]')]
        // What is drawn counts: not a label that is hidden or clear, as all but the selected one are in the far view.
        .filter((l) => lit(l) && getComputedStyle(l).visibility === 'visible' && getComputedStyle(l).opacity !== '0')
        .map((l) => ({ words: l.textContent, boxes: [...l.querySelectorAll('[data-cutout]')].map((c) => c.getBoundingClientRect()) }))
      for (const [i, label] of labels.entries()) {
        const hits = (others: DOMRect[]) => label.boxes.some((b) => others.some((o) => overlap(b, o)))
        if (hits(cards)) found.push(`${what}: “${label.words}” covers a card`)
        if (hits(names)) found.push(`${what}: “${label.words}” covers a group name`)
        for (const other of labels.slice(i + 1)) if (hits(other.boxes)) found.push(`${what}: “${label.words}” covers “${other.words}”`)
      }
    }
    const byItself = (l: Element) => l.matches('[data-highlighted], [data-selected], [data-active], [data-pointed]')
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
        if (!line) continue
        await pointAt(line)
        if (!line.matches('[data-pointed]')) found.push(`line ${id} does not light`)
        look(`line ${id} under the pointer`, byItself)
      } else if (card) {
        await pointAt(card)
        if (!card.matches('[data-pointed]')) found.push(`card ${id} does not light`)
        look(`card ${id} under the pointer`, (l) => (l.getAttribute('data-ends') ?? '').split(' ').includes(id))
      }
    }
    await pointAt(map)
    window.setTimeout = wait
    return found
  }, lights)
}

/**
 * Whether another board of the set, one with no walkthrough, is this board in all but its walkthroughs. Its test then lights
 * every line, card and part of the same map, so this one has only its steps to look at. Lit twice, the sixty parts take
 * longer than a test may on a loaded runner.
 */
function litElsewhere(file: string) {
  const mapOf = (board: ReturnType<typeof raw>) => JSON.stringify({ ...board, scenarios: undefined })
  const board = raw(file)
  if (!board.scenarios?.length) return false
  const map = mapOf(board)
  return MAP_BOARDS.some((other) => other !== file && !raw(other).scenarios?.length && mapOf(raw(other)) === map)
}

/** The densest example and fixture, a hub, long words and sixty parts. `EVERY_PAIR=1` runs every board. */
const BOARDS = [
  'src/examples/how-claude-code-works.board.json',
  'e2e/fixtures/agent-loop-hub.board.json',
  'e2e/fixtures/claude-code-harness.board.json',
  'e2e/fixtures/sixty-parts.board.json',
  'e2e/fixtures/worst-text.board.json',
]

for (const file of boardsOfRun(BOARDS)) {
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
    // Lines first, while no part is selected. A map that another board of the set has too is lit in that board's test.
    if (!litElsewhere(file))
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

// A crowded map hides its labels below the closest zooms, and shows those of the card under the pointer: not one that has no
// free place. No board of the set is both crowded and short of room, so the board of long words gets its lines three times.
test('on a crowded map, a card under the pointer shows no label that has no free place', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 900, height: 640 })
  const board = raw('e2e/fixtures/worst-text.board.json')
  const more = [1, 2].flatMap((copy) => board.relationships.map((r) => ({ ...r, id: `${r.id}-${copy}` })))
  await openKept(page, JSON.stringify({ ...board, relationships: [...board.relationships, ...more] }))
  await openedView(page)
  await zoomTo(page, 0.65)
  await expect(page.locator('[data-labels="quiet"]')).toBeAttached()
  const found = await coveredBy(
    page,
    board.components.map(({ id }) => ({ kind: 'card', id })),
  )
  expect(found.slice(0, 20), `${found.length} lit labels cover something or show with no place`).toEqual([])
})

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`the labels are gone at once when the far view starts, also one that had no free place, motion: ${reducedMotion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion })
    await page.setViewportSize({ width: 900, height: 640 })
    await open(page, 'e2e/fixtures/how-an-llm-works.board.json')
    await page.locator('.react-flow__node-card[data-id="fine-tuning"]').dispatchEvent('click')
    await zoomTo(page, 0.55)
    const shown = await page.evaluate(async () => {
      const map = document.querySelector('.react-flow')!
      const r = map.getBoundingClientRect()
      const painted = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))
      const at = { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }
      if (document.querySelector('[data-far]')) throw new Error('the far view is there already')
      for (let i = 0; i < 40 && !document.querySelector('[data-far]'); i++) {
        map.dispatchEvent(new WheelEvent('wheel', { ...at, deltaY: 4, metaKey: true, bubbles: true, cancelable: true }))
        await painted()
      }
      if (!document.querySelector('[data-far]')) throw new Error('the far view did not start')
      return [...document.querySelectorAll('[data-label]:not([data-selected])')]
        .filter((l) => getComputedStyle(l).visibility === 'visible' && getComputedStyle(l).opacity !== '0')
        .map((l) => l.textContent)
    })
    expect(shown).toEqual([])
  })
}
