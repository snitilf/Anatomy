/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { open, openedView, openStandInFolder, settleMap, showSidebar, standInFolder, viewport, writeStandInFile, zoomOf } from './helpers.ts'
import { FAR_ENTER } from '../src/canvas/far.ts'

const RP_LOOP = 'src/canvas/fixtures/rp-loop.board.json'

test.use({ reducedMotion: 'reduce' })

// In a 900x700 window the loop board fits in the title level, and in a 640x480 one in the far view, whose lines route around the cards.
for (const size of [
  { width: 900, height: 700, far: false },
  { width: 640, height: 480, far: true },
  { width: 1440, height: 900, far: false },
]) {
  test(`Fit keeps every drawn line and card of the loop board inside the map at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    await open(page, RP_LOOP)
    await page.keyboard.press('Shift+1')
    // With reduced motion the end state is immediate: the view stops changing.
    let last = ''
    await expect
      .poll(async () => {
        const now = await viewport(page)
        const same = now === last
        last = now
        return same
      })
      .toBe(true)
    const outside = await insideMap(page)
    expect(outside.far).toBe(size.far)
    expect(outside.drawn).toBeGreaterThan(0)
    expect(outside.bad).toEqual([])
  })
}

async function insideMap(page: Page) {
  return page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const far = document.querySelector('[data-hover-scope][data-far]') !== null
    const paths = far
      ? [...document.querySelectorAll<SVGPathElement>('[data-unit] path[data-hit]')]
      : [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-path')]
    const cards = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')]
    const bad: string[] = []
    for (const el of [...paths, ...cards]) {
      const r = el.getBoundingClientRect()
      if (r.left < map.left - 1 || r.right > map.right + 1 || r.top < map.top - 1 || r.bottom > map.bottom + 1)
        bad.push(el.closest('[data-unit]')?.getAttribute('data-unit') ?? el.getAttribute('data-id') ?? el.id)
    }
    return { far, drawn: paths.length + cards.length, bad }
  })
}

test('Fit frames the lines of the board that was opened last, not the one before', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 })
  await standInFolder(page, await readFile('e2e/fixtures/forty-parts.board.json', 'utf8'))
  await openedView(page)
  // The folder takes another board as a later revision.
  const next = { ...(JSON.parse(await readFile(RP_LOOP, 'utf8')) as { title: string }), revision: 100 }
  await writeStandInFile(page, 'board.json', JSON.stringify(next))
  await expect(page.getByRole('heading', { name: next.title }).first()).toBeAttached()
  // A board with no remembered view may open on the Overview; the fit is the map's.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
  await expect(page.getByRole('button', { name: 'Fit board' })).toBeVisible()
  await page.keyboard.press('Shift+1')
  let last = ''
  await expect
    .poll(async () => {
      const now = await viewport(page)
      const same = now === last
      last = now
      return same
    })
    .toBe(true)
  const outside = await insideMap(page)
  expect(outside.drawn).toBeGreaterThan(0)
  expect(outside.bad).toEqual([])
})

/** Waits for the view to stop moving. */
async function still(page: Page) {
  let last = ''
  await expect
    .poll(async () => {
      const now = await viewport(page)
      const same = now === last
      last = now
      return same
    })
    .toBe(true)
}

/** The state Fit must leave: the far view, with its lines inside the map, at a zoom below the far-view zoom that the lines were framed at. */
async function farWithLinesInside(page: Page) {
  const outside = await insideMap(page)
  expect(outside.far).toBe(true)
  expect(outside.bad).toEqual([])
  expect(await zoomOf(page)).toBeLessThan(FAR_ENTER)
}

// The 13-part board fits at 0.467 in 1024x768 with its cards alone, and at 0.441 with the far-view lines, so it opens in the near view there.
const THIRTEEN = 'e2e/fixtures/thirteen-parts.board.json'

test('Fit after the window grew keeps the far view with its lines inside the map, where the cards alone fit above the far-view zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 })
  await open(page, THIRTEEN)
  expect((await insideMap(page)).far).toBe(true)
  await page.setViewportSize({ width: 1024, height: 768 })
  await still(page)
  await farWithLinesInside(page)
  await page.keyboard.press('Shift+1')
  await still(page)
  await farWithLinesInside(page)
})

test('Fit after a revision keeps the far view with its lines inside the map, where the cards alone fit above the far-view zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 })
  const board = await openStandInFolder(page, THIRTEEN)
  expect((await insideMap(page)).far).toBe(true)
  const next = structuredClone(board)
  next.revision += 1
  next.components[0]!.summary = `${next.components[0]!.summary} Changed in this revision.`
  await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
  await expect(page.getByRole('status', { name: 'Revision update' })).toContainText(`Revision ${next.revision}:`, { timeout: 15_000 })
  await page.setViewportSize({ width: 1024, height: 830 })
  await settleMap(page)
  await page.keyboard.press('Shift+1')
  await still(page)
  await farWithLinesInside(page)
})

const zoomNow = async (page: Page) => Number.parseFloat(/scale\(([\d.]+)\)/.exec(await viewport(page))?.[1] ?? 'NaN')

test('a revision banner leaves thirteen parts in the near view at 0.45, below the banner, and Dismiss leaves it there', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const board = await openStandInFolder(page, THIRTEEN)
  await settleMap(page)
  expect((await insideMap(page)).far).toBe(false)
  const next = structuredClone(board)
  next.revision += 1
  next.components[0]!.summary = `${next.components[0]!.summary} Changed in this revision.`
  await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
  const banner = page.getByRole('status', { name: 'Revision update' })
  await expect(banner).toContainText(`Revision ${next.revision}:`, { timeout: 15_000 })
  await settleMap(page)
  await page.keyboard.press('Shift+1')
  await still(page)
  expect(await zoomNow(page)).toBeCloseTo(0.45, 3)
  const shown = await page.evaluate(() => {
    const banner = document.querySelector('[role="status"][aria-label="Revision update"]')!.getBoundingClientRect()
    const tops = [...document.querySelectorAll('.react-flow__node-card')].map((n) => n.getBoundingClientRect().top)
    return { far: document.querySelector('[data-hover-scope][data-far]') !== null, bannerBottom: banner.bottom, top: Math.min(...tops) }
  })
  expect(shown.far).toBe(false)
  expect(shown.top).toBeGreaterThanOrEqual(shown.bannerBottom)
  await banner.getByRole('button', { name: 'Dismiss' }).click()
  await expect(banner).toBeHidden()
  await still(page)
  expect(await zoomNow(page)).toBeCloseTo(0.45, 3)
  expect((await insideMap(page)).far).toBe(false)
})

test('Fit board beside the open drawer holds the harness example at 0.45 in the near view', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await open(page, 'e2e/fixtures/agent-loop-hub.board.json')
  await showSidebar(page)
  await page.getByRole('button', { name: 'Fit board' }).click()
  await still(page)
  expect(await zoomNow(page)).toBeCloseTo(0.45, 3)
  expect((await insideMap(page)).far).toBe(false)
})

// The open drawer lifts the tool bar above the zoom bar, which takes 44px more at the bottom. Thirteen parts fit the map with no
// drawer at 0.452, and beside the drawer 547px of their height fit the 570 that are left.
test('Fit board beside the open drawer holds thirteen parts at 0.45 in the near view, clear of the drawer and the tool bar', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await open(page, THIRTEEN)
  await settleMap(page)
  await showSidebar(page)
  await page.getByRole('button', { name: 'Fit board' }).click()
  await still(page)
  expect(await zoomNow(page)).toBeCloseTo(0.45, 3)
  const shown = await page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const drawer = document.querySelector('aside[data-drawer][data-open]')!.getBoundingClientRect()
    const bars = [...document.querySelectorAll('.react-flow [role="toolbar"]')].filter((b) => !b.closest('.react-flow__viewport'))
    const boxes = [...document.querySelectorAll('.react-flow__node, .react-flow__edge-path')].map((n) => n.getBoundingClientRect())
    return {
      far: document.querySelector('[data-hover-scope][data-far]') !== null,
      left: Math.min(...boxes.map((b) => b.left)) - map.left,
      top: Math.min(...boxes.map((b) => b.top)) - map.top,
      right: drawer.left - Math.max(...boxes.map((b) => b.right)),
      bottom: Math.min(...bars.map((b) => b.getBoundingClientRect().top)) - Math.max(...boxes.map((b) => b.bottom)),
    }
  })
  expect(shown.far).toBe(false)
  expect(shown.left).toBeGreaterThanOrEqual(4)
  expect(shown.top).toBeGreaterThanOrEqual(0)
  expect(shown.right).toBeGreaterThanOrEqual(4)
  expect(shown.bottom).toBeGreaterThanOrEqual(8)
})
