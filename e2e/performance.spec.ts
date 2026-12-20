/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { cardCenter, cardTransform, drag, grabbable, nextFrame, open, showSidebar, startFrameLog, stopFrameLog, viewport } from './helpers.ts'
import type { Page } from '@playwright/test'

const BOARDS = [
  { name: 'seven parts', file: 'e2e/fixtures/refund-approval.board.json' },
  { name: 'url shortener', file: 'e2e/fixtures/url-shortener.board.json' },
  { name: 'sixteen parts', file: 'e2e/fixtures/sixteen-parts.board.json' },
  { name: 'forty parts', file: 'e2e/fixtures/forty-parts.board.json' },
  { name: 'claude code harness', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'large language model', file: 'src/examples/how-an-llm-works.board.json' },
]

const P95_MS = 25
const MAX_MS = 60
const LAND_PX = 8

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0
}

// One frame can stall for reasons outside the page, such as the machine doing other work.
// A drag may have at most one frame over the hard limit. A real slowdown stalls many frames.
const SLOW_MS = 50
const SLOW_FRAMES_ALLOWED = 1
/** One frame of a 60 Hz screen, with a little room. */
const ONE_FRAME_MS = 17

for (const board of BOARDS) {
  test(`dragging a card stays smooth and lands under the pointer: ${board.name}`, async ({ page }) => {
    await open(page, board.file)
    // The same length of drag, toward whichever corner has room to land: a tightly packed board may have none down and right.
    // Where no corner has room for the long drag, the same search runs for a shorter one: a group grows around a part dropped
    // at its edge, and near groups leave it no room.
    let move = { dx: 90, dy: 60 }
    let first: Awaited<ReturnType<typeof grabbable>> | undefined
    for (const [lx, ly] of [
      [90, 60],
      [50, 34],
    ] as const) {
      for (const [sx, sy] of [
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ] as const) {
        move = { dx: lx * sx, dy: ly * sy }
        first = await grabbable(page, move).catch(() => undefined)
        if (first) break
      }
      if (first) break
    }
    if (!first) throw new Error('no card can be grabbed on this board')
    const before = await cardTransform(page, first.id)

    await startFrameLog(page)
    await drag(page, first, move.dx, move.dy)
    await nextFrame(page)
    const frames = await stopFrameLog(page)
    await page.waitForTimeout(300)

    const p50 = percentile(frames, 0.5)
    const p95 = percentile(frames, 0.95)
    const max = Math.max(...frames)
    const slow = frames.filter((f) => f > SLOW_MS).length
    console.log(`[drag] ${board.name}: frames=${frames.length} p50=${p50.toFixed(1)}ms p95=${p95}ms max=${max}ms slow=${slow}`)
    expect(p95, `p95 frame on ${board.name}`).toBeLessThanOrEqual(P95_MS)
    expect(slow, `frames over ${SLOW_MS} ms on ${board.name} (max ${max.toFixed(1)} ms)`).toBeLessThanOrEqual(SLOW_FRAMES_ALLOWED)
    expect(max, `worst frame on ${board.name}`).toBeLessThanOrEqual(MAX_MS * 3)

    // The card ends where the pointer let go.
    const after = await cardCenter(page, first.id)
    expect(after).toBeDefined()
    expect(Math.abs((after?.x ?? 0) - (first.x + move.dx))).toBeLessThanOrEqual(LAND_PX)
    expect(Math.abs((after?.y ?? 0) - (first.y + move.dy))).toBeLessThanOrEqual(LAND_PX)

    // The new place is saved and comes back after a reload.
    const moved = await cardTransform(page, first.id)
    expect(moved).not.toBe(before)
    await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
    await page.reload()
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    expect(await cardTransform(page, first.id)).toBe(moved)
  })
}

test('dragging an unselected card on a narrow screen does not move the view', async ({ page }) => {
  await page.setViewportSize({ width: 500, height: 800 })
  await open(page, BOARDS[0]!.file)
  const spot = await grabbable(page, { dx: 40, dy: 30 })
  const view = await viewport(page)
  await drag(page, spot, 40, 30)
  await page.waitForTimeout(300)
  expect(await viewport(page)).toBe(view)
  const after = await cardCenter(page, spot.id)
  expect(Math.abs((after?.x ?? 0) - (spot.x + 40))).toBeLessThanOrEqual(LAND_PX)
  expect(Math.abs((after?.y ?? 0) - (spot.y + 30))).toBeLessThanOrEqual(LAND_PX)
})

/** Runs a gesture with the frame log on and returns the frames. */
async function measure(page: Page, gesture: () => Promise<void>) {
  await startFrameLog(page)
  await gesture()
  await nextFrame(page)
  return stopFrameLog(page)
}

