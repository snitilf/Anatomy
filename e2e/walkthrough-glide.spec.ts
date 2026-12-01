import { readFileSync, writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { nextFrame, open, openStandInFolder, pickPart, viewport, writeStandInFile } from './helpers.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const CLAUDE = 'src/examples/claude-code-harness.board.json'
const LLM = 'src/examples/how-an-llm-works.board.json'
const SIXTY_WALK = 'e2e/fixtures/sixty-parts-walkthrough.board.json'
const WORST = 'e2e/fixtures/worst-text.board.json'

interface RawBoard {
  components: { id: string }[]
  relationships: { id: string; from: string; to: string }[]
  scenarios: { id: string; title: string; steps: { highlight: string[] }[] }[]
}
const raw = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as RawBoard

/** The parts a step is about: what it names, and both ends of every line it follows. */
function focusOf(board: RawBoard, highlight: readonly string[]): string[] {
  const ids = new Set<string>()
  for (const id of highlight) {
    ids.add(id)
    const r = board.relationships.find((x) => x.id === id)
    if (r) {
      ids.add(r.from)
      ids.add(r.to)
    }
  }
  return [...ids].filter((id) => board.components.some((c) => c.id === id))
}

/** Records every value the map's camera state attribute takes from here on, and when it took it. */
async function watchCamera(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __camera?: string[]; __cameraAt?: number[] }
    const el = document.querySelector('.react-flow')
    if (!el) return
    w.__camera = [el.getAttribute('data-camera') ?? '']
    w.__cameraAt = [performance.now()]
    new MutationObserver(() => {
      const now = el.getAttribute('data-camera') ?? ''
      const seen = w.__camera
      if (seen && seen[seen.length - 1] !== now) {
        seen.push(now)
        w.__cameraAt?.push(performance.now())
      }
    }).observe(el, { attributes: true, attributeFilter: ['data-camera'] })
  })
}

const cameraStates = (page: Page) => page.evaluate(() => (window as unknown as { __camera?: string[] }).__camera ?? [])

/** How long each recorded glide lasted, from `gliding` to the next `settled`, in milliseconds. */
const glideTimes = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __camera?: string[]; __cameraAt?: number[] }
    const states = w.__camera ?? []
    const at = w.__cameraAt ?? []
    return states.flatMap((s, i) => (s === 'gliding' && states[i + 1] === 'settled' ? [at[i + 1]! - at[i]!] : []))
  })

/** Waits on the map's settled state attribute, never on a clock. */
const settled = (page: Page) => expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')

/**
 * Which of these parts show whole in the free area of the map now: inside its sides, below the notices, and above the
 * bottom controls with the toast slot over them, and 16 px above the walkthrough bar while it shows, as it is laid out.
 * The same area the camera frames in.
 */
const inside = (page: Page, ids: readonly string[]) =>
  page.evaluate((ids: readonly string[]) => {
    const el = document.querySelector<HTMLElement>('.react-flow')!
    const map = el.getBoundingClientRect()
    const shown = (r: DOMRect) => r.width > 0 && r.height > 0
    let top = map.top
    for (const n of document.querySelectorAll('[data-notices] > *')) {
      const r = n.getBoundingClientRect()
      if (shown(r) && r.bottom > map.top) top = Math.max(top, r.bottom + 8)
    }
    // The toolbars at the bottom, the toast slot of 46 px above them, and any note or detail notice.
    let bottom = map.bottom - 48
    for (const n of el.querySelectorAll('[role="toolbar"]')) {
      if (n.closest('.react-flow__viewport')) continue
      const r = n.getBoundingClientRect()
      if (shown(r) && r.top < map.bottom) bottom = Math.min(bottom, r.top - 8)
    }
    bottom -= 46
    for (const n of el.querySelectorAll('[role="note"], [data-testid="hidden-detail"]')) {
      if (n.closest('.react-flow__viewport')) continue
      const r = n.getBoundingClientRect()
      if (shown(r) && r.top < map.bottom) bottom = Math.min(bottom, r.top - 8)
    }
    const bar = document.querySelector<HTMLElement>('[data-covers-map]')
    const host = bar?.offsetParent as HTMLElement | null | undefined
    if (bar && host) bottom = Math.min(bottom, host.getBoundingClientRect().top + host.clientTop + bar.offsetTop - 16)
    return Object.fromEntries(
      ids.map((id) => {
        const r = document.querySelector(`.react-flow__node-card[data-id="${id}"]`)?.getBoundingClientRect()
        return [id, !!r && r.left >= map.left - 1 && r.right <= map.right + 1 && r.top >= top - 1 && r.bottom <= bottom + 1]
      }),
    )
  }, ids)

/**
 * Which of these parts would show whole in the free area at another viewport, such as the one the camera left: the same
 * check as `inside`, with each card placed by where it is on the board and the zoom and pan of that viewport.
 */
