/// <reference lib="dom" />
/**
 * A click on the ground or the name of a big box chooses it: its edge is marked on the map, and the panel shows its page,
 * with its parts as rows. What lies inside it is still chosen by itself, and a drag of the ground still moves the map.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { drawCircle, drawerRested, openStandInFolder, settleMap, showNotes } from './helpers.ts'

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const REFUND = 'e2e/fixtures/refund-approval.board.json'
/** Opens in the far view at this size. */
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'

interface Board {
  groups: { id: string; label: string; description?: string }[]
  components: { id: string; label: string; group?: string }[]
}

const panel = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const title = (page: Page) => panel(page).getByRole('heading', { level: 2 })
const rows = (page: Page) => panel(page).getByRole('region', { name: 'Parts' }).locator('[data-row]')
const area = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="group:${id}"] > div`)
const name = (page: Page, id: string) => page.locator(`[data-group-name="${id}"]`)
const chosen = (page: Page) => page.locator('.react-flow__node-group-area > div[data-chosen]')
const field = (page: Page) => panel(page).getByRole('textbox', { name: /^Add a (note|question)/ })
const WORDS = 'split this in two'

/** How the map is moved and zoomed now. */
const view = (page: Page) =>
  page.evaluate(() => {
    const at = new DOMMatrix(document.querySelector<HTMLElement>('.react-flow__viewport')!.style.transform)
    return { x: at.e, zoom: at.a }
  })

/** A board in a window where the user has closed the panel. Gives its boxes, each with the names of its parts. */
async function openClosed(page: Page, file: string) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    if (localStorage.getItem('anatomy:sidebar') === null) localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, groups: {} }))
  })
  const board = (await openStandInFolder(page, file)) as unknown as Board
  return board.groups.map((g) => ({ ...g, parts: board.components.filter((c) => c.group === g.id) }))
}

async function rested(page: Page) {
  await drawerRested(page)
  await settleMap(page, 300)
}

/** A point of the box where nothing else lies: what the pointer meets there is the box itself. */
async function ground(page: Page, id: string) {
  const spot = await page.evaluate((group) => {
    const node = document.querySelector(`.react-flow__node[data-id="group:${group}"]`)!
    const r = node.getBoundingClientRect()
    // From the foot of the box up, clear of its name.
    for (let y = r.bottom - 6; y > r.top + 6; y -= 8)
      for (let x = r.left + 6; x < r.right - 6; x += 8) if (node.contains(document.elementFromPoint(x, y))) return { x, y }
    return undefined
  }, id)
  expect(spot, `bare ground of ${id}`).toBeDefined()
  return spot!
}

const clickGround = async (page: Page, id: string) => {
  const at = await ground(page, id)
  await page.mouse.click(at.x, at.y)
}

/** A point of the window outside every box. */
async function outside(page: Page) {
  const spot = await page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    for (let x = map.left + 8; x < map.right; x += 16) {
      const met = document.elementFromPoint(x, map.top + 80)
      if (met?.classList.contains('react-flow__pane')) return { x, y: map.top + 80 }
    }
    return undefined
  })
  expect(spot, 'bare map').toBeDefined()
  return spot!
}

/** Where every card stands on the screen. */
const places = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('.react-flow__node-card')].map((el) => JSON.stringify(el.getBoundingClientRect())))

for (const file of [SHORTENER, REFUND]) {
  const on = file.split('/').at(-1)

  test(`a click on the ground or the name of a box shows its page, and Escape, Space or a click outside closes it (${on})`, async ({ page }) => {
    // The first press puts the first-run hint away, and the fit that follows a close would sit lower without it.
    await page.addInitScript(() => localStorage.setItem('anatomy:map-hint-seen', '1'))
    const [box] = await openClosed(page, file)
    const before = await places(page)
    await clickGround(page, box!.id)
    await expect(title(page)).toHaveText(box!.label)
    await expect(chosen(page)).toHaveCount(1)
    await expect(area(page, box!.id)).toHaveAttribute('data-chosen', 'true')
    if (box!.description) await expect(panel(page).getByText(box!.description)).toBeVisible()
    await expect(rows(page)).toHaveCount(box!.parts.length)
    for (const [i, part] of box!.parts.entries()) await expect(rows(page).nth(i)).toContainText(part.label)
    await expect(field(page)).toHaveValue('')

    await rested(page)
    await page.keyboard.press('Escape')
    await expect(panel(page)).toBeHidden()
    await expect(chosen(page)).toHaveCount(0)
    await rested(page)
    expect(await places(page)).toEqual(before)

    await name(page, box!.id).click()
    await expect(title(page)).toHaveText(box!.label)
    await expect(chosen(page)).toHaveCount(1)
    await rested(page)
    await page.keyboard.press('Space')
    await expect(panel(page)).toBeHidden()
    await expect(chosen(page)).toHaveCount(0)

    await rested(page)
    await clickGround(page, box!.id)
    await expect(panel(page)).toBeVisible()
    await rested(page)
    const out = await outside(page)
    await page.mouse.click(out.x, out.y)
    await expect(panel(page)).toBeHidden()
    await expect(chosen(page)).toHaveCount(0)
  })

  test(`a note written on a box is still about the box after a reload (${on})`, async ({ page }) => {
    const [box] = await openClosed(page, file)
    await clickGround(page, box!.id)
    await expect(title(page)).toHaveText(box!.label)
    await rested(page)
    await page.keyboard.press('c')
    await expect(field(page)).toBeFocused()
    await field(page).fill(WORDS)

    // Words that are not saved hold the panel, and wait for their box.
    const out = await outside(page)
    await page.mouse.click(out.x, out.y)
    await expect(chosen(page)).toHaveCount(0)
    await expect(panel(page)).toBeVisible()
    await rested(page)
    await clickGround(page, box!.id)
    await expect(field(page)).toHaveValue(WORDS)

    await field(page).press('ControlOrMeta+Enter')
    await expect(field(page)).toHaveValue('')
    await expect(panel(page).getByText(WORDS)).toBeVisible()
    await expect(page.locator('[data-save-state="saved"]')).toBeAttached()

    await page.reload()
    await rested(page)
    await clickGround(page, box!.id)
    await expect(title(page)).toHaveText(box!.label)
    await expect(panel(page).getByText(WORDS)).toBeVisible()

    // In the notes the row names the box, and leads to it.
    await page.keyboard.press('Escape')
    await showNotes(page)
    await panel(page).getByRole('button', { name: box!.label, exact: true }).click()
    await expect(chosen(page)).toHaveCount(1)
    await expect(area(page, box!.id)).toHaveAttribute('data-chosen', 'true')
  })

  test(`a card, a line or a drawing inside a box is chosen by itself (${on})`, async ({ page }) => {
    const [box] = await openClosed(page, file)
    const part = box!.parts[0]!
    await page.locator(`.react-flow__node-card[data-id="${part.id}"]`).click()
    await expect(title(page)).toHaveText(part.label)
    await expect(chosen(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await rested(page)

    await page.locator('[data-label]').first().click()
    await expect(panel(page)).toBeVisible()
    await expect(chosen(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await rested(page)

    // A circle drawn on the bare ground of the box, and a click on its line.
    const at = await ground(page, box!.id)
    await drawCircle(page, { x: at.x, y: at.y - 90 }, { x: at.x + 130, y: at.y })
    await page.keyboard.press('Escape')
    await rested(page)
    const circle = (await page.locator('[data-mark]').boundingBox())!
    await page.mouse.click(circle.x + 3, circle.y + circle.height / 2)
    await expect(title(page)).toHaveText('Circle')
    await expect(chosen(page)).toHaveCount(0)
  })

  test(`a drag of the ground or the name of a box chooses nothing (${on})`, async ({ page }) => {
    const [box] = await openClosed(page, file)
    for (const tool of ['v', 'h']) {
      await page.keyboard.press(tool)
      const at = await ground(page, box!.id)
      const was = await view(page)
      await page.mouse.move(at.x, at.y)
      await page.mouse.down()
      await page.mouse.move(at.x + 40, at.y + 20, { steps: 6 })
      await page.mouse.up()
      await rested(page)
      expect((await view(page)).x, `the map pans with ${tool}`).toBeCloseTo(was.x + 40, 0)
      await expect(chosen(page)).toHaveCount(0)
      await expect(panel(page)).toBeHidden()
    }
    await page.keyboard.press('v')
    const r = (await name(page, box!.id).boundingBox())!
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width / 2 + 60, r.y + r.height / 2 + 40, { steps: 6 })
    await page.mouse.up()
    await rested(page)
    await expect(chosen(page)).toHaveCount(0)
    await expect(panel(page)).toBeHidden()

    // With the Hand a click still explains what it hits.
    await page.keyboard.press('h')
    await clickGround(page, box!.id)
    await expect(title(page)).toHaveText(box!.label)
  })

  test(`Tab reaches a box by its name, a row chooses its part, and Back returns (${on})`, async ({ page }) => {
    const boxes = await openClosed(page, file)
    await page.locator('[data-map-focus]').focus()
    const reached = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.groupName)
    // Tab into the map lands on a part, and the name of its box is one Shift+Tab before it.
    await page.keyboard.press('Tab')
    await expect(page.locator('.react-flow__node-card:focus')).toHaveCount(1)
    await page.keyboard.press('Shift+Tab')
    await expect(page.locator('[data-group-name]:focus')).toHaveCount(1)
    const met: (string | undefined)[] = [await reached()]
    for (let i = 0; i < 40 && met.length < boxes.length; i++) {
      await page.keyboard.press('Tab')
      const id = await reached()
      if (id !== undefined && !met.includes(id)) met.push(id)
    }
    expect([...met].sort()).toEqual(boxes.map((b) => b.id).sort())

    // Back round to the first of the names that Tab met, and Enter on it.
    const box = boxes.find((b) => b.id === met.at(-1))!
    await expect(name(page, box.id)).toBeFocused()
    await expect(name(page, box.id)).toHaveAccessibleName(box.label)
    await page.keyboard.press('Enter')
    await expect(title(page)).toHaveText(box.label)
    await expect(chosen(page)).toHaveCount(1)
    // The focus stays on the map, on the name, and the next Tab goes into its box.
    await expect(name(page, box.id)).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.locator(`.react-flow__node-card[data-id]:focus`)).toHaveCount(1)

    await rows(page).filter({ hasText: box.parts[0]!.label }).click()
    await expect(title(page)).toHaveText(box.parts[0]!.label)
    await expect(chosen(page)).toHaveCount(0)
    await panel(page)
      .getByRole('button', { name: `Back to ${box.label}` })
      .click()
    await expect(title(page)).toHaveText(box.label)
    await expect(chosen(page)).toHaveCount(1)
  })
}

test('from far away a click on a box chooses it and zooms to it', async ({ page }) => {
  const [box] = await openClosed(page, SIXTY)
  await expect(page.locator('[data-far]').first()).toBeAttached()
  for (const click of [() => clickGround(page, box!.id), () => page.locator(`button[data-far-label="${box!.id}"]`).click()]) {
    const was = (await view(page)).zoom
    await click()
    await expect(title(page)).toHaveText(box!.label)
    await expect(rows(page)).toHaveCount(box!.parts.length)
    await expect(area(page, box!.id)).toHaveAttribute('data-chosen', 'true')
    await rested(page)
    expect((await view(page)).zoom).toBeGreaterThan(was)
    await page.keyboard.press('Shift+1')
    await rested(page)
    await expect(panel(page)).toBeHidden()
  }
})
