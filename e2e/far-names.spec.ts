/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { pixel } from './geometry.ts'
import { nextFrame, open, settleMap, showSidebar, toFar, viewport, fitBoard, walkStart } from './helpers.ts'
import { expect, test } from './test.ts'

const EXAMPLES = [
  { name: 'anatomy', file: 'src/examples/anatomy.board.json' },
  { name: 'claude-code-harness', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'how-an-llm-works', file: 'src/examples/how-an-llm-works.board.json' },
]

const FIXTURES = ['url-shortener', 'refund-approval', 'sixteen-parts', 'forty-parts', 'sixty-parts', 'sixty-parts-walkthrough', 'worst-text'].map((name) => ({
  name,
  file: `e2e/fixtures/${name}.board.json`,
}))

/** Desktop and mid widths: Anatomy is used on computers, so this check makes no phone-width case (D175). */
const SIZES = [
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
]

/** The bar of the walkthrough that plays. The panel names the step too, so a step is read here. */
const walkBar = (page: Page) => page.getByRole('region', { name: /^Walkthrough: / })

interface FarNameCheck {
  detail: string | null
  shown: number
  hidden: string[]
  overlaps: string[]
  /** For each name that reaches onto its block: the color under its foot inside the block, and the block's wash. */
  feet: { label: string; x: number; y: number; wash: [number, number, number] }[]
}

/** Measures every far-view group name on the map against the part tiles, the name tags that stay up, the counts, the other names, and the bundled lines. */
function inspectFarNames(page: Page): Promise<FarNameCheck> {
  return page.evaluate(() => {
    type Box = { left: number; top: number; right: number; bottom: number }
    const hit = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const detail = document.querySelector('[data-detail]')?.getAttribute('data-detail') ?? null

    const all = [...document.querySelectorAll<HTMLElement>('button[data-far-label]')].map((el) => ({
      el,
      label: el.getAttribute('data-full') ?? '',
      box: el.getBoundingClientRect(),
      // A name left off the map takes no room on it.
      hidden: getComputedStyle(el).opacity === '0',
    }))
    const names = all.filter((n) => !n.hidden)
    const tiles = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((node) => ({
      id: node.dataset.id ?? '',
      box: (node.querySelector<HTMLElement>('[data-card]') ?? node).getBoundingClientRect(),
    }))
    // The name tags of the tiles that are lit by a walkthrough step or selected, which stay up over the map.
    const tags = [...document.querySelectorAll<HTMLElement>('.react-flow__node [class*="tip"]')]
      .filter((el) => getComputedStyle(el).display !== 'none')
      .map((el) => ({ label: el.textContent ?? '', box: el.getBoundingClientRect() }))
    const counts = [...document.querySelectorAll<HTMLElement>('button[data-bundle]')].map((el) => ({
      label: el.getAttribute('aria-label') ?? '',
      box: el.getBoundingClientRect(),
    }))
    const bundles = [...document.querySelectorAll<SVGPathElement>('[data-unit] path[data-bundle]')].map((path) => {
      const unit = path.closest<HTMLElement>('[data-unit]')?.dataset.unit ?? ''
      const m = path.getScreenCTM()
      const total = path.getTotalLength()
      const half = Math.max(1, Number.parseFloat(getComputedStyle(path).strokeWidth) * (m ? Math.abs(m.a) : 1)) / 2
      const samples: Box[] = []
      if (m && total > 0) {
        const steps = Math.max(8, Math.ceil((total * Math.abs(m.a)) / 2))
        for (let i = 0; i <= steps; i++) {
          const p = path.getPointAtLength((total * i) / steps)
          const x = p.x * m.a + m.e
          const y = p.y * m.d + m.f
          samples.push({ left: x - half, right: x + half, top: y - half, bottom: y + half })
        }
      }
      return { unit, samples }
    })

    const overlaps: string[] = []
    for (const [i, name] of names.entries()) {
      for (const tile of tiles) if (hit(name.box, tile.box)) overlaps.push(`${name.label} covers tile ${tile.id}`)
      for (const tag of tags) if (hit(name.box, tag.box)) overlaps.push(`the tag of ${tag.label} covers ${name.label}`)
      for (const count of counts) if (hit(name.box, count.box)) overlaps.push(`${name.label} covers count "${count.label}"`)
      for (const other of names.slice(i + 1)) if (hit(name.box, other.box)) overlaps.push(`${name.label} covers name ${other.label}`)
      for (const b of bundles) if (b.samples.some((s) => hit(name.box, s))) overlaps.push(`${name.label} covers bundle ${b.unit}`)
    }

    // The wash of a block is drawn over the map's ground. Mix the two the way the screen does.
    const rgb = (fg: string, bg: string): [number, number, number] => {
      const canvas = document.createElement('canvas')
      canvas.width = 1
      canvas.height = 1
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, 1, 1)
      ctx.fillStyle = fg
      ctx.fillRect(0, 0, 1, 1)
      const d = ctx.getImageData(0, 0, 1, 1).data
      return [d[0]!, d[1]!, d[2]!]
    }
    const ground = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
    const areas = [...document.querySelectorAll<HTMLElement>('.react-flow__node-group-area > div')].map((el) => ({
      box: el.getBoundingClientRect(),
      wash: rgb(getComputedStyle(el).backgroundColor, ground),
    }))
    // The foot of a name: its bottom row of pixels, in the leading under its letters, where it lies over a block.
    const feet: FarNameCheck['feet'] = []
    for (const name of names) {
      const y = Math.floor(name.box.bottom) - 1
      const area = areas.find((a) => y > a.box.top + 1 && y < a.box.bottom - 1 && name.box.left < a.box.right - 4 && name.box.right > a.box.left + 4)
      if (area)
        feet.push({
          label: name.label,
          x: Math.round((Math.max(name.box.left, area.box.left) + Math.min(name.box.right, area.box.right)) / 2),
          y,
          wash: area.wash,
        })
    }

    return { detail, shown: names.length, hidden: all.filter((n) => n.hidden).map((n) => n.label), overlaps, feet }
  })
}

