/// <reference lib="dom" />
/**
 * Clicks, keys and drawing in a fixed random order. No action may raise an error. After a click or a drawing the panel
 * shows the thing in time, and nothing moved but to stay in sight of the panel. Escape, a hover and a click on the empty
 * map move nothing. After Space the board is in the middle.
 *
 * CI runs the short version. The long one takes every board at three window sizes, with the panel open and closed:
 *   STRESS=long npx playwright test e2e/stress.spec.ts --workers=1
 * A failure prints the seed and the actions so far. To play it again, give the same STRESS_SEED (and STRESS_ACTIONS, if
 * it was set), with `-g` and the name of the test.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  MAP_BOARDS,
  dragMap,
  drawerRested,
  expectMiddle,
  expectShifted,
  openStandInFolder,
  places,
  pressSpace,
  settleMap,
  viewport,
  type FolderFile,
} from './helpers.ts'

const LONG = process.env.STRESS === 'long'
const SEED = Number(process.env.STRESS_SEED ?? 26)
const ACTIONS = Number(process.env.STRESS_ACTIONS ?? 45)
/** How long the panel may take to show what was clicked or drawn, also on a loaded runner. */
const SET_MS = 2000
/** How far from the free edge of the map a thing stands for a click that the panel has to make room for. */
const NEAR = 30

type Size = { width: number; height: number }
type Tool = 'v' | 'h'
type Kind = 'card' | 'line' | 'bundle' | 'group' | 'mark'
/** Something on the map that a click can hit: where to click it, and its sides on the screen. */
interface Thing {
  kind: Kind
  id: string
  x: number
  y: number
  left: number
  right: number
  /** The rightmost of all that shows it: a line has its words, its path and the cards at its ends. */
  reach: number
}

/** The same numbers for the same seed and name, so a run can be played again (mulberry32). */
function numbers(name: string) {
  let state = SEED
  for (const c of name) state = (Math.imul(state, 31) + c.charCodeAt(0)) | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const panel = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const toolOf = (page: Page) => page.evaluate(() => document.querySelector('[data-tool]')?.getAttribute('data-tool'))

/** The panel has come or gone, and the map stands still for longer than it takes to answer a new size. */
async function rested(page: Page) {
  await drawerRested(page)
  await settleMap(page, 220)
}

/** The free part of the map, and everything in it that a click would hit. */
const scan = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const drawer = document.querySelector('aside[data-drawer][data-open]')?.getBoundingClientRect()
    const bars = [...document.querySelectorAll('.react-flow [role="toolbar"]')].filter((b) => !b.closest('.react-flow__viewport'))
    const free = {
      left: map.left,
      top: map.top,
      right: drawer?.left ?? map.right,
      bottom: Math.min(map.bottom, ...bars.map((b) => b.getBoundingClientRect().top)),
    }
    const far = document.querySelector('[data-hover-scope][data-far]') !== null
    const things: Thing[] = []
    const rect = (el: Element | null) => el?.getBoundingClientRect()
    const middle = (r: DOMRect) => [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }]
    const add = (kind: Kind, id: string, el: Element, points: { x: number; y: number }[], hits: (hit: Element) => boolean, reach: number[] = []) => {
      const r = el.getBoundingClientRect()
      if (r.left < free.left + 2 || r.right > free.right - 2 || r.top < free.top + 2 || r.bottom > free.bottom - 2) return
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return
      const at = points.find((p) => {
        const hit = document.elementFromPoint(p.x, p.y)
        return hit !== null && hits(hit)
      })
      if (at) things.push({ kind, id, x: at.x, y: at.y, left: r.left, right: r.right, reach: Math.max(r.right, ...reach) })
    }
    if (!far) {
      for (const el of document.querySelectorAll('.react-flow__node-card'))
        add('card', el.getAttribute('data-id')!, el, middle(rect(el)!), (hit) => hit.closest('.react-flow__node-card') === el)
      for (const el of document.querySelectorAll('[data-label][data-edge]')) {
        const id = el.getAttribute('data-edge')!
        const ends = (el.getAttribute('data-ends') ?? '').split(' ').map((end) => `.react-flow__node[data-id="${CSS.escape(end)}"]`)
        const line = [`g[data-edge="${CSS.escape(id)}"] .react-flow__edge-path`, ...ends]
        const reach = line.map((q) => rect(document.querySelector(q))?.right ?? 0)
        add('line', id, el, middle(rect(el)!), (hit) => hit.closest('[data-label]') === el, reach)
      }
      // The ground of a big box takes no pointer, so a click there falls through to the map, which finds the box.
      const OTHERS = '.react-flow__node-card, [data-label], [data-mark], [data-unit], .react-flow__edge, button'
      for (const el of document.querySelectorAll('.react-flow__node-group')) {
        const r = rect(el)!
        const points = [0, 1, 2, 3, 4].flatMap((i) =>
          [0, 1, 2, 3, 4].map((j) => ({ x: r.x + 8 + ((r.width - 16) * j) / 4, y: r.y + 8 + ((r.height - 16) * i) / 4 })),
        )
        add('group', el.getAttribute('data-id')!, el, points, (hit) => hit.closest('.react-flow__pane') !== null && !hit.closest(OTHERS))
      }
    }
    // A bundle of one line opens its connection at a zoom of its own, so only a bundle of several is taken here.
    for (const el of document.querySelectorAll('[data-unit] button[aria-label$="Show them."]')) {
      const unit = el.closest('[data-unit]')!
      const id = unit.getAttribute('data-unit')!
      // Its tag, its line, and the parts at both ends, which the map also clears when all of them fit.
      const ends = id.split('|').map((end) => rect(document.querySelector(`.react-flow__node[data-id="${CSS.escape(end)}"]`))?.right ?? 0)
      const reach = [...ends, ...[...unit.querySelectorAll('path')].map((p) => p.getBoundingClientRect().right)]
      add('bundle', id, el, middle(rect(el)!), (hit) => el.contains(hit), reach)
    }
    for (const el of document.querySelectorAll('[data-mark]')) {
      const points = [...el.querySelectorAll<SVGGeometryElement>('path, ellipse, line, polyline, rect')].flatMap((shape) => {
        const length = shape.getTotalLength?.() ?? 0
        const to = shape.getScreenCTM?.()
        return to
          ? Array.from({ length: 12 }, (_, i) =>
              new DOMPoint(shape.getPointAtLength((length * i) / 11).x, shape.getPointAtLength((length * i) / 11).y).matrixTransform(to),
            )
          : []
      })
      add('mark', el.getAttribute('data-mark')!, el, points, (hit) => hit.closest('[data-mark]') === el)
    }
    return { free, things }
  })