function describeFrames(frames: number[]) {
  const slow = frames.filter((f) => f > SLOW_MS).length
  return { p50: percentile(frames, 0.5), p95: percentile(frames, 0.95), max: Math.max(...frames), slow }
}

/** Runs a gesture with the frame log on and checks the frame budget. Returns the frames. */
async function budget(page: Page, name: string, gesture: () => Promise<void>) {
  const frames = await measure(page, gesture)
  const { p95, max, slow } = describeFrames(frames)
  console.log(`[${name}] frames=${frames.length} p50=${percentile(frames, 0.5).toFixed(1)}ms p95=${p95}ms max=${max}ms slow=${slow}`)
  expect(p95, `p95 frame: ${name}`).toBeLessThanOrEqual(P95_MS)
  expect(slow, `frames over ${SLOW_MS} ms: ${name} (max ${max.toFixed(1)} ms)`).toBeLessThanOrEqual(SLOW_FRAMES_ALLOWED)
  return frames
}

test('dragging a card along a row of forty parts, with the guides snapping, stays smooth', async ({ page }) => {
  await open(page, BOARDS[3]!.file)
  const spot = await grabbable(page)
  let guided = 0
  await budget(page, 'drag with guides, forty parts', async () => {
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    // Sideways along the row, so the top and the middle line up with neighbors on the way.
    for (let i = 1; i <= 60; i++) {
      await page.mouse.move(spot.x + i * 6, spot.y + Math.sin(i / 6) * 8)
      await nextFrame(page)
      if (
        await page.evaluate(() =>
          [...document.querySelectorAll<SVGLineElement>('.react-flow__viewport-portal line')].some((l) => l.style.visibility === 'visible'),
        )
      )
        guided++
    }
    await page.mouse.up()
  })
  expect(guided, 'frames with a guide shown').toBeGreaterThan(0)
})

test('resizing a card on forty parts stays smooth', async ({ page }) => {
  await open(page, BOARDS[3]!.file)
  const spot = await grabbable(page)
  const box = (await page.locator(`.react-flow__node-card[data-id="${spot.id}"]`).boundingBox())!
  await page.mouse.move(spot.x, spot.y)
  const corner = { x: box.x + box.width - 5, y: box.y + box.height - 5 }
  await budget(page, 'resize, forty parts', async () => {
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    for (let i = 1; i <= 60; i++) {
      await page.mouse.move(corner.x + i * 2.5, corner.y + i * 1.5)
      await nextFrame(page)
    }
    await page.mouse.up()
  })
  expect(Number.parseFloat(await page.locator(`.react-flow__node-card[data-id="${spot.id}"]`).evaluate((n) => (n as HTMLElement).style.width))).toBeGreaterThan(
    box.width / 2,
  )
})

// The release is where the lines of the resized card and of the cards it pushes aside are solved again.
// The longest frame after the release is checked on its own, because the frame log of a whole gesture hides it among its frames.
const RELEASE_MS = 50
for (const board of [BOARDS[2]!, BOARDS[3]!, { name: 'sixty parts', file: 'e2e/fixtures/sixty-parts.board.json' }]) {
  test(`releasing a resize leaves no long frame: ${board.name}`, async ({ page }) => {
    await open(page, board.file)
    const spot = await grabbable(page)
    const box = (await page.locator(`.react-flow__node-card[data-id="${spot.id}"]`).boundingBox())!
    const corner = { x: box.x + box.width - 5, y: box.y + box.height - 5 }
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(corner.x + i * 3, corner.y + i * 2)
      await nextFrame(page)
    }
    await startFrameLog(page)
    await page.mouse.up()
    await page.waitForTimeout(600)
    const frames = await stopFrameLog(page)
    const max = Math.max(...frames)
    console.log(`[resize release] ${board.name}: frames=${frames.length} max=${max.toFixed(1)}ms`)
    expect(max, `longest frame after the release on ${board.name}`).toBeLessThan(RELEASE_MS)
    // The lines of the card come back once they are solved.
    // A line of the resized card itself is drawn again, not left hidden.
    const parsed = JSON.parse(await readFile(board.file, 'utf8')) as { relationships: { id: string; from: string; to: string }[] }
    const own = parsed.relationships.find((r) => r.from === spot.id || r.to === spot.id)
    expect(own, `a relationship of ${spot.id}`).toBeDefined()
    await expect(page.locator(`.react-flow__edge[data-id="${own!.id}"]`)).toBeVisible()
  })
}

