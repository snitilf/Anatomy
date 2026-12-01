import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { grabbable, open, pickConnection, pickPart, settleMap, viewport } from './helpers.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const FORTY = 'e2e/fixtures/forty-parts.board.json'

const zoomOf = async (page: Page) => {
  const match = /scale\(([\d.]+)\)/.exec(await viewport(page))
  return match ? Number(match[1]) : 0
}

test('a board with many parts opens fitted whole, and Fit keeps showing the whole board', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await open(page, FORTY)
  // More than fifteen parts: the first view is the whole board, however small the text.
  const opened = await zoomOf(page)
  expect(opened).toBeLessThan(0.5)
  const first = await page.locator('.react-flow__node-card').first().boundingBox()
  expect(first?.x).toBeGreaterThanOrEqual(0)
  expect(first?.y).toBeGreaterThanOrEqual(0)

  await page.getByRole('button', { name: 'Fit board' }).click()
  await expect.poll(() => zoomOf(page)).toBeCloseTo(opened, 2)
})

test('a small board is framed larger than before, and cards hold a title, three summary lines, and the badge row', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  expect(await zoomOf(page)).toBeGreaterThan(0.6)
  const fits = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node-card > div')].every((card) => card.scrollHeight <= card.clientHeight + 1),
  )
  expect(fits).toBe(true)
})

test('the map hint shows once, until the first click, and stays gone after a reload', async ({ page }) => {
  await open(page, REFUND)
  const hint = page.getByRole('note').filter({ hasText: 'Drag a card to move it' })
  await expect(hint).toBeVisible()
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await expect(hint).toBeHidden()
  await page.reload()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(hint).toBeHidden()
})

test('the map hint is not shown on a narrow screen and is not used up there', async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 800 })
  await open(page, REFUND)
  await expect(page.getByRole('note')).toHaveCount(0)
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(page.getByRole('note').filter({ hasText: 'Drag a card to move it' })).toBeVisible()
})

test('Ctrl and wheel changes the zoom by at most about 20 per cent per event', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  // A board opens fitted, at the lowest zoom, so it is zoomed in to 100% first to leave room to zoom out.
  await open(page, SHORTENER)
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Shift+Digit0')
  await expect.poll(() => zoomOf(page)).toBeCloseTo(1, 3)
  const before = await zoomOf(page)
  const box = (await page.locator('.react-flow__pane').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 400)
  await page.keyboard.up('Control')
  await expect.poll(() => zoomOf(page)).toBeLessThan(before)
  const after = await zoomOf(page)
  expect(after / before).toBeGreaterThanOrEqual(1 / 1.21)
})

test('a card dropped under the inspector is brought back into view', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await open(page, REFUND)
  const spot = await grabbable(page)
  const map = (await page.locator('.react-flow__pane').boundingBox())!
  const start = (await page.locator(`.react-flow__node-card[data-id="${spot.id}"]`).boundingBox())!
  await page.mouse.move(spot.x, spot.y)
  await page.mouse.down()
  // Out past the right edge of the map, over the inspector: the middle of the card lands 120 px beyond the edge, wherever it was held.
  await page.mouse.move(spot.x + (map.x + map.width + 120 - (start.x + start.width / 2)), spot.y, { steps: 12 })
  await page.mouse.up()
  await settleMap(page)
  const card = (await page.locator(`.react-flow__node-card[data-id="${spot.id}"]`).boundingBox())!
  expect(card.x).toBeGreaterThanOrEqual(map.x)
  // The card's middle is back inside the map. Its far edge may still sit a few pixels past it, where the pan reaches its limit.
  expect(card.x + card.width / 2).toBeLessThanOrEqual(map.x + map.width)
})

test('an example chosen from the start screen moves focus to the sidebar heading', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /How the Claude Code harness works/ }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { level: 2 }).first()).toBeFocused()
})

test('a part picked by name in the command menu takes focus to its sidebar heading, so Tab goes on into its panel', async ({ page }) => {
  await open(page, 'src/examples/claude-code-harness.board.json')
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Permission check')
  await menu
    .getByRole('option', { name: /^Permission check/ })
    .first()
    .click()
  const heading = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { level: 2, name: 'Permission check' })
  await expect(heading).toBeFocused()
  // The part's lesson is a few presses away, not a walk through the whole page.
  let presses = 0
  while (presses < 15) {
    await page.keyboard.press('Tab')
    presses++
    if (await page.evaluate(() => /^Approval gate/.test(document.activeElement?.textContent?.trim() ?? ''))) break
  }
  expect(presses).toBeLessThan(15)
})