/** Checks that a name that reaches onto its block shows the block's wash under it, not the map's ground. */
async function expectWash(page: Page, result: FarNameCheck, board: string) {
  for (const foot of result.feet) {
    const got = await pixel(page, foot.x, foot.y)
    const off = Math.max(...got.map((c, i) => Math.abs(c - foot.wash[i]!)))
    expect(off, `${foot.label} on ${board}: rgb(${got.join(',')}) under its foot, block wash rgb(${foot.wash.join(',')})`).toBeLessThanOrEqual(3)
  }
}

/** Checks that no name covers a tile, a count, another name, or a bundle, and that a name on its block shows the block's wash. */
async function expectClearNames(page: Page, board: string) {
  const result = await inspectFarNames(page)
  expect(result.detail).toBe('far')
  expect(result.shown, `names shown on ${board}`).toBeGreaterThan(0)
  expect(result.overlaps, `overlaps on ${board}`).toEqual([])
  await expectWash(page, result, board)
  return result
}

test.describe('far-view group names keep clear of tiles, tags, counts, and bundles', () => {
  for (const size of SIZES) {
    for (const board of [...EXAMPLES, ...FIXTURES]) {
      test(`${size.width}x${size.height}: ${board.name}`, async ({ page }) => {
        await page.setViewportSize(size)
        await open(page, board.file)
        const far = await toFar(page)
        // The window reaches the far view only when the camera may zoom out that far.
        test.skip(!far, 'the camera does not reach the far view at this size')
        const result = await expectClearNames(page, board.name)
        // On the built-in examples every group keeps its name on the map.
        if (EXAMPLES.includes(board)) expect(result.hidden, `names left off ${board.name}`).toEqual([])
      })
    }
  }

  test(`a name on its block shows the block's wash`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 576 })
    await open(page, 'src/examples/how-an-llm-works.board.json')
    const result = await inspectFarNames(page)
    expect(result.detail).toBe('far')
    expect(result.feet.length).toBeGreaterThan(0)
    await expectWash(page, result, 'how-an-llm-works')
  })

  test('during a walkthrough at 1024 px, no name covers a tile, a count, or a bundle, and no tag of a lit tile covers a name', async ({ page }) => {
    // Short, so the board fits in the far view on a map that has the whole panel.
    await page.setViewportSize({ width: 1024, height: 576 })
    await open(page, 'src/examples/claude-code-harness.board.json')
    await showSidebar(page)
    await (await walkStart(page, 'Fix a failing test')).click()
    for (let step = 1; step <= 6; step++) {
      await expect(walkBar(page).getByText(new RegExp(`^Step ${step} of 6$`))).toBeVisible()
      await settleMap(page, 250, 3000)
      await fitBoard(page)
      await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'far')
      await expectClearNames(page, `step ${step}`)
      if (step < 6) await page.keyboard.press('ArrowRight')
    }
  })

  test('keyboard: a name left off the map shows while it has focus, and Enter zooms into its group', async ({ page }) => {
    // At this size one group of this board has no free place for its name. Cards are drawn as tall as their text, so the board fits larger and the window is shorter than it was (560), and 440 is the tallest window that still leaves a name out.
    await page.setViewportSize({ width: 1024, height: 440 })
    await open(page, 'e2e/fixtures/sixty-parts.board.json')
    const map = page.locator('[data-detail]')
    await expect(map).toHaveAttribute('data-detail', 'far')
    const name = page.locator('button[data-far-label]').filter({ has: page.getByText('Data', { exact: true }) })
    await expect(name).toHaveCSS('opacity', '0')
    await page.keyboard.press('Tab')
    await name.focus()
    await expect(name).toBeFocused()
    await expect(name).toHaveCSS('opacity', '1')
    await page.keyboard.press('Enter')
    await expect(map).not.toHaveAttribute('data-detail', 'far')
  })

  test('reduced motion: activating a far-view group name settles immediately', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1024, height: 576 })
    await open(page, 'e2e/fixtures/agent-loop-hub.board.json')
    const map = page.locator('[data-detail]')
    await expect(map).toHaveAttribute('data-detail', 'far')
    await page.locator('button[data-far-label]').first().click()
    await expect(map).not.toHaveAttribute('data-detail', 'far')
    const after = await viewport(page)
    // A few frames on, the view has not moved: it settled at once rather than gliding.
    for (let i = 0; i < 5; i++) await nextFrame(page)
    expect(await viewport(page)).toBe(after)
  })
})