/** One open board with the actions done on it so far, and what has to hold after each of them. */
class Session {
  readonly log: string[] = []
  readonly errors: string[] = []
  /** The panel is one the user opened, so no key and no click on the map is expected to close it. */
  private userPanel: boolean
  /** The user has dragged or zoomed the map since it was last fitted, so a panel that closes leaves it there. */
  private moved = false
  private readonly page: Page
  private readonly board: FolderFile
  private readonly uneven: boolean

  private constructor(page: Page, board: FolderFile, file: string, userPanel: boolean) {
    this.page = page
    this.board = board
    // The far view's lines can lie unevenly around the blocks of these.
    this.uneven = /sixty|forty/.test(file)
    this.userPanel = userPanel
    page.on('pageerror', (error) => this.errors.push(error.message))
    page.on('console', (message) => message.type() === 'error' && this.errors.push(message.text()))
  }

  static async open(page: Page, file: string, size: Size, panelOpen: boolean) {
    await page.setViewportSize(size)
    await page.addInitScript((open) => {
      localStorage.setItem('anatomy:map-hint-seen', '1')
      if (localStorage.getItem('anatomy:sidebar') === null) localStorage.setItem('anatomy:sidebar', JSON.stringify({ open, groups: {} }))
    }, panelOpen)
    const board = await openStandInFolder(page, file)
    const session = new Session(page, board, file, panelOpen)
    // A drawer starts closed on every board, so the user opens it.
    if (panelOpen && !(await panel(page).isVisible())) await page.keyboard.press(']')
    await rested(page)
    return session
  }

  private name(thing: Thing): string {
    const lists = { card: this.board.components, line: this.board.relationships, group: this.board['groups'] as { id: string; label: string }[] }
    return lists[thing.kind as keyof typeof lists].find((x) => x.id === thing.id)!.label
  }

