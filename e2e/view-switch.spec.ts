/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { nextFrame, open } from './helpers.ts'

/*
 * The Overview page loads on its own script. Whatever the timing of that script, no frame may show the map hidden
 * while the page is not there yet: the reader sees the map, then the page, never an empty panel between them.
 * A logger samples every animation frame, from the first one of the document, and each test reads its log.
 */

const EXAMPLE = 'src/examples/claude-code-harness.board.json'
const CROWDED = 'e2e/fixtures/sixty-parts.board.json'
/** The Overview page's script, as the production build names it. */
const PAGE_SCRIPT = '**/assets/OverviewPage-*.js'

interface Frame {
  t: number
  /** The map is in the panel and hidden. */
  mapHidden: boolean
  /** The Overview page's heading is in the document. */
  page: boolean
}

function logFrames() {
  const w = window as unknown as { __frames: Frame[] }
  w.__frames = []
  const tick = () => {
    const canvas = document.querySelector('main [class*="canvas"]')
    w.__frames.push({
      t: Math.round(performance.now()),
      mapHidden: canvas !== null && getComputedStyle(canvas).visibility === 'hidden',
      page: document.querySelector('[data-testid="overview"] h1') !== null,
    })
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames)
const resetFrames = (page: Page) => page.evaluate(() => void ((window as unknown as { __frames: Frame[] }).__frames.length = 0))

/** Waits for the page and a few frames after it, then fails on any frame with the map hidden and no page. */
async function expectNoEmptyFrame(page: Page, where: string) {
  await expect(page.getByTestId('overview').getByRole('heading', { level: 1 })).toBeVisible()
  // A few frames after the page, counted by the logger itself.
  await expect.poll(async () => (await frames(page)).filter((f) => f.page).length).toBeGreaterThanOrEqual(10)
  const log = await frames(page)
  expect(
    log.some((f) => f.page),
    `${where}: a frame with the page`,
  ).toBe(true)
  const empty = log.filter((f) => f.mapHidden && !f.page)
  expect(empty, `${where}: frames with the map hidden and no page (${empty.length} of ${log.length})`).toEqual([])
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(logFrames)
})

test('the switch from the map to the Overview shows the page in the frame the map hides', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await resetFrames(page)
  await page.getByRole('tab', { name: 'Overview' }).click()
  await expectNoEmptyFrame(page, 'tab switch')
})

test('while the page script is still on its way, the map stays in front until the page is ready', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  let requested = () => {}
  const asked = new Promise<void>((resolve) => (requested = resolve))
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(PAGE_SCRIPT, async (route) => {
    requested()
    await held
    await route.continue()
  })
  await open(page, EXAMPLE)
  await resetFrames(page)
  await page.getByRole('tab', { name: 'Overview' }).click()
  await asked
  for (let i = 0; i < 20; i++) await nextFrame(page)
  await expect(page.locator('.react-flow__node-card').first(), 'the map while the page loads').toBeVisible()
  release()
  await expectNoEmptyFrame(page, 'held script')
})

test('a reload on the Overview shows the page with no empty frame before it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  await page.getByRole('tab', { name: 'Overview' }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  expect(new URL(page.url()).hash).toBe('#overview')
  await page.reload()
  await expectNoEmptyFrame(page, 'reload on #overview')
})

test('the sidebar has the same left edge and width on the Map and on the Overview', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLE)
  const sidebar = page.getByTestId('inspector')
  await expect(sidebar).toBeVisible()
  const onMap = await sidebar.boundingBox()
  await page.getByRole('tab', { name: 'Overview' }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await expect(sidebar).toBeVisible()
  await expect(sidebar).not.toHaveAttribute('inert')
  const onOverview = await sidebar.boundingBox()
  expect(onOverview).toEqual(onMap)
  // The page ends where the sidebar begins.
  const pageBox = await page.getByTestId('overview').boundingBox()
  expect(Math.round(pageBox!.x + pageBox!.width)).toBe(Math.round(onMap!.x))
  // The page comes first in the document, so the tab order follows the screen.
  expect(
    await page
      .getByTestId('overview')
      .evaluate((el, aside) => Boolean(el.compareDocumentPosition(aside!) & Node.DOCUMENT_POSITION_FOLLOWING), await sidebar.elementHandle()),
  ).toBe(true)
  // The grip over the sidebar's left edge is whole beside the page, not half under it.
  const grip = await page.evaluate((x) => [x - 3, x + 3].map((at) => document.elementFromPoint(at, 400)?.getAttribute('role')), onMap!.x)
  expect(grip).toEqual(['separator', 'separator'])
  // Back on the map it has not moved.
  await page.getByRole('tab', { name: 'Map' }).click()
  expect(await sidebar.boundingBox()).toEqual(onMap)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('a crowded board that opens on the Overview shows no empty frame', async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('Board file').setInputFiles(CROWDED)
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true')
    await expectNoEmptyFrame(page, 'phone opening')
  })
})