/** Measures the name tags a far-view walkthrough step leaves up: which ones show, and what they cover or run past. */
function inspectTags(page: Page) {
  return page.evaluate(() => {
    type Box = { left: number; top: number; right: number; bottom: number }
    const hit = (a: Box, b: Box) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const tags = [...document.querySelectorAll<HTMLElement>('.react-flow__node [data-name-tag]')]
      .filter((el) => getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden')
      .map((el) => ({ label: el.textContent ?? '', box: el.getBoundingClientRect() }))
    const names = [...document.querySelectorAll<HTMLElement>('button[data-far-label]')]
      .filter((el) => getComputedStyle(el).opacity !== '0')
      .map((el) => ({ label: el.getAttribute('data-full') ?? '', box: el.getBoundingClientRect() }))
    const problems: string[] = []
    for (const [i, tag] of tags.entries()) {
      for (const other of tags.slice(i + 1)) if (hit(tag.box, other.box)) problems.push(`tag ${tag.label} covers tag ${other.label}`)
      for (const name of names) if (hit(tag.box, name.box)) problems.push(`tag ${tag.label} covers name ${name.label}`)
      if (tag.box.left < map.left - 0.5 || tag.box.right > map.right + 0.5 || tag.box.top < map.top - 0.5 || tag.box.bottom > map.bottom + 0.5)
        problems.push(`tag ${tag.label} runs past the map edge`)
    }
    return { shown: tags.length, labels: tags.map((t) => t.label).sort(), problems }
  })
}

/** Waits until the camera has landed and the tags have found their places: the same tags, three reads in a row. */
async function settledTags(page: Page) {
  let last = ''
  let same = 0
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await inspectTags(page))
        same = now === last ? same + 1 : 0
        last = now
        return same
      },
      { intervals: [350], timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(3)
  return inspectTags(page)
}

/** Opens the sixty-part walkthrough in a small window and steps to the second step, which lights fifteen tiles in one block. */
async function openLitStep(page: Page, step = 2) {
  await page.setViewportSize({ width: 640, height: 480 })
  await open(page, 'e2e/fixtures/sixty-parts-walkthrough.board.json')
  await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'far')
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Whole board walk')
  await menu
    .getByRole('option', { name: /Whole board walk/ })
    .first()
    .click()
  await expect(walkBar(page).getByText(/^Step 1 of 4$/)).toBeVisible()
  for (let at = 2; at <= step; at++) {
    await page.keyboard.press('ArrowRight')
    await expect(walkBar(page).getByText(new RegExp(`^Step ${at} of 4$`))).toBeVisible()
  }
  await fitBoard(page)
  await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'far')
}

/** The tiles a step lights whose tag is left off the map, as the middle of each tile on the screen. */
const crowdedTiles = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node')]
      .filter(
        (node) =>
          node.querySelector('[data-highlighted]') &&
          node.querySelector<HTMLElement>('[data-name-tag]') &&
          'crowded' in node.querySelector<HTMLElement>('[data-name-tag]')!.dataset,
      )
      .map((node) => {
        const r = (node.querySelector('[data-card]') ?? node).getBoundingClientRect()
        return { id: node.dataset.id ?? '', x: r.left + r.width / 2, y: r.top + r.height / 2 }
      }),
  )