  private async shows(thing: Thing, what: string) {
    const side = panel(this.page)
    await expect(side, what).toBeVisible({ timeout: SET_MS })
    const heading = side.getByRole('heading', { level: 2 })
    if (thing.kind === 'bundle') await expect(this.page.locator(`[data-unit="${thing.id}"]`), what).toHaveAttribute('data-on', 'true', { timeout: SET_MS })
    else if (thing.kind === 'mark') {
      await expect(this.page.locator(`[data-mark="${thing.id}"]`), what).toHaveAttribute('data-selected', 'true', { timeout: SET_MS })
      await expect(heading.filter({ hasText: /^(Circle|Arrow|Drawing)/ }), what).toBeVisible({ timeout: SET_MS })
    } else await expect(heading.filter({ hasText: this.name(thing) }), what).toBeVisible({ timeout: SET_MS })
  }

  /** Clicks a thing with a tool, where it stands or dragged near the free edge. Says how far the map moved for it. */
  async click(tool: Tool, near: boolean, choose: (things: Thing[]) => Thing | undefined): Promise<number | undefined> {
    const { page } = this
    // The pen and the arrow lie over the whole map, so the tool comes first.
    await page.keyboard.press(tool)
    let found = await scan(page)
    // Zoomed and dragged away from everything, the user presses Space.
    if (found.things.length === 0) {
      await this.space()
      found = await scan(page)
    }
    let thing = choose(found.things)
    if (thing && near && found.free.right - NEAR - thing.right > 0) {
      const { kind, id } = thing
      const by = found.free.right - NEAR - thing.right
      await this.byHand(() => dragMap(page, by, 0))
      await rested(page)
      found = await scan(page)
      thing = found.things.find((t) => t.kind === kind && t.id === id)
    }
    if (!thing) {
      this.log.push('nothing to click in sight')
      return undefined
    }
    const what = `click the ${thing.kind} ${thing.id} with ${tool === 'v' ? 'Select' : 'the Hand'}${near ? ', near the edge' : ''}`
    this.log.push(what)
    const before = await places(page)
    await page.mouse.click(thing.x, thing.y)
    await this.shows(thing, what)
    await rested(page)
    const after = await places(page)
    const moved = after[0]![0]! - before[0]![0]!
    expectShifted(before, after, moved, what)
    const edge = (await panel(page).boundingBox())!.x
    // Only what the panel would lie over may move the map, and only to the left.
    if (thing.reach <= edge + 0.5) expect(Math.abs(moved), `${what}: moved ${moved}`).toBeLessThanOrEqual(0.5)
    else expect(moved, what).toBeLessThanOrEqual(0.5)
    // A big box that is wider than the room left of the panel cannot clear it.
    if (thing.right > edge + 0.5 && thing.right - thing.left <= edge - found.free.left - NEAR * 2) {
      expect(moved, `${what}: stays under the panel`).toBeLessThan(0)
      expect(thing.right + moved, what).toBeLessThanOrEqual(edge + 1)
    }
    return moved
  }

  async draw(shape: 'circle' | 'scribble' | 'arrow', rnd: () => number) {
    const { page } = this
    const { free } = await scan(page)
    await page.keyboard.press(shape === 'arrow' ? 'a' : 'p')
    const x = free.left + 20 + rnd() * (free.right - free.left - 190)
    const y = free.top + 20 + rnd() * (free.bottom - free.top - 160)
    const points = Array.from({ length: 25 }, (_, i) => {
      const t = i / 24
      if (shape === 'circle') return [x + 60 - 60 * Math.cos(t * Math.PI * 2), y + 40 - 40 * Math.sin(t * Math.PI * 2)] as const
      if (shape === 'arrow') return [x + 130 * t, y + 80 * t] as const
      return [x + 140 * t, y + 40 + 30 * Math.sin(t * 17) + 20 * Math.sin(t * 5)] as const
    })
    const what = `draw ${shape} at ${Math.round(x)},${Math.round(y)}`
    this.log.push(what)
    const marks = page.locator('[data-mark]')
    const had = await marks.count()
    const before = await places(page)
    await page.mouse.move(...points[0]!)
    await page.mouse.down()
    for (const point of points.slice(1)) await page.mouse.move(...point)
    await page.mouse.up()
    await expect(marks, what).toHaveCount(had + 1, { timeout: SET_MS })
    await expect(
      panel(page)
        .getByRole('heading', { level: 2 })
        .filter({ hasText: /^(Circle|Arrow|Drawing)|Arrow| to / }),
      what,
    ).toBeVisible({ timeout: SET_MS })
    await rested(page)
    const drawn = (await page.locator('[data-mark][data-selected="true"]').getAttribute('data-mark'))!
    const after = await places(page, drawn)
    const moved = after[0]![0]! - before[0]![0]!
    expectShifted(before, after, moved, what)
    const edge = (await panel(page).boundingBox())!.x
    if (Math.max(...points.map((p) => p[0])) + 6 <= edge) expect(Math.abs(moved), `${what}: moved ${moved}`).toBeLessThanOrEqual(0.5)
    else expect(moved, what).toBeLessThanOrEqual(0.5)
  }