test('dragging a card on a board with 150 strokes and 20 circles stays smooth', async ({ page }) => {
  const board = await readFile(BOARDS[2]!.file, 'utf8')
  const id = (JSON.parse(board) as { id: string }).id
  const now = '2026-11-14T00:00:00.000Z'
  const strokes = Array.from({ length: 150 }, (_, i) => ({
    id: `mark-stroke${String(i).padStart(3, '0')}`,
    createdAt: now,
    kind: 'stroke',
    points: Array.from({ length: 40 }, (_, k) => ({ x: (i % 15) * 120 + k * 3, y: Math.floor(i / 15) * 90 + Math.sin(k / 4) * 20 })),
  }))
  const circles = Array.from({ length: 20 }, (_, i) => ({
    id: `mark-circle${String(i).padStart(3, '0')}`,
    createdAt: now,
    kind: 'ellipse',
    x: i * 160,
    y: 1400,
    width: 160,
    height: 120,
  }))
  const layer = {
    format: 'anatomy-layer',
    schemaVersion: 3,
    boardId: id,
    positions: {},
    sizes: {},
    notes: [],
    marks: [...strokes, ...circles],
    archive: [],
  }
  await page.addInitScript(
    ([key, files]) => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ name: 'marks', files, remembered: false }))
    },
    ['anatomy:test-folder', { 'board.json': { text: board, lastModified: 1 }, 'layer.json': { text: JSON.stringify(layer), lastModified: 1 } }] as const,
  )
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await page.waitForTimeout(400)
  const spot = await grabbable(page)
  await budget(page, 'drag, 150 strokes and 20 circles', () => drag(page, spot, 90, 60))
})

test('a pen stroke of 300 moves on forty parts stays smooth, and is saved as one drawing', async ({ page }) => {
  await open(page, BOARDS[3]!.file)
  const map = (await page.locator('.react-flow').boundingBox())!
  await page.keyboard.press('p')
  const start = { x: map.x + 120, y: map.y + map.height / 2 }
  await budget(page, 'pen, 300 moves, forty parts', async () => {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    for (let i = 1; i <= 300; i++) {
      await page.mouse.move(start.x + i * 2, start.y + Math.sin(i / 12) * 80)
      if (i % 5 === 0) await nextFrame(page)
    }
    await page.mouse.up()
  })
  await expect(page.locator('[data-mark]')).toHaveCount(1)
})

// A step change renders the graph again on the frame where the camera's glide and the line's draw start.
test('three walkthrough steps that glide across forty parts stay smooth', async ({ page }, info) => {
  // Forty parts with a walkthrough that follows one line at a time, each far from the one before.
  const board = JSON.parse(await readFile(BOARDS[3]!.file, 'utf8')) as Record<string, unknown>
  const steps = ['r-0', 'r-20', 'r-38', 'r-0'].map((id, i) => ({ caption: `Step ${i + 1}.`, highlight: [id] }))
  const file = info.outputPath('forty-parts-walk.board.json')
  await writeFile(file, JSON.stringify({ ...board, scenarios: [{ id: 'across', title: 'Across the board', steps }] }))
  await open(page, file)
  // The reference: the same map moved by the camera alone, six glides of the zoom bar, nothing else changing.
  // The clicks and the waits for frames run inside the page, so the log holds the glides and a few frames of rest.
  // Every click must find an enabled button and move the view, and the detail level must not change, so the reference is the camera and nothing more.
  const cameraOnly = await measure(page, () =>
    page.evaluate(async () => {
      const frames = (n: number) =>
        new Promise<void>((resolve) => {
          const tick = (k: number) => (k === 0 ? resolve() : requestAnimationFrame(() => tick(k - 1)))
          tick(n)
        })
      const view = () => document.querySelector('.react-flow__viewport')!.getAttribute('style')
      const detail = document.querySelector('[data-detail]')!
      const level = detail.getAttribute('data-detail')
      let changed = 0
      new MutationObserver(() => changed++).observe(detail, { attributes: true, attributeFilter: ['data-detail'] })
      for (let i = 0; i < 3; i++) {
        for (const zoom of ['in', 'out']) {
          const button = document.querySelector<HTMLButtonElement>(`[data-zoom="${zoom}"]`)
          if (!button || button.disabled) throw new Error(`the zoom ${zoom} button is missing or disabled`)
          const before = view()
          button.click()
          await frames(12)
          if (view() === before) throw new Error(`the zoom ${zoom} button did not move the view`)
        }
      }
      if (changed > 0 || detail.getAttribute('data-detail') !== level) throw new Error('the detail level changed during the camera-only glides')
    }),
  )
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('Play Across the board')
  await page.keyboard.press('Enter')
  const bar = page.getByRole('region', { name: 'Walkthrough: Across the board' })
  const map = page.locator('.react-flow')
  await expect(map).toHaveAttribute('data-camera', 'settled')
  // The camera's states are recorded in the page, so a slow machine cannot miss a glide between two reads.
  await page.evaluate(() => {
    const w = window as unknown as { __camera: string[] }
    const el = document.querySelector('.react-flow')!
    w.__camera = []
    new MutationObserver(() => w.__camera.push(el.getAttribute('data-camera') ?? '')).observe(el, { attributes: true, attributeFilter: ['data-camera'] })
  })
  const frames = await measure(page, async () => {
    for (let i = 2; i <= 4; i++) {
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText(`Step ${i} of 4`)).toBeVisible()
      await expect(map).toHaveAttribute('data-camera', 'settled')
    }
  })
  const glide = describeFrames(frames)
  const reference = describeFrames(cameraOnly)
  // The limits follow the camera alone on the same machine, so a hosted runner that draws the whole map in software is
  // judged by what it can do. The camera alone must hold 60 fps at the median, the glide may not be slower at the median,
  // and its p95 may be one frame above the worst frame of the camera alone. A stall is a frame past that, and one is allowed.
  const limit = reference.max + ONE_FRAME_MS
  const stall = Math.max(SLOW_MS, limit)
  const slow = frames.filter((f) => f > stall).length
  console.log(`[camera only reference] frames=${cameraOnly.length} p50=${reference.p50.toFixed(1)}ms p95=${reference.p95}ms top=${reference.max}ms`)
  console.log(
    `[walkthrough, three gliding steps, forty parts] frames=${frames.length} p50=${glide.p50.toFixed(1)}ms p95=${glide.p95}ms max=${glide.max}ms slow=${slow} limit=${limit}ms`,
  )
  expect(reference.p50, 'median frame of the camera alone').toBeLessThanOrEqual(ONE_FRAME_MS)
  expect(glide.p50, 'median frame: walkthrough, three gliding steps, forty parts').toBeLessThanOrEqual(reference.p50 + 1)
  expect(glide.p95, 'p95 frame: walkthrough, three gliding steps, forty parts').toBeLessThanOrEqual(limit)
  expect(slow, `frames over ${stall.toFixed(0)} ms: walkthrough, three gliding steps, forty parts (max ${glide.max.toFixed(1)} ms)`).toBeLessThanOrEqual(
    SLOW_FRAMES_ALLOWED,
  )
  // Each of the three steps glided: its line was far out of view of the one before.
  const camera = await page.evaluate(() => (window as unknown as { __camera: string[] }).__camera)
  expect(camera).toEqual(['gliding', 'settled', 'gliding', 'settled', 'gliding', 'settled'])
})

