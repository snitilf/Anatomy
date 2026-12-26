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
  const rest = await block.evaluate((el) => getComputedStyle(el).outlineColor)
  await name.hover()
  await expect(name).toHaveCSS('cursor', 'grab')
  await expect.poll(() => block.evaluate((el) => getComputedStyle(el).outlineColor)).not.toBe(rest)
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

/*
 * The light that follows the pointer eases. It is read on the clock of its own transitions: they are stopped as they start
 * and wound on by hand, so a slow machine sees every frame that a fast one does.
 */

/** What the map shows: how strong each line and its words are, their inks, and the edge of each card. */
type Frame = Record<string, number>

/**
 * Does `act`, and at the next change of the light's rules returns each transition it started, with every 16ms of the map
 * until the longest one has ended.
 */
async function changeOfLight(page: Page, act: () => Promise<unknown>) {
  await page.evaluate(() => {
    const seen = new Promise<{ times: string[]; frames: Frame[] }>((done) => {
      const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const ink = (color: string) => {
        dot.clearRect(0, 0, 1, 1)
        dot.fillStyle = color
        dot.fillRect(0, 0, 1, 1)
        const [r, g, b, a] = dot.getImageData(0, 0, 1, 1).data
        return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) * (a! / 255)
      }
      const look = () => {
        const out: Frame = {}
        for (const g of document.querySelectorAll('g[data-edge]')) {
          const id = g.getAttribute('data-edge')!
          out[`line ${id} opacity`] = Number(getComputedStyle(g).opacity)
          out[`line ${id} ink`] = ink(getComputedStyle(g.querySelector('.react-flow__edge-path')!).stroke)
        }
        for (const el of document.querySelectorAll('[data-label]')) {
          const style = getComputedStyle(el)
          const clear = Number(/opacity\(([\d.]+)\)/.exec(style.filter)?.[1] ?? 1)
          out[`words ${el.getAttribute('data-edge')} opacity`] = style.visibility === 'hidden' ? 0 : Number(style.opacity) * clear
          out[`words ${el.getAttribute('data-edge')} ink`] = ink(style.color)
        }
        for (const node of document.querySelectorAll<HTMLElement>('.react-flow__node-card'))
          out[`card ${node.dataset['id']} edge`] = ink(getComputedStyle(node.querySelector('[data-card]')!).borderTopColor)
        return out
      }
      const watch = new MutationObserver(() => {
        watch.disconnect()
        const hold = () => {
          const running = document.getAnimations().filter((a): a is CSSTransition => a instanceof CSSTransition)
          for (const a of running) a.pause()
          return running
        }
        hold()
        // React redraws the words in a task of its own, after the rules are written.
        setTimeout(() => {
          const running = hold()
          const lasts = running.map((a) => Number(a.effect!.getTiming().duration))
          const end = Math.max(0, ...lasts)
          const frames: Frame[] = []
          for (let t = 0; ; t = Math.min(t + 16, end)) {
            for (const [i, a] of running.entries())
              if (a.playState === 'paused') {
                if (t < lasts[i]!) a.currentTime = t
                else a.finish()
              }
            frames.push(look())
            if (t === end) break
          }
          done({ times: [...new Set(running.map((a, i) => `${a.transitionProperty} ${lasts[i]}`))].sort(), frames })
        })
      })
      for (const sheet of [document.head, document.querySelector('[data-hover-scope] > style')!])
        watch.observe(sheet, { childList: true, characterData: true, subtree: true })
    })
    Object.assign(window, { seen })
  })
  await act()
  return page.evaluate(() => (window as unknown as { seen: Promise<{ times: string[]; frames: Frame[] }> }).seen)
}

/** Every value goes one way, from where it was to where it rests: nothing dips, goes dark and comes back, or overshoots. */
function expectOneWay(frames: Frame[]) {
  const wrong = Object.keys(frames[0]!).filter((key) => {
    const values = frames.map((f) => f[key]!)
    const up = values.at(-1)! >= values[0]!
    // Half a step of an ink channel is rounding.
    return values.some((v, i) => i > 0 && (up ? v < values[i - 1]! - 0.6 : v > values[i - 1]! + 0.6))
  })
  expect(wrong).toEqual([])
}