  async space() {
    this.log.push('Space')
    await pressSpace(this.page)
    await rested(this.page)
    this.moved = false
    if (!this.userPanel) await expect(panel(this.page), 'Space closes the panel').toBeHidden()
    await expectMiddle(this.page, 'after Space', this.uneven)
  }

  private async byHand(act: () => Promise<unknown>) {
    const view = await viewport(this.page)
    await act()
    await rested(this.page)
    this.moved ||= (await viewport(this.page)) !== view
  }

  /**
   * An action that closes a panel that opened by itself. It moves nothing, unless the panel closes over a map that the user
   * has not moved: that one is fitted.
   */
  private async still(what: string, closes: boolean, act: () => Promise<unknown>) {
    this.log.push(what)
    const before = await places(this.page)
    const open = await panel(this.page).isVisible()
    await act()
    await rested(this.page)
    if (!this.moved && open && !(await panel(this.page).isVisible())) await expectMiddle(this.page, what, this.uneven)
    else expectShifted(before, await places(this.page), 0, what)
    if (closes && !this.userPanel) await expect(panel(this.page), what).toBeHidden()
  }

  async escape() {
    // With the pen or the arrow, the first Escape only leaves the tool.
    const tool = await toolOf(this.page)
    await this.still(`Escape (${tool})`, tool === 'select' || tool === 'hand', () => this.page.keyboard.press('Escape'))
  }

  async hover(rnd: () => number) {
    const { things, free } = await scan(this.page)
    const thing = things[Math.floor(rnd() * things.length)]
    const at = thing && rnd() < 0.8 ? thing : { x: free.left + rnd() * (free.right - free.left), y: free.top + rnd() * (free.bottom - free.top) }
    // The wait for a map that stands still is longer than the rest after which the light follows the pointer.
    await this.still(`hover ${Math.round(at.x)},${Math.round(at.y)}`, false, () => this.page.mouse.move(at.x, at.y))
  }

  async clickEmpty(tool: Tool, rnd: () => number) {
    await this.page.keyboard.press(tool)
    const { free } = await scan(this.page)
    const points = Array.from({ length: 40 }, () => ({
      x: free.left + 8 + rnd() * (free.right - free.left - 16),
      y: free.top + 8 + rnd() * (free.bottom - free.top - 16),
    }))
    const at = await this.page.evaluate((tried) => {
      const boxes = [...document.querySelectorAll('.react-flow__node, [data-mark]')].map((el) => el.getBoundingClientRect())
      return tried.find((p) => {
        const hit = document.elementFromPoint(p.x, p.y)
        return hit?.matches('.react-flow__pane') && !boxes.some((r) => p.x > r.left - 8 && p.x < r.right + 8 && p.y > r.top - 8 && p.y < r.bottom + 8)
      })
    }, points)
    if (!at) return this.log.push('no empty spot in sight')
    await this.still(`click the empty map at ${Math.round(at.x)},${Math.round(at.y)}`, true, () => this.page.mouse.click(at.x, at.y))
  }

  async zoom(rnd: () => number) {
    const { page } = this
    const { free } = await scan(page)
    const view = await viewport(page)
    if (rnd() < 0.6) {
      const key = rnd() < 0.5 ? '+' : '-'
      const times = 1 + Math.floor(rnd() * 3)
      this.log.push(`press ${key} ${times} times`)
      for (let i = 0; i < times; i++) await page.keyboard.press(key)
    } else {
      const by = Math.round((rnd() - 0.5) * 600)
      this.log.push(`wheel ${by}`)
      await page.mouse.move(free.left + (free.right - free.left) * rnd(), free.top + (free.bottom - free.top) * rnd())
      await page.mouse.wheel(0, by)
    }
    await rested(page)
    this.moved ||= (await viewport(page)) !== view
  }

