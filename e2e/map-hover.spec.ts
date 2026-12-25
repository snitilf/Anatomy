/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { MAP_BOARDS, cardCenter, open, pointerRules, settle, settleMap, toFar } from './helpers.ts'

/*
 * What the pointer does to the map. The thing under it lights in the frame it is reached and goes dark in the frame it is
 * left. Its lines, their words, the cards at their ends and the rest that steps back follow once the pointer has settled.
 */

const HARNESS = 'src/examples/claude-code-harness.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'

/** The top bar: off the map, whatever a board has at its edges. */
const OFF = { x: 720, y: 4 }

/** The parts, lines and groups that carry a mark now. */
const marked = (page: Page, mark: 'pointed' | 'joined' = 'pointed') =>
  page.evaluate(
    (name) =>
      [...document.querySelectorAll<HTMLElement>(`[data-${name}]`)].map((el) => el.dataset['id'] ?? el.dataset['edge'] ?? el.dataset['unit'] ?? el.className),
    mark,
  )

/** The pointer has settled where it is, with or without something under it, and all that follows from it has faded to its end. */
const followed = (page: Page, joined: boolean) =>
  page.waitForFunction(
    (some) =>
      document.querySelector('[data-left]') === null &&
      (document.querySelector('[data-joined]') !== null) === some &&
      document.getAnimations().every((a) => a.playState !== 'running'),
    joined,
  )

/** The words of a line that shows them, and a point where the pointer reaches the line itself. */
async function lineWithWords(page: Page, which = '') {
  const found = await page.evaluate((only) => {
    for (const label of document.querySelectorAll<HTMLElement>(`[data-label]:not([data-hidden])${only}`)) {
      const id = label.dataset['edge']!
      const box = label.getBoundingClientRect()
      const words = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      const path = document.querySelector<SVGPathElement>(`g[data-edge="${CSS.escape(id)}"] .react-flow__edge-path`)!
      const m = path.getScreenCTM()!
      if (document.elementFromPoint(words.x, words.y)?.closest('[data-label]') !== label) continue
      for (const t of [0.2, 0.3, 0.7, 0.8, 0.15, 0.85]) {
        const p = path.getPointAtLength(path.getTotalLength() * t)
        const at = { x: p.x * m.a + m.e, y: p.y * m.d + m.f }
        const hit = document.elementFromPoint(at.x, at.y)?.closest('[data-edge]')
        if (hit?.matches('g') && hit.getAttribute('data-edge') === id) return { id, words, at, ends: label.dataset['ends']!.split(' ') }
      }
    }
    return undefined
  }, which)
  expect(found, 'a line with words that the pointer can reach').toBeDefined()
  return found!
}

for (const file of [HARNESS, SHORTENER]) {
  test(`a line and its words light as one, from either, with the parts at both ends: ${file}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, file)
    const { id, words, at, ends } = await lineWithWords(page)
    const path = page.locator(`g[data-edge="${id}"] .react-flow__edge-path`)
    const text = page.locator(`[data-label][data-edge="${id}"]`)
    const look = async () => ({
      line: await path.evaluate((el) => getComputedStyle(el).stroke),
      width: await path.evaluate((el) => getComputedStyle(el).strokeWidth),
      words: await text.evaluate((el) => getComputedStyle(el).color),
    })
    await page.mouse.move(OFF.x, OFF.y)
    const rest = await look()
    await page.mouse.move(at.x, at.y)
    expect(await marked(page)).toEqual([id, id])
    await expect.poll(async () => (await marked(page, 'joined')).sort()).toEqual([...new Set(ends)].sort())
    await followed(page, true)
    const lit = await look()
    expect(lit.line).not.toBe(rest.line)
    expect(lit.words).not.toBe(rest.words)
    expect(lit.width).toBe(rest.width)
    await page.mouse.move(words.x, words.y)
    await followed(page, true)
    expect(await look()).toEqual(lit)
    await page.mouse.move(OFF.x, OFF.y)
    await followed(page, false)
    expect(await look()).toEqual(rest)
  })
}

for (const [file, far] of [
  [HARNESS, false],
  [SIXTY, false],
  [SIXTY, true],
] as const) {
  test(`a pointer that crosses the map fast lights each part, and the map around it stays as it is: ${file}${far ? ', far' : ''}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, file)
    if (far) expect(await toFar(page)).toBe(true)
    else await page.keyboard.press('Shift+Digit0')
    await settleMap(page)
    await expect(page.locator('[data-detail="far"]')).toHaveCount(far ? 1 : 0)
    await page.mouse.move(OFF.x, OFF.y)
    await settle(page)
    const seen = await page.evaluate(() => {
      const AROUND = '.react-flow__edge-path, [data-label], [data-bundle], [data-unit]'
      const around = () => [...document.querySelectorAll(AROUND)].map((el) => `${getComputedStyle(el).opacity} ${getComputedStyle(el).stroke}`).join()
      const rest = around()
      const wrong: string[] = []
      const cards = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].slice(0, 20)
      // One task of the browser, so no time passes for the pointer to settle, however slow the machine is.
      for (const [i, card] of cards.entries()) {
        card.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 400 + i, clientY: 300 }))
        const lit = [...document.querySelectorAll('[data-pointed]')]
        if (lit.length !== 1 || lit[0] !== card) wrong.push(`${card.dataset['id']} is not the one that lights`)
        if (around() !== rest) wrong.push(`${card.dataset['id']} changes the map around it`)
        // The fades that a hover starts would run on after the pointer has gone.
        if (document.getAnimations().length > 0) wrong.push(`${card.dataset['id']} leaves a fade`)
      }
      return { cards: cards.length, wrong }
    })
    expect(seen.cards).toBeGreaterThan(8)
    expect(seen.wrong).toEqual([])
    // It rests on the last one, and the lines of that one come forward.
    await expect.poll(() => pointerRules(page)).toContain('[data-ends~=')
  })
}