test('on a phone, a part picked by name in the command menu takes focus to the heading of the sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, 'src/examples/claude-code-harness.board.json')
  await page.getByRole('button', { name: 'Search' }).click()
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Permission check')
  await menu
    .getByRole('option', { name: /^Permission check/ })
    .first()
    .click()
  const sheet = page.getByRole('region', { name: 'Sidebar' })
  await expect(sheet.getByRole('heading', { level: 2, name: 'Permission check' })).toBeFocused()
})

test('the map hint can be closed with its button', async ({ page }) => {
  await open(page, REFUND)
  await page.getByRole('button', { name: 'Dismiss hint' }).click()
  await expect(page.getByRole('note')).toHaveCount(0)
})

test('selecting a part softens the other lines, and a selected connection is drawn at 1.75px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const opacities = () => page.evaluate(() => [...document.querySelectorAll<SVGElement>('.react-flow__edge g[data-faded]')].length)
  expect(await opacities()).toBe(0)

  await pickPart(page, 'manager-approval')
  expect(await opacities()).toBeGreaterThan(0)

  await pickConnection(page, 'approved payout version')
  await expect
    .poll(() =>
      page.evaluate(() => {
        const path = document.querySelector<SVGPathElement>('.react-flow__edge.selected .react-flow__edge-path')
        return path ? getComputedStyle(path).strokeWidth : ''
      }),
    )
    .toBe('1.75px')
})

test('the panel starts at the top for every new selection', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 480 })
  await open(page, REFUND)
  const inspector = page.getByRole('complementary', { name: 'Sidebar' })
  const scroller = inspector.locator('[data-scroll]')
  await pickPart(page, 'policy-check')
  await scroller.evaluate((el) => el.scrollTo({ top: 400 }))
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await pickPart(page, 'manager-approval')
  await expect(inspector.getByRole('heading', { name: 'Manager approval', level: 2 })).toBeVisible()
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(0)
})

test('a part opens on its summary and flow, with the citations closed', async ({ page }) => {
  await open(page, REFUND)
  const inspector = page.getByRole('complementary', { name: 'Sidebar' })
  await pickPart(page, 'manager-approval')
  await expect(inspector.getByRole('region', { name: 'Connections' })).toBeVisible()
  await expect(inspector.getByRole('button', { name: /^Cited, not checked/ })).toHaveAttribute('aria-expanded', 'false')
})

test('the composer stays in reach, C focuses it, and a closed group is remembered', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await open(page, REFUND)
  const inspector = page.getByRole('complementary', { name: 'Sidebar' })
  const field = inspector.getByRole('textbox', { name: 'Add a note' })
  // On the overview, with the list scrolled to the top, the field is already on screen.
  await expect(field).toBeInViewport()
  await expect(field).not.toBeFocused()
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press('c')
  await expect(field).toBeFocused()
  await page.keyboard.press('Escape')

  const startHere = inspector.getByRole('button', { name: /^Start here/ })
  await expect(startHere).toHaveAttribute('aria-expanded', 'true')
  await startHere.click()
  await expect(startHere).toHaveAttribute('aria-expanded', 'false')
  const stored = await page.evaluate(() => (JSON.parse(localStorage.getItem('anatomy:sidebar') ?? '{}') as { groups?: Record<string, boolean> }).groups)
  expect(stored).toEqual({ 'start-here': false })
})

test('Add from the keyboard keeps focus in the field, even after a press that ended outside the form', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const inspector = page.getByRole('complementary', { name: 'Sidebar' })
  const field = inspector.getByRole('textbox', { name: 'Add a note' })
  await field.fill('Kept in the field')
  const box = (await field.boundingBox())!
  await page.mouse.move(box.x + 20, box.y + 10)
  await page.mouse.down()
  await page.mouse.move(300, 300, { steps: 4 })
  await page.mouse.up()
  await field.focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(inspector.getByRole('button', { name: 'Add', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(inspector.getByRole('region', { name: 'Notes' }).getByText('Kept in the field')).toBeVisible()
  await expect(field).toBeFocused()
})
