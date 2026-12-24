/// <reference lib="dom" />
import { expect, test } from './test.ts'
import { open, pickPart, settleMap } from './helpers.ts'

const BOARDS = [
  { name: 'anatomy', file: 'src/examples/anatomy.board.json' },
  { name: 'claude code harness', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'large language model', file: 'src/examples/how-an-llm-works.board.json' },
  { name: 'refund approval', file: 'e2e/fixtures/refund-approval.board.json' },
  { name: 'url shortener', file: 'e2e/fixtures/url-shortener.board.json' },
  { name: 'sixteen parts', file: 'e2e/fixtures/sixteen-parts.board.json' },
  { name: 'forty parts', file: 'e2e/fixtures/forty-parts.board.json' },
]

for (const board of BOARDS) {
  test(`labels keep every word whole and show in full: ${board.name}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, board.file)
    const pills = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-label]:not([data-hidden])')].map((el) => {
        // Walk the words of the label and measure which line each sits on, to see where the text wraps.
        const text = el.querySelector('span') ?? el
        const range = document.createRange()
        const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT)
        const lines = new Set<number>()
        let brokenWord = false
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const value = node.textContent ?? ''
          for (const word of value.matchAll(/\S+/g)) {
            range.setStart(node, word.index ?? 0)
            range.setEnd(node, (word.index ?? 0) + word[0].length)
            const rects = [...range.getClientRects()]
            // A word on two lines has two rectangles at different heights.
            if (new Set(rects.map((r) => Math.round(r.top))).size > 1) brokenWord = true
            for (const r of rects) lines.add(Math.round(r.top))
          }
        }
        return {
          id: el.dataset.edge,
          lines: lines.size,
          brokenWord,
          overflow: el.scrollWidth - el.clientWidth,
          height: el.offsetHeight,
          scale: Number.parseFloat(getComputedStyle(el).getPropertyValue('--label-scale')) || 1,
        }
      }),
    )
    expect(pills.length).toBeGreaterThan(0)
    for (const pill of pills) {
      expect(pill.brokenWord, `${pill.id} breaks a word`).toBe(false)
      expect(pill.lines, `${pill.id} lines`).toBeLessThanOrEqual(2)
      expect(pill.overflow, `${pill.id} overflows its pill`).toBeLessThanOrEqual(1)
      expect(pill.height, `${pill.id} height`).toBeLessThanOrEqual(16 * pill.scale * 2 + 6 + 2)
    }
  })
}

test('a label with no free place shows in full when its line is hovered, and not before', async ({ page }) => {
  // A window wide enough for this board to open whole, so the line is in view.
  await page.setViewportSize({ width: 1920, height: 1200 })
  // The label of r1 is one word too long for the widest pill, so it is always held back.
  await open(page, 'e2e/fixtures/worst-text.board.json')
  const hidden = page.locator('[data-label][data-hidden][data-edge="r1"]')
  await expect(hidden).toHaveCount(1)
  await expect(hidden).toHaveCSS('opacity', '0')
  const id = await hidden.getAttribute('data-edge')
  // A straight line has a box of no height, which Playwright takes as out of view, so the pointer goes to its middle.
  const line = await page.locator(`g[data-edge="${id}"] .react-flow__edge-interaction`).boundingBox()
  expect(line).not.toBeNull()
  await page.mouse.move(line!.x + line!.width / 2, line!.y + line!.height / 2)
  await expect(hidden).toHaveCSS('opacity', '1')
})

for (const board of BOARDS) {
  test(`labels grown to stay readable at low zoom cover no card and no other label: ${board.name}`, async ({ page }) => {
    // A small window, so that every board can zoom out to about 0.8.
    await page.setViewportSize({ width: 1100, height: 640 })
    await open(page, board.file)
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
    await page.keyboard.press('Shift+Digit0')
    await page.keyboard.press('ControlOrMeta+Minus')
    const zoom = () =>
      page.evaluate(() => Number(/scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '')?.[1]))
    // Between FAR_ENTER, where the far view starts, and 0.85, where labels are not grown, so they are grown and still shown.
    await expect
      .poll(async () => {
        const z = await zoom()
        return z > 0.7 && z < 0.85
      })
      .toBe(true)
    await settleMap(page)
    const found = await page.evaluate(() => {
      const box = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      }
      // A label held back (data-hidden) is not shown; it fades out over a moment, so its opacity is not yet 0 right after a zoom.
      const labels = [...document.querySelectorAll<HTMLElement>('[data-label]:not([data-hidden])')]
        .filter((el) => getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).opacity !== '0')
        .map((el) => ({
          id: el.dataset.edge ?? '',
          box: box(el.querySelector('span') ?? el),
          scale: Number.parseFloat(getComputedStyle(el).getPropertyValue('--label-scale')) || 1,
          size: Number.parseFloat(getComputedStyle(el).fontSize),
        }))
      const cards = [...document.querySelectorAll('.react-flow__node-card')].map((el) => ({ id: (el as HTMLElement).dataset.id ?? '', box: box(el) }))
      return { labels, cards }
    })
    const over = (a: { left: number; top: number; right: number; bottom: number }, b: typeof a) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
    for (const label of found.labels) {
      expect(label.scale, `${label.id} scale`).toBeLessThanOrEqual(1.3)
      for (const card of found.cards) expect(over(label.box, card.box), `${label.id} covers ${card.id}`).toBe(false)
    }
    for (let i = 0; i < found.labels.length; i++)
      for (let j = i + 1; j < found.labels.length; j++)
        expect(over(found.labels[i]!.box, found.labels[j]!.box), `${found.labels[i]!.id} covers ${found.labels[j]!.id}`).toBe(false)
    // The crowded boards keep their labels quiet at this zoom, so only the others have any to check.
    if (board.name !== 'forty parts') expect(found.labels.length).toBeGreaterThan(0)
  })
}

test('a lit line takes the hue of the group it leads to: Validator selected, the line to Review is in the fourth hue and wider than a line at rest', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'src/examples/anatomy.board.json')
  await pickPart(page, 'validator')
  const stroke = (id: string) =>
    page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`).evaluate((el) => {
      const style = getComputedStyle(el)
      return { stroke: style.stroke, width: parseFloat(style.strokeWidth) }
    })
  const paint = (name: string) =>
    page.evaluate((token) => {
      const probe = document.createElement('div')
      probe.style.color = `var(${token})`
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }, name)
  // The groups of the example take the hues in order: Project files, Opening a board, Reading the map, Marking and answering.
  const toReview = await stroke('validator-to-review')
  expect(toReview.stroke).toBe(await paint('--group-line-4'))
  // The line to Map is in Reading the map, the third hue. The line from Folder access is in Opening a board, the second hue.
  expect((await stroke('validator-to-canvas')).stroke).toBe(await paint('--group-line-3'))
  expect((await stroke('file-to-validator')).stroke).toBe(await paint('--group-line-2'))
  // A line that does not touch the part is at rest: narrower, and not in a hue.
  const rest = await stroke('agent-writes-file')
  expect(toReview.width).toBeGreaterThan(rest.width)
})