// A row in the sidebar spotlights its part and line on the map with one style rule, so the map does not render again.
test('hovering the rows of a part on forty parts stays smooth, and the map renders nothing', async ({ page }) => {
  await open(page, BOARDS[3]!.file)
  const id = await page.evaluate(() => {
    const counts = new Map<string, number>()
    for (const g of document.querySelectorAll('g[data-ends]'))
      for (const end of (g.getAttribute('data-ends') ?? '').split(' ')) counts.set(end, (counts.get(end) ?? 0) + 1)
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  })
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await page.getByTestId('overview').locator(`[data-row="part:${id}"]`).click()
  await showSidebar(page)
  const rows = page.getByTestId('inspector').locator('li[class*="row"]')
  const count = await rows.count()
  expect(count).toBeGreaterThan(0)
  const boxes = await Promise.all(Array.from({ length: count }, (_, i) => rows.nth(i).boundingBox()))
  // A render of the map would change its DOM. Hovering changes one style rule in the head and nothing inside the map.
  await page.evaluate(() => {
    const w = window as unknown as { __mutations: number; __rules: Set<string>; __watch: MutationObserver }
    w.__mutations = 0
    w.__rules = new Set()
    w.__watch = new MutationObserver((records) => (w.__mutations += records.length))
    w.__watch.observe(document.querySelector('.react-flow')!, { attributes: true, childList: true, characterData: true, subtree: true })
    const sample = () => {
      for (const sheet of document.querySelectorAll('style')) if (sheet.textContent?.includes('[data-card]')) w.__rules.add(sheet.textContent)
      requestAnimationFrame(sample)
    }
    sample()
  })
  await budget(page, 'hover rows, forty parts', async () => {
    for (let pass = 0; pass < 12; pass++) {
      for (const box of boxes) {
        if (!box) continue
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
        await nextFrame(page)
      }
    }
  })
  const seen = await page.evaluate(() => {
    const w = window as unknown as { __mutations: number; __rules: Set<string>; __watch: MutationObserver }
    w.__mutations += w.__watch.takeRecords().length
    return { mutations: w.__mutations, rules: w.__rules.size }
  })
  expect(seen.rules, 'a different spotlight rule for each row').toBeGreaterThan(1)
  expect(seen.mutations, 'changes inside the map while hovering').toBe(0)
})