test('far view: the tags of a lit step never cover each other, a group name, or the map edge', async ({ page }) => {
  await openLitStep(page)
  // Steps 2 and 3 light tiles spread over the board, which the reader fits again after the step framed them.
  for (const step of [2, 3]) {
    if (step > 2) {
      await page.keyboard.press('ArrowRight')
      await expect(walkBar(page).getByText(new RegExp(`^Step ${step} of 4$`))).toBeVisible()
      await fitBoard(page)
    }
    await expect(page.locator('[data-detail]')).toHaveAttribute('data-detail', 'far')
    const result = await settledTags(page)
    expect(result.shown, `tags shown on step ${step}`).toBeGreaterThan(0)
    expect(result.problems, `step ${step}`).toEqual([])
  }
})

test('far view: a pointer resting on a tile never changes which tags stay up', async ({ page }) => {
  await openLitStep(page)
  const before = await settledTags(page)
  expect(before.shown).toBeGreaterThan(0)
  const [tile] = await crowdedTiles(page)
  expect(tile, 'a lit tile whose tag is left off').toBeDefined()
  await page.mouse.move(tile!.x, tile!.y)
  // The tile under the pointer shows its own tag, over the others.
  await expect(page.locator(`.react-flow__node[data-id="${tile!.id}"] [data-name-tag]`)).toHaveCSS('visibility', 'visible')
  // The camera comes to rest again with the pointer still on the tile.
  await page.keyboard.press('ArrowLeft')
  await expect(walkBar(page).getByText(/^Step 1 of 4$/)).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(walkBar(page).getByText(/^Step 2 of 4$/)).toBeVisible()
  await fitBoard(page)
  await settledTags(page)
  await page.mouse.move(20, 300)
  const after = await settledTags(page)
  expect(after.labels, 'the tags up after the pointer left').toEqual(before.labels)
  expect(after.problems).toEqual([])
})

test('far view: tapping a lit tile whose tag is left off shows its tag, and the others keep clear of it', async ({ page }) => {
  await openLitStep(page)
  await settledTags(page)
  const [tile] = await crowdedTiles(page)
  expect(tile, 'a lit tile whose tag is left off').toBeDefined()
  await page.mouse.click(tile!.x, tile!.y)
  await page.mouse.move(20, 300)
  const tag = page.locator(`.react-flow__node[data-id="${tile!.id}"] [data-name-tag]`)
  await expect(tag).toHaveCSS('visibility', 'visible')
  await expect(tag).toBeVisible()
  const after = await settledTags(page)
  expect(after.labels).toContain((await tag.textContent()) ?? '')
  expect(after.problems).toEqual([])
})

/** What the far view says now: which tiles show their name, which groups show a count, and whether any name is cut. */
const farSaying = (page: Page) =>
  page.evaluate(() => {
    const tileNames = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card [class*="tileName"]')]
    const shown = tileNames.filter((el) => getComputedStyle(el).display !== 'none')
    const groups = [...document.querySelectorAll<HTMLElement>('button[data-far-label]')]
    const counted = groups.filter((el) => /\d+ parts?$/.test(el.textContent ?? ''))
    return {
      tiles: tileNames.length,
      shown: shown.length,
      groups: groups.length,
      counted: counted.length,
      cut: shown.filter((el) => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().width === 0).length,
    }
  })

for (const size of [
  { width: 1440, height: 900 },
  { width: 1211, height: 800 },
  // Short enough that the Anatomy example reaches the far view where every tile can hold its name.
  { width: 1100, height: 700 },
]) {
  for (const file of ['e2e/fixtures/sixty-parts.board.json', 'e2e/fixtures/forty-parts.board.json', ...EXAMPLES.map((e) => e.file)]) {
    test(`far view: at each zoom step either every tile names itself and no group counts, or none does and every group counts: ${file.split('/').pop()} at ${size.width}`, async ({
      page,
    }) => {
      await page.setViewportSize(size)
      await open(page, file)
      const out = page.getByRole('button', { name: 'Zoom out' })
      let seen = 0
      test.skip(!(await toFar(page)), 'the camera does not reach the far view at this size')
      for (let step = 0; step < 30; step++) {
        if ((await page.locator('[data-hover-scope][data-far]').count()) === 1) {
          await settleMap(page)
          const said = await farSaying(page)
          const listed = said.shown === said.tiles && said.counted === 0
          const counted = said.shown === 0 && said.counted === said.groups
          expect(listed || counted, `step ${step}: ${JSON.stringify(said)}`).toBe(true)
          expect(said.cut, `step ${step}: names cut`).toBe(0)
          seen++
        }
        if (!(await out.isEnabled())) break
        await out.click()
      }
      expect(seen).toBeGreaterThan(0)
    })
  }
}
