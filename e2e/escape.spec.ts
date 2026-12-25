import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, pickPart, settle, settleMap } from './helpers.ts'

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

test('Tab after Escape goes back to the card the focus came from', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const card = page.locator('.react-flow__node-card').last()
  await card.focus()
  await page.keyboard.press('Enter')
  await expect(card).toHaveClass(/\bselected\b/)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('application', { name: 'Map of the board' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(card).toBeFocused()
  await expect(card).not.toHaveClass(/\bselected\b/)
})

/** What the map shows while it holds the focus: the ring is drawn by the map's ::after, inset. */
const mapRing = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector('[data-map-focus]')
    if (!map) return ''
    const after = getComputedStyle(map, '::after')
    return `${after.boxShadow} ${after.outlineStyle}`
  })

test('the map shows a ring after Escape to someone who moves with Tab, and to nobody else', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const map = page.getByRole('application', { name: 'Map of the board' })
  const card = page.locator('.react-flow__node-card').last()
  await card.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(map).toBeFocused()
  await expect.poll(() => mapRing(page)).not.toMatch(/inset/)

  await page.keyboard.press('Tab')
  await card.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(map).toBeFocused()
  await expect.poll(() => mapRing(page)).toMatch(/inset/)
  await page.keyboard.press('Tab')
  await expect(card).toBeFocused()
  await expect.poll(() => mapRing(page)).not.toMatch(/inset/)
})

test('a click on empty map space draws no ring', async ({ page }) => {
  await open(page, SHORTENER)
  await settleMap(page)
  const map = page.getByRole('application', { name: 'Map of the board' })
  const pane = page.locator('.react-flow__pane')
  const box = (await pane.boundingBox())!
  await page.mouse.click(box.x + 6, box.y + box.height - 6)
  await expect.poll(() => mapRing(page)).not.toMatch(/inset/)
  await map.focus()
  await page.mouse.click(box.x + 6, box.y + box.height - 6)
  await expect.poll(() => mapRing(page)).not.toMatch(/inset/)
})

const overview = (page: Page) => page.getByTestId('overview')
const pageBack = (page: Page) => overview(page).getByRole('button', { name: /^Back to / })
const side = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const inFront = (page: Page, view: 'map' | 'overview') => expect(page.locator('main')).toHaveAttribute('data-view', view)

/** The page of a part, read some way down, and the link on it that leads to the Overview. */
async function throughLink(page: Page) {
  await page.setViewportSize({ width: 1440, height: 420 })
  await open(page, SHORTENER)
  await pickPart(page, 'create-endpoint')
  const link = side(page).locator('[data-overview-count]').first()
  await link.scrollIntoViewIfNeeded()
  const left = await side(page)
    .locator('[data-scroll]')
    .evaluate((el) => el.scrollTop)
  await link.click()
  await inFront(page, 'overview')
  await expect(pageBack(page)).toBeVisible()
  return left
}

/** What Back puts on the screen: the view, the page of the panel, how far it is read, where the focus is, and what is chosen. */
const after = async (page: Page) => {
  await inFront(page, 'map')
  await settle(page)
  return page.evaluate(() => ({
    title: document.querySelector('#sidebar h2')?.textContent,
    scroll: document.querySelector('#sidebar [data-scroll]')!.scrollTop,
    focus: document.activeElement?.outerHTML.slice(0, 80),
    chosen: [...document.querySelectorAll<HTMLElement>('.react-flow__node.selected')].map((el) => el.dataset.id),
    backs: document.querySelectorAll('#sidebar [aria-label^="Back to"]').length,
  }))
}

test('Escape on an Overview page that has a Back goes where that Back goes, and without one it stays', async ({ page }) => {
  const left = await throughLink(page)
  await pageBack(page).hover()
  await expect(page.getByRole('tooltip')).toContainText('Esc')
  await pageBack(page).click()
  const byBack = await after(page)
  expect(byBack.scroll).toBe(left)

  await page.reload()
  await throughLink(page)
  await page.keyboard.press('Escape')
  expect(await after(page)).toEqual(byBack)

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(pageBack(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await settle(page)
  await inFront(page, 'overview')
})

test('Escape on such a page closes only the search, the menu or the dialog that is open', async ({ page }) => {
  await throughLink(page)
  for (const [what, openIt] of [
    ['the search', () => page.keyboard.press('ControlOrMeta+k')],
    ['the shortcut sheet', () => page.keyboard.press('?')],
    ['the menu of the board', () => page.getByRole('banner').locator('[aria-haspopup]').first().click()],
  ] as const) {
    await openIt()
    const layer = page.locator('dialog[open], [role="dialog"], [role="menu"]').filter({ visible: true })
    await expect(layer.first(), what).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(layer, what).toHaveCount(0)
    await inFront(page, 'overview')
    await expect(pageBack(page), what).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await inFront(page, 'map')
})

for (const [width, pointer] of [
  [1440, 'fine'],
  [900, 'fine'],
  [1211, 'coarse'],
] as const)
  test(`Tab goes through the foot of the map from left to right, at ${width} with a ${pointer} pointer`, async ({ page }) => {
    if (pointer === 'coarse') {
      const devtools = await page.context().newCDPSession(page)
      await devtools.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] })
    }
    await page.setViewportSize({ width, height: 800 })
    await open(page, SHORTENER)
    // Undo and redo take the focus once there is something to undo and to redo.
    for (const key of ['ArrowRight', 'ArrowRight']) {
      await page.locator('.react-flow__node-card').first().focus()
      await page.keyboard.press('m')
      await page.keyboard.press(key)
      await page.keyboard.press('Enter')
    }
    await page.keyboard.press('ControlOrMeta+z')
    // At the lowest zoom there is nothing to zoom out to.
    await page.keyboard.press('ControlOrMeta+=')
    const bar = (name: string) => page.getByRole('toolbar', { name })
    const first = bar('Zoom').getByRole('button').first()
    await expect(first).toBeEnabled()
    await first.focus()
    const names: (string | null)[] = []
    const at = () => page.evaluate(() => (document.activeElement?.closest('[role="toolbar"]') ? document.activeElement.getAttribute('aria-label') : null))
    for (let name = await at(); name !== null; name = await at()) {
      names.push(name.replace(/\d+%.*/, 'level'))
      await page.keyboard.press('Tab')
    }
    expect(names).toEqual(['Undo', 'Redo', 'Zoom out', 'Zoom level', 'Zoom in', 'Fit board', 'Select'])
    // The tools are one stop, and the arrows go on inside it, as before.
    await bar('Whiteboard tools').getByRole('button', { name: 'Select' }).focus()
    await page.keyboard.press('ArrowRight')
    await expect(bar('Whiteboard tools').getByRole('button', { name: 'Hand' })).toBeFocused()
    // Neither bar covers the other, side by side or one over the other.
    const [zoom, tools] = [(await bar('Zoom').boundingBox())!, (await bar('Whiteboard tools').boundingBox())!]
    expect(tools.y + tools.height <= zoom.y || tools.x >= zoom.x + zoom.width).toBe(true)
  })