const insideAt = (page: Page, ids: readonly string[], transform: string) =>
  page.evaluate(
    ([ids, transform]: readonly [readonly string[], string]) => {
      const el = document.querySelector<HTMLElement>('.react-flow')!
      const map = el.getBoundingClientRect()
      const [, tx, ty, zoom] = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(transform)!.map(Number) as [number, number, number, number]
      const shown = (r: DOMRect) => r.width > 0 && r.height > 0
      let top = map.top
      for (const n of document.querySelectorAll('[data-notices] > *')) {
        const r = n.getBoundingClientRect()
        if (shown(r) && r.bottom > map.top) top = Math.max(top, r.bottom + 8)
      }
      let bottom = map.bottom - 48
      for (const n of el.querySelectorAll('[role="toolbar"]')) {
        if (n.closest('.react-flow__viewport')) continue
        const r = n.getBoundingClientRect()
        if (shown(r) && r.top < map.bottom) bottom = Math.min(bottom, r.top - 8)
      }
      bottom -= 46
      for (const n of el.querySelectorAll('[role="note"], [data-testid="hidden-detail"]')) {
        if (n.closest('.react-flow__viewport')) continue
        const r = n.getBoundingClientRect()
        if (shown(r) && r.top < map.bottom) bottom = Math.min(bottom, r.top - 8)
      }
      const bar = document.querySelector<HTMLElement>('[data-covers-map]')
      const host = bar?.offsetParent as HTMLElement | null | undefined
      if (bar && host) bottom = Math.min(bottom, host.getBoundingClientRect().top + host.clientTop + bar.offsetTop - 16)
      return Object.fromEntries(
        ids.map((id) => {
          const node = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`)
          const at = /translate\(([-\d.e]+)px, ([-\d.e]+)px\)/.exec(node?.style.transform ?? '')
          if (!node || !at) return [id, false]
          const left = map.left + Number(at[1]) * zoom + tx
          const up = map.top + Number(at[2]) * zoom + ty
          const right = left + node.offsetWidth * zoom
          const down = up + node.offsetHeight * zoom
          return [id, left >= map.left && right <= map.right && up >= top && down <= bottom]
        }),
      )
    },
    [ids, transform] as const,
  )

/** Zooms the map in around its middle with the wheel, the way a reader does, and waits for the view to stand still. */
async function zoomIn(page: Page, times: number) {
  const map = (await page.locator('.react-flow').boundingBox())!
  const before = await viewport(page)
  await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
  for (let i = 0; i < times; i++) await page.mouse.wheel(0, -120)
  await expect.poll(() => viewport(page)).not.toBe(before)
  let last = ''
  for (let same = 0; same < 3;) {
    await nextFrame(page)
    const now = await viewport(page)
    same = now === last ? same + 1 : 0
    last = now
  }
}

/** What every tile a walkthrough step lights says in the far view: its own name, a tag above it, or both. */
const litTiles = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.react-flow__node')]
      .filter((n) => n.querySelector('[data-card][data-highlighted]'))
      .map((n) => ({
        id: n.getAttribute('data-id') ?? '',
        named: n.querySelector('[data-card]')!.hasAttribute('data-tile-name'),
        tag: !!n.querySelector('[data-name-tag]') && getComputedStyle(n.querySelector('[data-name-tag]')!).display !== 'none',
      })),
  )

/** Where each group name of the far view sits on the board, by group label. */
const groupNames = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>('[data-far-label]')].map((b) => [b.title, `${b.parentElement!.style.left} ${b.parentElement!.style.top}`]),
    ),
  )

const allInside = async (page: Page, board: RawBoard, highlight: readonly string[], where: string) => {
  const found = await inside(page, focusOf(board, highlight))
  for (const [id, ok] of Object.entries(found)) expect(ok, `${id} in view ${where}`).toBe(true)
}

interface DrawSample {
  dash: string
  inline: string
  length: number
  running: number
  from: number
  easing: string
  duration: number
  marker: string
  camera: string
  label: number
  labelHidden: boolean
}

/** Records how a line looks each time its style changes while its draw runs: its dash on screen and the draw itself. */
async function watchDraw(page: Page, id: string) {
  await page.evaluate((id) => {
    const w = window as unknown as { __draw?: unknown[] }
    const path = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`)
    if (!path) return
    const label = document.querySelector<HTMLElement>(`[data-label][data-edge="${id}"]`)
    w.__draw = []
    new MutationObserver(() => {
      const running = path.getAnimations()
      if (running.length === 0) return
      const effect = running[0]!.effect as KeyframeEffect
      w.__draw?.push({
        dash: getComputedStyle(path).strokeDasharray,
        inline: path.style.strokeDasharray,
        length: path.getTotalLength(),
        running: running.length,
        from: parseFloat(String(effect.getKeyframes()[0]?.strokeDashoffset ?? '0')),
        easing: effect.getTiming().easing ?? '',
        duration: Number(effect.getTiming().duration),
        marker: getComputedStyle(path).markerEnd,
        camera: document.querySelector('[data-camera]')?.getAttribute('data-camera') ?? '',
        label: Number(label ? getComputedStyle(label).opacity : 1),
        labelHidden: label ? getComputedStyle(label).visibility === 'hidden' : false,
      })
    }).observe(path, { attributes: true, attributeFilter: ['style'] })
  }, id)
}

const drawSamples = (page: Page) => page.evaluate(() => ((window as unknown as { __draw?: unknown[] }).__draw ?? []) as DrawSample[])

/** The lengths of a dash pattern as the browser reports it, such as `6px, 4px`. */
const lengths = (dash: string) =>
  dash === 'none'
    ? []
    : dash
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((n) => parseFloat(n))

/** The map's zoom now. */
const zoomNow = (page: Page) => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a)

