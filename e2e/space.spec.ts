/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { dragLine, open, settleMap, viewport, walkStart } from './helpers.ts'
import { bareSpot } from './interaction.ts'
import { expect, test } from './test.ts'

/* What Space does on the map page, and what the drawing tools leave behind. */

test.use({ viewport: { width: 1440, height: 900 } })

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const toolbar = (page: Page) => page.getByRole('toolbar', { name: 'Whiteboard tools' })
const tool = (page: Page, name: string) => toolbar(page).getByRole('button', { name })
const marks = (page: Page) => page.locator('[data-mark]')

test('a clicked control gives Space to the map, and one that has a ring keeps it', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  // The control goes with what Space puts away, and its focus goes to the map.
  await page.locator('.react-flow__node-card').first().click()
  await sidebar.getByRole('button', { name: 'Close', exact: true }).focus()
  await page.keyboard.press('Space')
  await expect(page.locator('[data-map-focus]')).toBeFocused()
  await settleMap(page)
  await page.getByRole('banner').getByRole('button', { name: 'Hide sidebar' }).click()
  await expect(sidebar).toBeHidden()
  await settleMap(page)
  const fitted = await viewport(page)
  await page.keyboard.press('+')
  await expect.poll(() => viewport(page)).not.toBe(fitted)
  await settleMap(page)
  await page.keyboard.press('Space')
  await expect.poll(() => viewport(page), 'the map is fitted').toBe(fitted)
  await expect(sidebar, 'the clicked button was not pressed again').toBeHidden()

  await page.keyboard.press('Tab')
  await expect(page.getByRole('banner').getByRole('button', { name: 'Help', exact: true })).toBeFocused()
  await page.keyboard.press('Space')
  await expect(page.getByRole('menu')).toBeVisible()
})

test('in a walkthrough a short press of Space does the main button, which looks pressed', async ({ page }) => {
  await open(page, SHORTENER)
  await (await walkStart(page.getByRole('complementary', { name: 'Sidebar' }))).click()
  const bar = page.getByRole('region', { name: /^Walkthrough:/ })
  const main = bar.getByRole('button', { name: 'Next' })
  await main.click()
  await bar.getByRole('button', { name: 'Previous' }).click()
  await expect(bar).toContainText('Step 1 of')
  await main.evaluate((button) => {
    new MutationObserver(() => button.hasAttribute('data-pressed') && (button.dataset['wasPressed'] = '')).observe(button, {
      attributeFilter: ['data-pressed'],
    })
  })
  await page.keyboard.press('Space')
  await expect(bar).toContainText('Step 2 of')
  await expect(main).toHaveAttribute('data-was-pressed', '')
})

test('the hand works as Space goes down, and shows after a moment or with a drag', async ({ page }) => {
  // The clock stands still, so the moment passes only when the test says so.
  await page.clock.install()
  await open(page, SHORTENER)
  await settleMap(page)
  await page.keyboard.press('p')
  await page.clock.pauseAt(Date.now() + 60_000)
  const surface = page.locator('[data-draw-surface]')
  const at = await bareSpot(page)
  await page.mouse.move(at.x, at.y)

  await page.keyboard.down('Space')
  await expect(surface).toHaveCount(0)
  await expect(tool(page, 'Pen')).toHaveAttribute('aria-pressed', 'true')
  await page.clock.runFor(250)
  await expect(tool(page, 'Hand')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.up('Space')
  await expect(tool(page, 'Pen')).toHaveAttribute('aria-pressed', 'true')

  const before = await viewport(page)
  await page.keyboard.down('Space')
  await expect(surface).toHaveCount(0)
  await page.mouse.down()
  await page.mouse.move(at.x + 40, at.y - 30, { steps: 4 })
  await expect(tool(page, 'Hand')).toHaveAttribute('aria-pressed', 'true')
  await page.mouse.up()
  await page.keyboard.up('Space')
  expect(await viewport(page)).not.toBe(before)
  await expect(marks(page)).toHaveCount(0)
  await page.clock.resume()
})

test('Save on the note of a drawing turns the pen and the arrow into the Hand, and a drawing with no note keeps the tool', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const sidebar = page.getByRole('complementary')
  const note = sidebar.getByRole('textbox', { name: 'Note', exact: true })
  const draw = async (key: string, up: number) => {
    await page.keyboard.press(key)
    const map = (await page.locator('.react-flow').boundingBox())!
    const from = { x: map.x + 40, y: map.y + map.height - up }
    await dragLine(page, from, { x: from.x + 90, y: from.y - 20 })
    await expect(note).toHaveValue('')
  }

  await draw('p', 100)
  await sidebar.getByRole('button', { name: 'Save' }).click()
  await expect(tool(page, 'Pen')).toHaveAttribute('aria-pressed', 'true')
  await draw('p', 160)
  await note.fill('look here')
  await sidebar.getByRole('button', { name: 'Save' }).click()
  await expect(tool(page, 'Hand')).toHaveAttribute('aria-pressed', 'true')
  await draw('a', 220)
  await note.fill('and here')
  await note.press('ControlOrMeta+Enter')
  await expect(tool(page, 'Hand')).toHaveAttribute('aria-pressed', 'true')
})

test('a lone tap of the pen draws nothing, and a dot that is left alone stays, and takes no room in a fit', async ({ page }) => {
  // The first press puts the first-run hint away, and a fit without it stands a little lower.
  await page.addInitScript(() => window.localStorage.setItem('anatomy:map-hint-seen', '1'))
  await open(page, SHORTENER)
  await settleMap(page)
  const fitted = await viewport(page)
  const map = (await page.locator('.react-flow').boundingBox())!
  const from = { x: map.x + 12, y: map.y + 70 }
  await page.keyboard.press('p')
  await page.mouse.click(from.x, from.y)
  // The same press near ink, as on an "i", still draws.
  await dragLine(page, { x: from.x, y: from.y + 20 }, { x: from.x, y: from.y + 80 })
  await expect(marks(page)).toHaveCount(1)
  await page.mouse.click(from.x, from.y + 8)
  await expect(marks(page)).toHaveCount(2)

  await page.keyboard.press('v')
  await page.mouse.click(from.x, from.y + 60)
  await page.getByRole('complementary').getByRole('button', { name: 'Delete' }).click()
  await expect(marks(page)).toHaveCount(1)
  await page.keyboard.press('Shift+Digit1')
  await expect.poll(() => viewport(page), 'the fit is the one of the empty map').toBe(fitted)
  await page.mouse.click(from.x, from.y + 8)
  await expect(marks(page)).toHaveAttribute('aria-pressed', 'true')
  // With a note it is noticed, so the fit makes room for it, which shows that it stands outside the board.
  await page.getByRole('complementary').getByRole('textbox', { name: 'Note', exact: true }).fill('here')
  await page.getByRole('complementary').getByRole('button', { name: 'Save' }).click()
  await page.keyboard.press('Shift+Digit1')
  await expect.poll(() => viewport(page)).not.toBe(fitted)
})

test('Space in the middle of a line leaves the line in hand, however the pen was chosen', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  let drawn = 0
  for (const choose of [() => tool(page, 'Pen').click(), () => page.keyboard.press('p')]) {
    await page.keyboard.press('v')
    await choose()
    const at = await bareSpot(page)
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + 30, at.y + 5, { steps: 3 })
    await page.keyboard.press('Space')
    await page.mouse.move(at.x + 60, at.y + 15, { steps: 3 })
    await page.mouse.up()
    drawn += 1
    await expect(marks(page)).toHaveCount(drawn)
  }
})