/** What changes is part of the way there early on, all of it at once: none jumps first and none waits. */
function expectTogether(frames: Frame[], keys: string[]) {
  const early = frames[Math.floor(frames.length / 4)]!
  const apart = keys.filter((key) => {
    const [from, to, at] = [frames[0]![key]!, frames.at(-1)![key]!, early[key]!]
    return Math.abs(at - from) < 0.02 * Math.abs(to - from) || Math.abs(to - at) < 0.02 * Math.abs(to - from)
  })
  expect(apart).toEqual([])
}

const changed = (frames: Frame[]) => Object.keys(frames[0]!).filter((key) => Math.abs(frames.at(-1)![key]! - frames[0]![key]!) > 0.05)

/** Two parts joined by a line, both of them in the pointer's reach, and the line. */
async function joinedPair(page: Page) {
  const pair = await page.evaluate(() => {
    const at = (id: string) => {
      const node = document.querySelector(`.react-flow__node-card[data-id="${id}"]`)!
      const r = node.getBoundingClientRect()
      const p = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
      return node.contains(document.elementFromPoint(p.x, p.y)) ? p : undefined
    }
    for (const g of document.querySelectorAll('g[data-ends]')) {
      const [from, to] = g.getAttribute('data-ends')!.split(' ')
      const [a, b] = [at(from!), at(to!)]
      if (a && b) return { line: g.getAttribute('data-edge')!, a, b }
    }
    return undefined
  })
  expect(pair, 'two joined parts that the pointer can reach').toBeDefined()
  return pair!
}