test('a map that zooms under a still pointer keeps its light where it was', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, SIXTY)
  const id = await page.evaluate(() => {
    for (const card of document.querySelectorAll<HTMLElement>('.react-flow__node-card')) {
      const r = card.getBoundingClientRect()
      if (r.x > 60 && r.right < 700 && r.y > 100 && r.bottom < 500 && card.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
        return card.dataset['id']!
    }
    return ''
  })
  const at = (await cardCenter(page, id))!
  await page.mouse.move(at.x, at.y)
  await expect.poll(() => marked(page)).toEqual([id])
  const before = await page.locator('.react-flow__viewport').getAttribute('style')
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await settleMap(page, 300)
  expect(await page.locator('.react-flow__viewport').getAttribute('style')).not.toBe(before)
  expect(await marked(page)).toEqual([id])
  // The next move of the pointer reads what is under it now: here the top bar, off the map.
  await page.mouse.move(OFF.x, OFF.y)
  expect(await marked(page)).toEqual([])
})

test.describe('with a finger', () => {
  test.use({ hasTouch: true })
  test('a tap selects a part and leaves nothing lit as under a pointer', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, HARNESS)
    const at = (await cardCenter(page, 'tools'))!
    await page.touchscreen.tap(at.x, at.y)
    await expect(page.locator('.react-flow__node[data-id="tools"]')).toHaveClass(/selected/)
    expect(await marked(page)).toEqual([])
  })
})

test('the name of a group lights as something to carry, and its block with it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, HARNESS)
  const name = page.locator('[data-group-name]').first()
  const block = page.locator(`.react-flow__node[data-id="group:${await name.getAttribute('data-group-name')}"] > div`).first()
  const rest = await block.evaluate((el) => getComputedStyle(el).outlineStyle)
  await name.hover()
  await expect(name).toHaveCSS('cursor', 'grab')
  await expect.poll(() => block.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe(rest)
  // Another tool carries no group.
  await page.keyboard.press('p')
  await expect(name).not.toHaveCSS('cursor', 'grab')
})

for (const file of MAP_BOARDS) {
  test(`nothing on the map has a tooltip of the browser: ${file}`, async ({ page }) => {
    await open(page, file)
    await expect(page.locator('.react-flow [title]:not([title=""])')).toHaveCount(0)
    if (await toFar(page)) await expect(page.locator('.react-flow [title]:not([title=""])')).toHaveCount(0)
  })
}

test('the words of a line repeat nothing in a tooltip, and a line of unknown meaning says so', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'e2e/fixtures/agent-loop-hub.board.json')
  await page.keyboard.press('Shift+Digit0')
  await settleMap(page)
  const tip = page.getByRole('tooltip')
  const unknown = await lineWithWords(page, '[data-kind="unknown"]')
  const known = await lineWithWords(page, ':not([data-kind="unknown"])')
  await page.mouse.move(unknown.words.x, unknown.words.y)
  await expect(tip).toHaveText('Meaning unknown')
  // A tooltip that follows another comes at once, so this one has had its time when the parts at the ends of the line light.
  await page.mouse.move(known.words.x, known.words.y)
  await expect.poll(async () => (await marked(page, 'joined')).sort()).toEqual([...known.ends].sort())
  await expect(tip).toBeHidden()
})
