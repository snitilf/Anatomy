/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { dragMap, type FolderFile, openStandInFolder, settleMap, viewport, writeStandInFile, zoomOf } from './helpers.ts'

test.use({ viewport: { width: 1440, height: 900 } })

/**
 * A notice moves the view only to uncover the map (D273): a board file problem never does, a view that is not fitted never
 * moves, and the revision banner frames a fitted board once below it, and only when it covers a card, a group name or a line
 * label. Dismiss never moves the view.
 */

const BOARDS = {
  'url-shortener': 'e2e/fixtures/url-shortener.board.json',
  'refund-approval': 'e2e/fixtures/refund-approval.board.json',
  'thirteen-parts': 'e2e/fixtures/thirteen-parts.board.json',
}

test.use({ reducedMotion: 'reduce' })

const banner = (page: Page) => page.getByRole('status', { name: 'Revision update' })

/** The screen box of the first card and of the last: neither may move by a pixel. */
const cardBoxes = (page: Page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll('.react-flow__node-card')]
    const box = (el: Element) => {
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    }
    return { first: box(cards[0]!), last: box(cards.at(-1)!) }
  })

/** A revision that changes one summary and nothing else, written as the agent would. */
async function reviseSummary(page: Page, board: FolderFile) {
  const next = structuredClone(board)
  next.revision += 1
  next.components[0]!.summary = `${next.components[0]!.summary} It now retries once.`
  await writeStandInFile(page, 'board.json', JSON.stringify(next))
  await expect(banner(page)).toBeVisible({ timeout: 15_000 })
  await settleMap(page, 400, 4000)
}

async function expectStill(page: Page, before: { view: string; card: Awaited<ReturnType<typeof cardBoxes>> }) {
  expect(await viewport(page)).toBe(before.view)
  const { first, last } = await cardBoxes(page)
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(last[key] - before.card.last[key]), key).toBeLessThanOrEqual(0.5)
  // The first card holds the revised sentence and is as tall as its text, so it may grow, but it does not move or get narrower.
  for (const key of ['x', 'y', 'width'] as const) expect(Math.abs(first[key] - before.card.first[key]), key).toBeLessThanOrEqual(0.5)
  expect(first.height).toBeGreaterThanOrEqual(before.card.first.height - 0.5)
}

/** The reader moves the view: in by a notch, which a fitted board needs before a drag can move it, and then across. */
const pan = async (page: Page) => {
  const map = (await page.locator('.react-flow').boundingBox())!
  await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2)
  await page.mouse.wheel(0, -120)
  await settleMap(page, 400, 4000)
  await dragMap(page, -40, -30)
  await settleMap(page, 400, 4000)
}

/** A summary-only revision with the banner up and then dismissed: the view and the first card stay where they were. */
async function expectBannerStill(page: Page, file: string, prepare?: () => Promise<void>) {
  const board = await openStandInFolder(page, file)
  await prepare?.()
  const before = { view: await viewport(page), card: await cardBoxes(page) }
  await reviseSummary(page, board)
  await expectStill(page, before)
  await banner(page).getByRole('button', { name: 'Dismiss' }).click()
  await expect(banner(page)).toBeHidden()
  await settleMap(page, 400, 4000)
  await expectStill(page, before)
}

test('url-shortener at 1440x900 stays at its fit, 0.86, with the banner and after Dismiss', async ({ page }) => {
  await expectBannerStill(page, BOARDS['url-shortener'])
  expect(await zoomOf(page)).toBeCloseTo(0.8612, 3)
})

test('url-shortener at 1440x900 stays still after a key press', async ({ page }) => {
  await expectBannerStill(page, BOARDS['url-shortener'], async () => {
    await page.keyboard.press('Shift')
    await settleMap(page)
  })
})

for (const [name, file] of Object.entries(BOARDS)) {
  test(`${name} at 1024x768 stays still after a pan`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await expectBannerStill(page, file, () => pan(page))
  })
}

test('a board file with many problems over a fitted board leaves the zoom and the hidden-detail line as they are', async ({ page }) => {
  await openStandInFolder(page, BOARDS['url-shortener'])
  const hidden = page.getByTestId('hidden-detail')
  const text = async () => ((await hidden.count()) === 0 ? '' : ((await hidden.textContent()) ?? ''))
  const before = {
    view: await viewport(page),
    zoom: await zoomOf(page),
    hidden: await text(),
  }
  await writeStandInFile(page, 'board.json', await readFile('e2e/fixtures/many-errors.board.json', 'utf8'))
  await expect(page.getByRole('status', { name: 'Board file problem' })).toBeVisible({ timeout: 15_000 })
  await settleMap(page, 400, 4000)
  expect(await zoomOf(page)).toBe(before.zoom)
  expect(await viewport(page)).toBe(before.view)
  expect(await text()).toBe(before.hidden)
})