for (const file of [HARNESS, 'e2e/fixtures/refund-approval.board.json']) {
  test(`the light of a part arrives together, blends into the next part, and leaves together: ${file}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, file)
    const { line, a, b } = await joinedPair(page)
    await page.mouse.move(OFF.x, OFF.y)
    await followed(page, false)

    const arrives = await changeOfLight(page, () => page.mouse.move(a.x, a.y))
    expect(arrives.times).toEqual(expect.arrayContaining(['opacity 160', 'stroke 160']))
    expect(arrives.times.filter((t) => !t.endsWith(' 160'))).toEqual([])
    expectOneWay(arrives.frames)
    // Lines and words are both among what the sampling sees change.
    for (const kind of ['line ', 'words ']) expect(changed(arrives.frames).filter((key) => key.startsWith(kind))).not.toEqual([])
    expectTogether(arrives.frames, changed(arrives.frames))
    await followed(page, false)

    const blends = await changeOfLight(page, () => page.mouse.move(b.x, b.y))
    expect(blends.times.filter((t) => !t.endsWith(' 160'))).toEqual([])
    expectOneWay(blends.frames)
    expectTogether(blends.frames, changed(blends.frames))
    // The line between the two is lit before and after, and never steps back on the way.
    for (const key of [`line ${line} opacity`, `line ${line} ink`, `words ${line} opacity`])
      expect([...new Set(blends.frames.map((f) => f[key]))], key).toHaveLength(1)
    await followed(page, false)

    const leaves = await changeOfLight(page, () => page.mouse.move(OFF.x, OFF.y))
    expect(leaves.times).toEqual(expect.arrayContaining(['opacity 120', 'stroke 120']))
    expect(leaves.times.filter((t) => !t.endsWith(' 120'))).toEqual([])
    expectOneWay(leaves.frames)
    expectTogether(leaves.frames, changed(leaves.frames))
  })
}

test('the edges of the parts that a line joins ease in and out, and the line under the pointer does not', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, HARNESS)
  const { id, at, ends } = await lineWithWords(page)
  await page.mouse.move(OFF.x, OFF.y)
  await followed(page, false)
  const arrives = await changeOfLight(page, () => page.mouse.move(at.x, at.y))
  for (const end of ends) expect(changed(arrives.frames)).toContain(`card ${end} edge`)
  expect(changed(arrives.frames)).not.toContain(`line ${id} ink`)
  expectOneWay(arrives.frames)
  expectTogether(arrives.frames, changed(arrives.frames))
  await followed(page, true)
  const leaves = await changeOfLight(page, () => page.mouse.move(OFF.x, OFF.y))
  for (const end of ends) expect(changed(leaves.frames)).toContain(`card ${end} edge`)
  expectOneWay(leaves.frames)
})

test('a turn of the wheel and a press end the easing, so neither a zoom nor a choice eases', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, HARNESS)
  const { a, b } = await joinedPair(page)
  const eases = page.locator('[data-light]')
  await page.mouse.move(a.x, a.y)
  await expect(eases).toHaveCount(1)
  await page.mouse.wheel(0, 40)
  await expect(eases).toHaveCount(0)
  await settleMap(page)
  await page.mouse.move(OFF.x, OFF.y)
  await page.mouse.move(b.x, b.y)
  await expect(eases).toHaveCount(1)
  await page.mouse.down()
  await expect(eases).toHaveCount(0)
  await page.mouse.up()
})

test('with less motion, only opacity eases', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, HARNESS)
  const { a } = await joinedPair(page)
  await page.mouse.move(OFF.x, OFF.y)
  await followed(page, false)
  const arrives = await changeOfLight(page, () => page.mouse.move(a.x, a.y))
  expect(arrives.times).toEqual(['opacity 120'])
})

test('the light that a row of the panel puts on the map eases too', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, HARNESS)
  const at = (await cardCenter(page, 'tools'))!
  await page.mouse.click(at.x, at.y)
  const row = page.getByTestId('inspector').getByRole('region', { name: 'Connections' }).locator('li button').first()
  await expect(row).toBeVisible()
  await settleMap(page, 400)
  const arrives = await changeOfLight(page, () => row.hover())
  // The part that the row names takes an edge on the map.
  expect(arrives.times).toEqual(expect.arrayContaining(['border-top-color 160']))
  expectOneWay(arrives.frames)
  expect(changed(arrives.frames).length).toBeGreaterThan(0)
  // The row writes its rules once more when the pointer has settled on it. This wait is set after that one, so it ends later.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 300)))
  const leaves = await changeOfLight(page, () => page.mouse.move(OFF.x, OFF.y))
  expect(leaves.times).toEqual(expect.arrayContaining(['border-top-color 120']))
  expectOneWay(leaves.frames)
})

test('words that had no place at rest keep the place they lit in until they have faded', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 640 })
  await open(page, 'e2e/fixtures/worst-text.board.json')
  // At this zoom the map draws its lines, and has no room for all of their words.
  await page.keyboard.press('Shift+Digit0')
  await settleMap(page)
  await expect(page.locator('[data-detail="far"]')).toHaveCount(0)
  // A card one of whose lines has words that show only while the pointer is on it.
  const found = await page.evaluate(() => {
    for (const label of document.querySelectorAll<HTMLElement>('[data-label]')) {
      if (getComputedStyle(label).visibility === 'visible' && getComputedStyle(label).opacity !== '0') continue
      for (const id of label.dataset['ends']!.split(' ')) {
        const node = document.querySelector(`.react-flow__node-card[data-id="${id}"]`)!
        const r = node.getBoundingClientRect()
        const at = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
        if (!node.contains(document.elementFromPoint(at.x, at.y))) continue
        return { line: label.dataset['edge']!, at, rest: label.style.transform }
      }
    }
    return undefined
  })
  expect(found, 'words held back at rest').toBeDefined()
  const { line, at, rest } = found!
  const words = page.locator(`[data-label][data-edge="${line}"]`)
  await page.mouse.move(OFF.x, OFF.y)
  await page.mouse.move(at.x, at.y)
  await expect(words).toHaveAttribute('data-lit', 'at')
  await followed(page, false)
  const lit = await words.evaluate((el) => ({ place: el.style.transform, width: (el as HTMLElement).offsetWidth }))
  expect(lit.place).not.toBe(rest)
  const leaves = await changeOfLight(page, async () => {
    // Where the words stand in each frame in which anything of them shows.
    await page.evaluate((id) => {
      const el = document.querySelector<HTMLElement>(`[data-label][data-edge="${CSS.escape(id)}"]`)!
      const stood = new Set<string>()
      const read = () => {
        const style = getComputedStyle(el)
        if (style.visibility === 'visible' && style.opacity !== '0') stood.add(`${el.style.transform} ${el.offsetWidth}`)
        requestAnimationFrame(read)
      }
      read()
      Object.assign(window, { stood })
    }, line)
    await page.mouse.move(OFF.x, OFF.y)
  })
  expect(leaves.frames[0]![`words ${line} opacity`]).toBeGreaterThan(0.9)
  expect(leaves.frames.at(-1)![`words ${line} opacity`]).toBe(0)
  expectOneWay(leaves.frames)
  // Once nothing of them shows, they are back where the layout put them.
  await expect.poll(() => words.evaluate((el) => el.style.transform)).toBe(rest)
  expect(await page.evaluate(() => [...(window as unknown as { stood: Set<string> }).stood])).toEqual([`${lit.place} ${lit.width}`])
})