/** Starts a walkthrough with the keyboard: the command menu, then Enter. */
async function play(page: Page, title: string) {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill(`Play ${title}`)
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  const bar = page.getByRole('region', { name: `Walkthrough: ${title}` })
  await expect(bar).toBeVisible()
  return bar
}

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  for (const [name, file, scenarioId, size] of [
    ['url shortener', SHORTENER, 's-create-link', undefined],
    ['refund approval', REFUND, 'approve-and-pay', undefined],
    ['claude code harness', CLAUDE, 'fix-a-failing-test', undefined],
    ['large language model', LLM, 'prompt-to-first-token', undefined],
    ['claude code harness at 1440', CLAUDE, 'fix-a-failing-test', { width: 1440, height: 900 }],
    // In the far view, but every tile is wide enough to carry its own name, so nothing needs a closer look.
    ['claude code harness at 1024', CLAUDE, 'fix-a-failing-test', { width: 1024, height: 768 }],
  ] as const) {
    test(`a step moves the camera only when the bar or an edge hides its parts: ${name}`, async ({ page }) => {
      if (size) await page.setViewportSize(size)
      const board = raw(file)
      const scenario = board.scenarios.find((s) => s.id === scenarioId)!
      await open(page, file)
      await watchCamera(page)
      let still = 0
      let moves = 0
      let before = await viewport(page)
      const bar = await play(page, scenario.title)
      for (const [index, step] of scenario.steps.entries()) {
        if (index > 0) {
          before = await viewport(page)
          await page.keyboard.press('ArrowRight')
        }
        await expect(bar.getByText(`Step ${index + 1} of ${scenario.steps.length}`)).toBeVisible()
        await settled(page)
        const ids = focusOf(board, step.highlight)
        const now = await viewport(page)
        if (now === before) {
          still++
        } else {
          moves++
          // It moved, so at the view it left some part of the step was outside the free area the bar leaves.
          const was = await insideAt(page, ids, before)
          expect(
            Object.values(was).some((ok) => !ok),
            `step ${index + 1} of ${name} moved with every part in view`,
          ).toBe(true)
        }
        await allInside(page, board, step.highlight, `at step ${index + 1} of ${name}`)
      }
      // Every glide was one glide per move: no step glided twice or queued a second move.
      expect((await cameraStates(page)).filter((s) => s === 'gliding').length).toBe(moves)
      // Most steps of a fitted board find their parts already clear of the bar.
      expect(still, `steps that left the camera still on ${name}`).toBeGreaterThan(0)
    })
  }

  test('a step whose targets are out of view glides to them', async ({ page }) => {
    const board = raw(REFUND)
    const scenario = board.scenarios.find((s) => s.id === 'approve-and-pay')!
    await open(page, REFUND)
    // A reader zooms in on one part, so the first step's parts are out of view.
    await pickPart(page, 'payout-ledger')
    const out = await inside(page, focusOf(board, scenario.steps[0]!.highlight))
    expect(Object.values(out).some((ok) => !ok)).toBe(true)
    await watchCamera(page)
    await play(page, scenario.title)
    await settled(page)
    // The camera glided, and the glide took about 300 ms, not no time at all: timed by the page, between the two states.
    expect(await cameraStates(page)).toEqual(['settled', 'gliding', 'settled'])
    const [glide] = await glideTimes(page)
    expect(glide).toBeGreaterThanOrEqual(250)
    await allInside(page, board, scenario.steps[0]!.highlight, 'after the glide')
  })

  test('a second step mid-glide retargets the glide, it does not queue a second move', async ({ page }) => {
    const board = raw(SIXTY_WALK)
    const scenario = board.scenarios[0]!
    await open(page, SIXTY_WALK)
    const bar = await play(page, scenario.title)
    await settled(page)
    // A reader zooms in around the middle, so the steps' parts are out of view.
    await zoomIn(page, 12)
    // Both steps' parts are out of view, so each step on its own would glide.
    for (const index of [1, 2]) {
      const out = await inside(page, focusOf(board, scenario.steps[index]!.highlight))
      expect(
        Object.values(out).some((ok) => !ok),
        `step ${index + 1} out of view`,
      ).toBe(true)
    }
    await watchCamera(page)
    const seen = (await cameraStates(page)).length
    // The second press arrives while the first step's glide is in flight: the page sends it the moment the map says
    // `gliding`, so a busy test runner cannot let the glide land in between.
    const second = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          const map = document.querySelector('.react-flow')!
          const press = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
          const watch = new MutationObserver(() => {
            if (map.getAttribute('data-camera') !== 'gliding') return
            watch.disconnect()
            press()
            resolve(map.getAttribute('data-camera') ?? '')
          })
          watch.observe(map, { attributes: true, attributeFilter: ['data-camera'] })
          press()
        }),
    )
    expect(second).toBe('gliding')
    await expect(bar.getByText('Step 3 of 4')).toBeVisible()
    await settled(page)
    // One glide served both presses: the second retargeted it, or found its targets in the frame it was already
    // heading for. Either way the camera never finished one move and then ran another.
    const states = await cameraStates(page)
    expect(states.slice(seen)).toEqual(['gliding', 'settled'])
    await allInside(page, board, scenario.steps[2]!.highlight, 'after the retarget')
  })

  test('a reader who takes over mid-glide stops it, and the next step is judged where the camera is', async ({ page }, info) => {
    // The refund board with a walkthrough of two steps: the whole board, then one part.
    const board = raw(REFUND)
    const walk = {
      id: 'whole-then-one',
      title: 'Whole then one',
      steps: [
        { caption: 'The whole board.', highlight: [] },
        { caption: 'The ledger.', highlight: ['payout-ledger'] },
      ],
    }
    const file = info.outputPath('whole-then-one.board.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(REFUND, 'utf8')), scenarios: [walk] }))
    await open(page, file)
    // A reader zooms in, so the first step, the whole board, has to glide out.
    await zoomIn(page, 6)
    const map = page.locator('.react-flow')
    await page.keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    await menu.getByRole('combobox').fill(`Play ${walk.title}`)
    await page.keyboard.press('Enter')
    await expect(map).toHaveAttribute('data-camera', 'gliding')
    // The reader wheels in on the corner away from the ledger, mid-glide. The glide is over at once.
    const box = (await map.boundingBox())!
    const ledger = (await page.locator('.react-flow__node-card[data-id="payout-ledger"]').boundingBox())!
    const corner = {
      x: ledger.x + ledger.width / 2 < box.x + box.width / 2 ? box.x + box.width - 40 : box.x + 40,
      y: ledger.y + ledger.height / 2 < box.y + box.height / 2 ? box.y + box.height - 120 : box.y + 120,
    }
    // Six wheel notches in one go, so they land well inside the 300 ms glide, and the camera state read at once after them.
    const state = await page.evaluate(({ x, y }) => {
      const el = document.querySelector('.react-flow')!
      for (let i = 0; i < 6; i++) el.dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, deltaY: -120, bubbles: true, cancelable: true }))
      return el.getAttribute('data-camera')
    }, corner)
    expect(state).toBe('settled')
    expect(Object.values(await inside(page, ['payout-ledger']))).toEqual([false])
    // The next step is judged where the camera is now, not where the stopped glide was going: it brings the ledger in.
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('region', { name: `Walkthrough: ${walk.title}` }).getByText('Step 2 of 2')).toBeVisible()
    await settled(page)
    await allInside(page, board, ['payout-ledger'], 'after the reader took over')
  })

  test('a whole-board step on a view that already shows the whole board above the bar marks no glide', async ({ page }, info) => {
    // Two whole-board steps with captions of one length, so the bar keeps its height: the first fits the board above
    // the bar, and the second finds the camera there already.
    const walk = {
      id: 'whole-twice',
      title: 'Whole twice',
      steps: [
        { caption: 'The whole board.', highlight: [] },
        { caption: 'The whole board!', highlight: [] },
      ],
    }
    const file = info.outputPath('whole-twice.board.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(SIXTY_WALK, 'utf8')), scenarios: [walk] }))
    await open(page, file)
    const bar = await play(page, walk.title)
    await settled(page)
    const before = await viewport(page)
    await watchCamera(page)
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 2')).toBeVisible()
    await settled(page)
    expect(await cameraStates(page)).toEqual(['settled'])
    expect(await viewport(page)).toBe(before)
  })

  for (const [name, file, size, glides] of [
    // The whole board already shows above the bar: the step that names nothing leaves it there. The sidebar is docked at
    // 1100 px, so the map is as narrow as it was beside the sidebar at 1024 px, and the board fits by its width.
    ['large language model', LLM, { width: 1100, height: 768 }, ['settled']],
    ['refund approval', REFUND, { width: 1100, height: 768 }, ['settled']],
    // The bottom of the board lies where the bar comes: the step fits the whole board above it, in one glide. At mid width the
    // map has the whole window, so the fit is bound by height and the board reaches the bar, as it does at 1440.
    ['refund approval', REFUND, { width: 1024, height: 768 }, ['settled', 'gliding', 'settled']],
    ['refund approval', REFUND, { width: 1440, height: 900 }, ['settled', 'gliding', 'settled']],
  ] as const) {
    test(`a first step that names nothing moves only when the bar hides part of the board: ${name} at ${size.width}x${size.height}`, async ({ page }, info) => {
      if (size.width === 1100) await page.addInitScript(() => window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: 440 })))
      await page.setViewportSize(size)
      const board = JSON.parse(readFileSync(file, 'utf8')) as RawBoard & { scenarios: { steps: { caption: string; highlight: string[] }[] }[] }
      const [walk, ...rest] = board.scenarios
      const whole = { ...walk!, steps: [{ caption: 'The whole board, end to end.', highlight: [] }, ...walk!.steps] }
      const copy = info.outputPath('whole-first.board.json')
      writeFileSync(copy, JSON.stringify({ ...board, scenarios: [whole, ...rest] }))
      await open(page, copy)
      await watchCamera(page)
      const bar = await play(page, whole.title)
      await expect(bar.getByText(`Step 1 of ${whole.steps.length}`)).toBeVisible()
      await settled(page)
      expect(await cameraStates(page)).toEqual(glides)
      await allInside(
        page,
        board,
        board.components.map((c) => c.id),
        'at the whole-board step',
      )
    })
  }

  test('a dashed line draws in its own dash, starting and landing softly', async ({ page }) => {
    // The harness at its full size: step 2 follows "loop-to-context", which stores into the context, a dashed kind.
    await open(page, CLAUDE)
    const bar = await play(page, 'Fix a failing test')
    await settled(page)
    await watchDraw(page, 'loop-to-context')
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 6')).toBeVisible()
    const path = page.locator('.react-flow__edge[data-id="loop-to-context"] path.react-flow__edge-path')
    await expect(path).toHaveAttribute('data-drawn', 'done')
    const [first] = await drawSamples(page)
    expect(first, 'the draw ran').toBeDefined()
    // One draw runs, and it starts hidden, so the line comes in from its source.
    expect(first!.running).toBe(1)
    expect(first!.from).toBeGreaterThan(0)
    // While it draws, the line is already in its own dash: the kind never reads wrong, and nothing snaps at the end.
    expect(lengths(first!.dash).slice(0, 2)).toEqual([6, 4])
    expect(first!.easing).toBe('cubic-bezier(0.4, 0, 0.2, 1)')
    // The arrowhead is not there while the tip travels, and the duration follows the length of the line.
    expect(first!.marker).toBe('none')
    expect(first!.duration).toBeGreaterThanOrEqual(240)
    expect(first!.duration).toBeLessThanOrEqual(520)
    expect(await path.evaluate((el) => getComputedStyle(el).strokeDasharray)).toBe('6px, 4px')
    // The arrowhead arrives when the tip lands.
    expect(await path.evaluate((el) => getComputedStyle(el).markerEnd)).not.toBe('none')
  })

  test('a line that follows a zooming camera draws after the glide lands, at the zoom it landed on', async ({ page }) => {
    // The Anatomy example at 1024 opens in the far view, and its first step zooms in on the agent writing the board file.
    // The window is short, because the map has the whole panel and a taller one would fit the board above the far view.
    await page.setViewportSize({ width: 1024, height: 520 })
    await open(page, 'src/examples/anatomy.board.json')
    await expect(page.locator('[data-far]')).toHaveCount(1)
    await watchCamera(page)
    await watchDraw(page, 'agent-writes-file')
    const label = page.locator('[data-label][data-edge="agent-writes-file"]')
    // While the camera glides the line is hidden, and so is its label: no label floats without its line.
    await page.evaluate(() => {
      const w = window as unknown as { __labelDuringGlide?: boolean[] }
      w.__labelDuringGlide = []
      const label = document.querySelector<HTMLElement>('[data-label][data-edge="agent-writes-file"]')!
      new MutationObserver(() => {
        const map = document.querySelector('.react-flow')!
        if (map.getAttribute('data-camera') === 'gliding') w.__labelDuringGlide!.push(getComputedStyle(label).visibility === 'hidden')
      }).observe(document.querySelector('.react-flow')!, { attributes: true, attributeFilter: ['data-camera'] })
      const tick = () => {
        if (document.querySelector('.react-flow')!.getAttribute('data-camera') === 'gliding')
          w.__labelDuringGlide!.push(getComputedStyle(label).visibility === 'hidden')
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    const before = await zoomNow(page)
    await play(page, 'Open a board')
    await settled(page)
    expect(await cameraStates(page)).toEqual(['settled', 'gliding', 'settled'])
    const after = await zoomNow(page)
    expect(after).toBeGreaterThan(before)
    const [first] = await drawSamples(page)
    expect(first, 'the draw ran').toBeDefined()
    // The part the draw hides covers the whole line, in the path's own units: the map zooms with a CSS transform, which
    // the dash does not follow, so a pattern measured at the zoom would leave the end of the line showing before the draw.
    expect(first!.from).toBeGreaterThanOrEqual(first!.length - 1)
    // The draw starts once the camera has landed, never during the glide.
    expect(first!.camera).toBe('settled')
    // The label arrives with its line: it is hidden during the glide, shows and fades in as the draw starts, and rests whole.
    const during = await page.evaluate(() => (window as unknown as { __labelDuringGlide: boolean[] }).__labelDuringGlide)
    expect(during.length).toBeGreaterThan(0)
    expect(during.every(Boolean)).toBe(true)
    expect(first!.labelHidden).toBe(false)
    expect(first!.label).toBeLessThan(1)
    const path = page.locator('.react-flow__edge[data-id="agent-writes-file"] path.react-flow__edge-path')
    await expect(path).toHaveAttribute('data-drawn', 'done')
    expect(await label.evaluate((el) => el.style.visibility)).toBe('')
    expect(await label.evaluate((el) => el.getAnimations().length)).toBe(0)
    expect(await label.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  })

  test("in the far view a followed line still draws, and rests in the far view's solid ink", async ({ page }) => {
    // The harness at 1024 opens in the far view, and its steps never move the camera. The window is short, as above.
    await page.setViewportSize({ width: 1024, height: 576 })
    await open(page, CLAUDE)
    await expect(page.locator('[data-far]')).toHaveCount(1)
    const bar = await play(page, 'Fix a failing test')
    await settled(page)
    await watchDraw(page, 'loop-to-context')
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 6')).toBeVisible()
    const path = page.locator('.react-flow__edge[data-id="loop-to-context"] path.react-flow__edge-path')
    await expect(path).toHaveAttribute('data-drawn', 'done')
    const [first] = await drawSamples(page)
    expect(first, 'the draw ran').toBeDefined()
    // The far view's solid line does not cover the draw: the pattern that hides the rest of the line shows.
    expect(first!.dash).not.toBe('none')
    expect(await path.evaluate((el) => getComputedStyle(el).strokeDasharray)).toBe('none')
  })

  test('a line whose kind changes in a new revision keeps the new dash after the step', async ({ page }) => {
    const board = await openStandInFolder(page, REFUND)
    const bar = await play(page, 'Approve and pay')
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 5')).toBeVisible()
    const path = page.locator('.react-flow__edge[data-id="request-to-policy-check"] path.react-flow__edge-path')
    await expect(path).toHaveAttribute('data-drawn', 'done')
    expect(await path.evaluate((el) => getComputedStyle(el).strokeDasharray)).toBe('none')
    // The agent writes a new revision in which the followed line stores into the policy check: a dashed kind.
    const next = structuredClone(board)
    next.revision += 1
    next.relationships = next.relationships.map((r) => (r.id === 'request-to-policy-check' ? { ...r, kind: 'stores-in' } : r))
    await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
    await expect(page.getByRole('status', { name: 'Revision update' })).toBeVisible({ timeout: 15_000 })
    // The walkthrough moves on (or has ended), and the line keeps the dash of its new kind.
    if (await bar.isVisible()) await page.keyboard.press('ArrowRight')
    await expect.poll(() => path.evaluate((el) => getComputedStyle(el).strokeDasharray)).toBe('6px, 4px')
  })

  test('the followed line draws once and then rests', async ({ page }) => {
    const board = raw(REFUND)
    const scenario = board.scenarios.find((s) => s.id === 'approve-and-pay')!
    await open(page, REFUND)
    const bar = await play(page, scenario.title)
    // Step 2 follows two lines. Their ink and dash before the draw, to compare with after it.
    const before = await page.evaluate(() =>
      Object.fromEntries(
        ['request-to-policy-check', 'limit-to-policy-check'].map((id) => {
          const path = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`)
          return [id, path ? getComputedStyle(path).strokeDasharray : '']
        }),
      ),
    )
    await watchDraw(page, 'request-to-policy-check')
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 5')).toBeVisible()
    await settled(page)
    // It really drew: one animation ran, and it started with the line hidden.
    const [first] = await drawSamples(page)
    expect(first?.running).toBe(1)
    expect(first?.from).toBeGreaterThan(0)
    for (const id of ['request-to-policy-check', 'limit-to-policy-check']) {
      const path = page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`)
      // The end state of the draw, by attribute: the line is whole.
      await expect(path).toHaveAttribute('data-drawn', 'done')
      // It rests: nothing on it keeps animating, and it keeps the ink and dash it had.
      expect(await path.evaluate((el) => el.getAnimations().length)).toBe(0)
      expect(await path.evaluate((el) => getComputedStyle(el).strokeDasharray)).toBe(before[id])
      expect(await path.evaluate((el) => getComputedStyle(el).strokeDashoffset)).toBe('0px')
      // Nothing of the draw is left on the path: not the hidden state, not the missing arrowhead.
      expect(await path.evaluate((el) => (el as SVGPathElement).style.visibility)).toBe('')
      expect(await path.evaluate((el) => (el as SVGPathElement).style.markerEnd)).toBe('')
    }
  })

  test('a new step ends the draw of the last one', async ({ page }) => {
    const board = raw(REFUND)
    const scenario = board.scenarios.find((s) => s.id === 'approve-and-pay')!
    await open(page, REFUND)
    const bar = await play(page, scenario.title)
    // Step 2 follows these lines. Step 3 follows neither, and comes before the first draw has finished.
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 3 of 5')).toBeVisible()
    for (const id of ['request-to-policy-check', 'limit-to-policy-check']) {
      const path = page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`)
      await expect(path).not.toHaveAttribute('data-drawn', /.*/)
      expect(await path.evaluate((el) => el.getAnimations().length)).toBe(0)
      expect(await path.evaluate((el) => (el as SVGPathElement).style.visibility)).toBe('')
      expect(await path.evaluate((el) => getComputedStyle(el).strokeDashoffset)).toBe('0px')
      // Nor is the label left hidden or part way faded.
      const label = page.locator(`[data-label][data-edge="${id}"]`)
      expect(await label.evaluate((el) => el.style.visibility)).toBe('')
      expect(await label.evaluate((el) => el.getAnimations().length)).toBe(0)
      expect(await label.evaluate((el) => getComputedStyle(el).opacity)).not.toBe('0')
    }
  })

  for (const [name, file, scenarioId, stepIndex, litParts, dimmedPart, lines] of [
    [
      'claude code harness',
      CLAUDE,
      'fix-a-failing-test',
      1,
      ['agent-loop', 'model', 'context-window'],
      'permission-check',
      ['loop-to-context', 'loop-calls-model'],
    ],
    ['large language model', LLM, 'prompt-to-first-token', 0, ['tokenizer', 'context-window'], 'feed-forward', ['tokenizer-to-context']],
  ] as const) {
    test(`a step lights both ends of the lines it follows, with their labels: ${name}`, async ({ page }) => {
      const board = raw(file)
      const scenario = board.scenarios.find((s) => s.id === scenarioId)!
      await open(page, file)
      const bar = await play(page, scenario.title)
      for (let i = 0; i < stepIndex; i++) {
        await page.keyboard.press('ArrowRight')
        await expect(bar.getByText(`Step ${i + 2} of ${scenario.steps.length}`)).toBeVisible()
      }
      await settled(page)
      // Every part the step lights, named or only the end of a followed line.
      for (const id of litParts) await expect(page.locator(`.react-flow__node-card[data-id="${id}"] [data-card]`)).toHaveAttribute('data-highlighted', 'true')
      // A part the step is not about stays dimmed.
      await expect(page.locator(`.react-flow__node-card[data-id="${dimmedPart}"] [data-card]`)).toHaveAttribute('data-dimmed', 'true')
      // The followed lines are lit, and their labels show whole.
      for (const id of lines) {
        await expect(page.locator(`.react-flow__edge[data-id="${id}"] g[data-edge]`)).toHaveAttribute('data-highlighted', 'true')
        const label = page.locator(`[data-label][data-edge="${id}"]`)
        // The label fades in as its line draws, so it is whole once the draw is done.
        await expect(page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`)).toHaveAttribute('data-drawn', 'done')
        await expect(label).toBeVisible()
        await expect(label).toHaveCSS('opacity', '1')
      }
    })
  }

  for (const [name, width, height, namedBranch, docked] of [
    ['wide tiles name themselves', 1024, 576, true, undefined],
    // 1100 px with the sidebar docked at its widest leaves a map of 562 px, about what a 900 px window gave when the sidebar sat beside it.
    ['narrow tiles are framed until they read', 1100, 700, false, 520],
  ] as const) {
    test(`a lit tile never carries both its own name and a tag above it: ${name}`, async ({ page }) => {
      if (docked) await page.addInitScript((w) => window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: w })), docked)
      await page.setViewportSize({ width, height })
      // The worst-text board: every card is wide, so just above the far view's small end its lit tiles name
      // themselves, and just below that size they are too narrow to. Both windows open in the far view.
      const board = raw(WORST)
      const scenario = board.scenarios[0]!
      await open(page, WORST)
      await expect(page.locator('[data-far]')).toHaveCount(1)
      const namesBefore = await groupNames(page)
      await watchCamera(page)
      await play(page, scenario.title)
      await settled(page)
      const lit = await litTiles(page)
      for (const tile of lit) {
        // A tile never says its name twice.
        expect(tile.named && tile.tag, `${tile.id} carries both its name and a tag`).toBe(false)
        expect(tile.named || tile.tag, `${tile.id} says its name some way`).toBe(true)
      }
      if (namedBranch) {
        expect(lit.length).toBeGreaterThan(0)
        // Every lit tile reads already, so the camera stays where it is.
        expect(await cameraStates(page)).toEqual(['settled'])
        for (const tile of lit) expect(tile.named, `${tile.id} is wide enough to name itself`).toBe(true)
        // With no tag up, the group names have nothing new to keep clear of: they stay where they were.
        expect(await groupNames(page)).toEqual(namesBefore)
      } else {
        // Too narrow to name themselves, so the step framed its parts, and each one now reads on its own.
        expect(await cameraStates(page)).toEqual(['settled', 'gliding', 'settled'])
        for (const tile of lit) expect(tile.named, `${tile.id} names itself once framed`).toBe(true)
      }
    })
  }

  test('a lit tile that names itself still shows its full name on hover, like every other tile', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 576 })
    const board = raw(WORST)
    await open(page, WORST)
    await play(page, board.scenarios[0]!.title)
    await settled(page)
    const named = (await litTiles(page)).find((t) => t.named && !t.tag)
    expect(named, 'a lit tile that names itself').toBeDefined()
    const node = page.locator(`.react-flow__node[data-id="${named!.id}"]`)
    await node.hover()
    // The tag shows the whole name while the pointer is on the tile, as it does for a tile the step does not light.
    await expect(node.locator('[data-name-tag]')).toBeVisible()
  })

  for (const [name, size, steps] of [
    ['at 1440', { width: 1440, height: 900 }, [1, 3]],
    ['on a phone', { width: 390, height: 844 }, [3]],
  ] as const) {
    test(`a step zooms in when its parts are too small to carry their names: sixty parts ${name}`, async ({ page }) => {
      await page.setViewportSize(size)
      const board = raw(SIXTY_WALK)
      const scenario = board.scenarios[0]!
      await open(page, SIXTY_WALK)
      // The whole board opens in the far view, where its tiles are too small to name themselves.
      await expect(page.locator('[data-far]')).toHaveCount(1)
      const bar = await play(page, scenario.title)
      await settled(page)
      for (let index = 1; index < scenario.steps.length; index++) {
        await page.keyboard.press('ArrowRight')
        await expect(bar.getByText(`Step ${index + 1} of ${scenario.steps.length}`)).toBeVisible()
        await settled(page)
        if (!(steps as readonly number[]).includes(index)) continue
        // Framing the step leaves the far view, so the camera moved there: every part it names reads as a card.
        await expect(page.locator('[data-far]'), `far view at step ${index + 1}`).toHaveCount(0)
        await allInside(page, board, scenario.steps[index]!.highlight, `at step ${index + 1}`)
      }
    })
  }

  test('a step brings parts too small to read much closer, even when they stay in the far view', async ({ page }) => {
    // Sixty parts at 1024: step 2 lights all fifteen Frontend tiles, whose own frame is still in the far view.
    await page.setViewportSize({ width: 1024, height: 768 })
    const board = raw(SIXTY_WALK)
    const scenario = board.scenarios[0]!
    await open(page, SIXTY_WALK)
    const whole = await zoomNow(page)
    const bar = await play(page, scenario.title)
    await settled(page)
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 4')).toBeVisible()
    await settled(page)
    // Framing them more than doubles their size on screen, so the step moves, though they stay tiles.
    expect(await zoomNow(page)).toBeGreaterThan(whole * 2)
    await allInside(page, board, scenario.steps[1]!.highlight, 'at step 2')
  })

  test('a lit tile of a sixty-part board keeps its tag in the far view', async ({ page }) => {
    const board = raw(SIXTY_WALK)
    const scenario = board.scenarios[0]!
    await open(page, SIXTY_WALK)
    const bar = await play(page, scenario.title)
    // Step 3 lights two parts at opposite ends of the board, so its frame stays in the far view.
    for (let i = 0; i < 2; i++) {
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText(`Step ${i + 2} of 4`)).toBeVisible()
    }
    await settled(page)
    await expect(page.locator('[data-far]')).toHaveCount(1)
    const lit = await litTiles(page)
    expect(lit.length).toBeGreaterThan(0)
    for (const tile of lit) {
      expect(tile.named, `${tile.id} is too small to name itself`).toBe(false)
      expect(tile.tag, `${tile.id} carries the tag`).toBe(true)
    }
  })

  for (const height of [520, 576]) {
    test(`a walkthrough that ends glides back to the whole board, even as the bar leaves the map at 1024x${height}`, async ({ page }) => {
      // The Anatomy example at 1024: step 4 of "Open a board" frames in the far view near the edge of the limits, which
      // move when the walkthrough bar goes, so a pull back into the limits could cut the glide to the whole board short.
      await page.setViewportSize({ width: 1024, height })
      await open(page, 'src/examples/anatomy.board.json')
      await expect(page.locator('[data-far]')).toHaveCount(1)
      const whole = await zoomNow(page)
      const bar = await play(page, 'Open a board')
      await settled(page)
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('ArrowRight')
        await expect(bar.getByText(`Step ${i + 2} of 5`)).toBeVisible()
        await settled(page)
      }
      expect(await zoomNow(page)).toBeGreaterThan(whole + 0.01)
      await watchCamera(page)
      await page.keyboard.press('Escape')
      await expect(bar).toBeHidden()
      await expect.poll(() => cameraStates(page)).toEqual(['settled', 'gliding', 'settled'])
      expect(Math.abs((await zoomNow(page)) - whole)).toBeLessThan(1e-3)
    })
  }
})

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('a step out of view moves the camera at once, and the followed line never draws', async ({ page }) => {
    const board = raw(REFUND)
    const scenario = board.scenarios.find((s) => s.id === 'approve-and-pay')!
    await open(page, REFUND)
    await pickPart(page, 'payout-ledger')
    const out = await inside(page, focusOf(board, scenario.steps[0]!.highlight))
    expect(Object.values(out).some((ok) => !ok)).toBe(true)
    await watchCamera(page)
    const bar = await play(page, scenario.title)
    await settled(page)
    // The move was instant: no glide was ever in flight.
    expect(await cameraStates(page)).toEqual(['settled'])
    await allInside(page, board, scenario.steps[0]!.highlight, 'after the instant move')
    // The line of the next step rests whole from the start.
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 5')).toBeVisible()
    await settled(page)
    const path = page.locator('.react-flow__edge[data-id="request-to-policy-check"] path.react-flow__edge-path')
    await expect(path).toHaveAttribute('data-drawn', 'still')
    expect(await path.evaluate((el) => el.getAnimations().length)).toBe(0)
    // The label is lit at once, as the line is: nothing hides it and no draw fades it in. The app's own reduced-motion rule
    // still lets a label that was held back fade in over 120 ms as a CSS transition, so only the animations of the draw are
    // counted, and the label is read once that fade is over.
    const label = page.locator('[data-label][data-edge="request-to-policy-check"]')
    expect(await label.evaluate((el) => el.style.visibility)).toBe('')
    expect(await label.evaluate((el) => el.getAnimations().filter((a) => !(a instanceof CSSTransition)).length)).toBe(0)
    await expect(label).toBeVisible()
    await expect(label).toHaveCSS('opacity', '1')
  })
})