  async drag(rnd: () => number) {
    const [dx, dy] = [Math.round((rnd() - 0.5) * 600), Math.round((rnd() - 0.5) * 400)]
    this.log.push(`drag the map by ${dx},${dy}`)
    await this.byHand(() => dragMap(this.page, dx, dy))
  }

  async toggle() {
    this.log.push('press ] for the panel')
    await this.page.keyboard.press(']')
    await rested(this.page)
    this.userPanel = await panel(this.page).isVisible()
  }

  /** Runs the actions, and after each looks for errors. A failure says the seed and what was done, so it can be played again. */
  async run(steps: (() => Promise<unknown>)[]) {
    try {
      for (const step of steps) {
        await step()
        if (!(await panel(this.page).isVisible())) this.userPanel = false
        expect(this.errors).toEqual([])
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`STRESS_SEED=${SEED}, after:\n${this.log.map((line, i) => `  ${i + 1}. ${line}`).join('\n')}\n${message}`, { cause: error })
    }
  }

  /** `count` actions in the order that the seed gives. */
  mixed(name: string, count: number) {
    const rnd = numbers(name)
    const tool = (): Tool => (rnd() < 0.5 ? 'v' : 'h')
    const pick = (things: Thing[]) => {
      // By kind first, so the few big boxes and drawings are clicked as often as the many cards.
      const kinds = [...new Set(things.map((t) => t.kind))]
      const kind = kinds[Math.floor(rnd() * kinds.length)]
      const of = things.filter((t) => t.kind === kind)
      return of[Math.floor(rnd() * of.length)]
    }
    const click = () => this.click(tool(), rnd() < 0.4, pick)
    const draw = () => this.draw((['circle', 'scribble', 'arrow'] as const)[Math.floor(rnd() * 3)]!, rnd)
    const space = () => this.space()
    // The share of each action, so even a short run has every one of them.
    const bag = [
      ...[click, click, click, click, click],
      ...[draw, draw],
      ...[space, space],
      () => this.escape(),
      () => this.hover(rnd),
      () => this.zoom(rnd),
      () => this.clickEmpty(tool(), rnd),
      () => this.drag(rnd),
      () => this.toggle(),
    ]
    const steps = Array.from({ length: count }, (_, i) => bag[i % bag.length]!)
    for (let i = steps.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[steps[i], steps[j]] = [steps[j]!, steps[i]!]
    }
    return this.run(steps)
  }
}

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

/** Mixed actions on one board and one page load. */
function mix(file: string, size: Size, panelOpen: boolean, count: number) {
  const name = `${file.split('/').pop()!.replace('.board.json', '')} at ${size.width} wide, panel ${panelOpen ? 'open' : 'closed'}`
  test(`mixed actions: ${name}`, async ({ page }) => {
    test.setTimeout(LONG ? 15 * 60_000 : 60_000)
    const session = await Session.open(page, file, size, panelOpen)
    await session.mixed(name, count)
    if (LONG) console.log(`${name}: ${session.log.length} actions`)
  })
}

if (LONG) {
  const sizes = [
    { width: 1440, height: 900 },
    { width: 1211, height: 800 },
    { width: 1024, height: 768 },
  ]
  for (const file of MAP_BOARDS) for (const size of sizes) for (const panelOpen of [false, true]) mix(file, size, panelOpen, ACTIONS)
} else {
  // At 1024 the panel is a drawer. Each tool clicks a card and a line far from its edge and near it.
  test('Select and the Hand, far from the drawer and near it, at 1024 wide', async ({ page }) => {
    const session = await Session.open(page, REFUND, { width: 1024, height: 768 }, false)
    const leftmost = (kind: Kind) => (things: Thing[]) => things.filter((t) => t.kind === kind).sort((a, b) => a.reach - b.reach)[0]
    await session.run(
      (['card', 'line'] as const).flatMap((kind) =>
        (
          [
            ['v', false],
            ['h', true],
            ['v', true],
            ['h', false],
          ] as const
        ).flatMap(([tool, near]) => [
          () => session.space(),
          async () => {
            const moved = await session.click(tool, near, leftmost(kind))
            if (near) expect(moved).toBeLessThan(0)
            else expect(moved).toBe(0)
          },
          () => session.escape(),
        ]),
      ),
    )
  })
  mix(SHORTENER, { width: 1440, height: 900 }, false, 15)
  mix(SIXTY, { width: 1211, height: 800 }, true, 15)
}