test('a banner over thirteen parts at their fit lies above the board, and moves nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const board = await openStandInFolder(page, BOARDS['thirteen-parts'])
  expect(await zoomOf(page)).toBeCloseTo(0.4654, 3)
  const before = await viewport(page)
  await reviseSummary(page, board)
  expect(await viewport(page)).toBe(before)
  const shown = await page.evaluate(() => {
    const bottom = document.querySelector('[role="status"][aria-label="Revision update"]')!.getBoundingClientRect().bottom
    const tops = [...document.querySelectorAll('.react-flow__node-card, [data-group-name], [data-label]')].map((n) => n.getBoundingClientRect().top)
    return { bottom, top: Math.min(...tops) }
  })
  expect(shown.top).toBeGreaterThanOrEqual(shown.bottom)
  await banner(page).getByRole('button', { name: 'Dismiss' }).click()
  await expect(banner(page)).toBeHidden()
  await settleMap(page, 400, 4000)
  expect(await viewport(page)).toBe(before)
})

test('a banner tall enough to cover the fitted board frames it once below itself, with no key, and Dismiss moves nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const board = await openStandInFolder(page, BOARDS['refund-approval'])
  // A banner of one line covers nothing at a fit, so this one is made tall, as a long one would be.
  await page.addStyleTag({ content: '[role="status"][aria-label="Revision update"] { min-height: 160px }' })
  const before = await viewport(page)
  await reviseSummary(page, board)
  const framed = await viewport(page)
  expect(framed).not.toBe(before)
  const shown = await page.evaluate(() => {
    const bottom = document.querySelector('[role="status"][aria-label="Revision update"]')!.getBoundingClientRect().bottom
    const tops = [...document.querySelectorAll('.react-flow__node-card, [data-group-name], [data-label]')].map((n) => n.getBoundingClientRect().top)
    return { bottom, top: Math.min(...tops) }
  })
  expect(shown.top).toBeGreaterThanOrEqual(shown.bottom)
  await banner(page).getByRole('button', { name: 'Dismiss' }).click()
  await expect(banner(page)).toBeHidden()
  await settleMap(page, 400, 4000)
  expect(await viewport(page)).toBe(framed)
})

test('a revision with a new part outside the fitted frame frames the whole board again, clear of the banner', async ({ page }) => {
  const board = await openStandInFolder(page, BOARDS['refund-approval'])
  const before = await zoomOf(page)
  const next = structuredClone(board)
  next.revision += 1
  const { position: _p, ...base } = next.components[0]!
  // A chain of parts, so that some of them land beyond the frame of the board as it was.
  let from = next.components[0]!.id
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const id = `added-in-revision-${n}`
    next.components.push({
      ...base,
      id,
      label: `Added in revision ${n}`,
      summary: 'A part the next revision adds.',
    })
    next.relationships.push({
      ...structuredClone(next.relationships[0]!),
      id: `added-line-${n}`,
      from,
      to: id,
      label: 'hands over to',
    })
    from = id
  }
  await writeStandInFile(page, 'board.json', JSON.stringify(next))
  await expect(banner(page)).toBeVisible({ timeout: 15_000 })
  await settleMap(page, 400, 4000)
  expect(await zoomOf(page)).toBeLessThan(before)
  const shown = await page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const bottom = document.querySelector('[role="status"][aria-label="Revision update"]')!.getBoundingClientRect().bottom
    const boxes = [...document.querySelectorAll('.react-flow__node-card')].map((n) => n.getBoundingClientRect())
    return {
      bottom,
      count: boxes.length,
      top: Math.min(...boxes.map((b) => b.top)),
      end: Math.max(...boxes.map((b) => b.bottom)),
      left: Math.min(...boxes.map((b) => b.left)),
      right: Math.max(...boxes.map((b) => b.right)),
      map: { left: map.left, right: map.right, bottom: map.bottom },
    }
  })
  expect(shown.count).toBe(next.components.length)
  expect(shown.top).toBeGreaterThanOrEqual(shown.bottom)
  expect(shown.end).toBeLessThanOrEqual(shown.map.bottom)
  expect(shown.left).toBeGreaterThanOrEqual(shown.map.left)
  expect(shown.right).toBeLessThanOrEqual(shown.map.right)
})