test.describe('a tile in the far view', () => {
  /** The computed color a token paints, as the browser reports it. */
  const paint = (page: Page, token: string) =>
    page.evaluate((name) => {
      const probe = document.createElement('div')
      probe.style.background = `var(${name})`
      document.body.append(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    }, token)
  const tile = (page: Page, state: 'highlighted' | 'selected') => page.locator(`.react-flow__node-card [data-card][data-${state}]`)

  test('is filled Coral on a step of a walkthrough, filled ink when selected, and Coral when both', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 576 })
    await open(page, CLAUDE)
    await expect(page.locator('[data-far]')).toHaveCount(1)
    const coral = await paint(page, '--line-strong')
    const ink = await paint(page, '--accent')
    expect(coral).not.toBe(ink)

    const bar = await play(page, 'Fix a failing test')
    await settled(page)
    const lit = tile(page, 'highlighted').first()
    await expect(lit).toBeVisible()
    await expect(lit).toHaveCSS('background-color', coral)
    const id = await lit.evaluate((el) => el.closest<HTMLElement>('.react-flow__node')!.dataset.id!)

    // Leave the walkthrough, then pick that tile: it is filled ink.
    await bar.getByRole('button', { name: /^(Close|Exit|Stop)/ }).click()
    await expect(bar).toBeHidden()
    await page.locator(`.react-flow__node-card[data-id="${id}"] [data-card]`).click()
    const picked = tile(page, 'selected')
    await expect(picked).toHaveCount(1)
    await expect(picked).toHaveCSS('background-color', ink)

    // Play again with the tile still selected: where the step lights it, the path wins.
    await play(page, 'Fix a failing test')
    await settled(page)
    const both = page.locator(`.react-flow__node-card[data-id="${id}"] [data-card][data-highlighted][data-selected]`)
    await expect(both).toHaveCount(1)
    await expect(both).toHaveCSS('background-color', coral)
  })
})