test('a hovered or focused line takes the hue of its target, with no part selected', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'src/examples/anatomy.board.json')
  const edge = page.locator('.react-flow__edge[data-id="validator-to-canvas"]')
  const path = edge.locator('path.react-flow__edge-path')
  const paint = (name: string) =>
    page.evaluate((token) => {
      const probe = document.createElement('div')
      probe.style.color = `var(${token})`
      document.body.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    }, name)
  const rest = await path.evaluate((el) => parseFloat(getComputedStyle(el).strokeWidth))
  // A point on the line away from its label, which sits on the middle.
  const near = await path.evaluate((el: SVGPathElement) => {
    const point = el.getPointAtLength(el.getTotalLength() * 0.3)
    const m = el.getScreenCTM()!
    return { x: point.x * m.a + m.e, y: point.y * m.d + m.f }
  })
  await page.mouse.move(near.x, near.y)
  await expect(path).toHaveCSS('stroke', await paint('--group-line-3'))
  // The pointer changes the ink and not the width: a wider line is a selected one.
  await expect(page.locator('[data-hover-scope] > style').first()).toContainText('[data-edge=')
  expect(await path.evaluate((el) => parseFloat(getComputedStyle(el).strokeWidth))).toBe(rest)
  await page.mouse.move(2, 2)
  await expect(path).not.toHaveCSS('stroke', await paint('--group-line-3'))
  // The keyboard lights it the same way.
  await page.keyboard.press('Tab')
  await edge.evaluate((el: SVGElement) => el.focus())
  await expect(path).toHaveCSS('stroke', await paint('--group-line-3'))
})

test('selecting a line leaves the order of the lines as it was', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'src/examples/anatomy.board.json')
  const layers = () =>
    page.locator('.react-flow__edge').evaluateAll((all) => all.map((el) => `${el.getAttribute('data-id')}:${getComputedStyle(el.closest('svg')!).zIndex}`))
  const before = await layers()
  expect(before.length).toBeGreaterThan(1)
  const path = page.locator('.react-flow__edge[data-id="validator-to-canvas"] path.react-flow__edge-path')
  const near = await path.evaluate((el: SVGPathElement) => {
    const point = el.getPointAtLength(el.getTotalLength() * 0.3)
    const m = el.getScreenCTM()!
    return { x: point.x * m.a + m.e, y: point.y * m.d + m.f }
  })
  await page.mouse.click(near.x, near.y)
  await expect(page.locator('.react-flow__edge.selected')).toHaveCount(1)
  expect(await layers()).toEqual(before)
})
