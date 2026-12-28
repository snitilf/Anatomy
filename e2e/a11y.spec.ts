/// <reference lib="dom" />
/**
 * Accessibility checks with axe: the map, the sidebar with its first view and the notes, a part open in Details, and the
 * Overview, at a wide window and at mid width, where the sidebar is a drawer.
 * The board has a note in every state, so the page of the notes has every section.
 * Each surface is its own test, so no test scans long enough to time out on a loaded machine.
 */
import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import {
  cardTransform,
  drawerRested,
  grabbable,
  open,
  openStandInFolder,
  pickPart,
  settleMap,
  showNotes,
  showSidebar,
  storedLayer,
  walkStart,
} from './helpers.ts'
import { everyState, seedFolder } from './states.ts'

const WINDOWS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
] as const

/**
 * What axe found on the page as it stands, one line per rule with the elements it names.
 * The map settles before the scan, so the page stands still and the fonts are in.
 * Every rule runs on the whole page, except contrast, which leaves out faded line labels: they are inactive context in the spotlight.
 */
async function scan(page: Page, surface: string) {
  await settleMap(page)
  const everything = await new AxeBuilder({ page }).disableRules(['color-contrast']).analyze()
  const contrast = await new AxeBuilder({ page }).withRules(['color-contrast']).exclude('[data-faded]').analyze()
  return [...everything.violations, ...contrast.violations].map(
    (v) => `${surface}: ${v.id} (${v.impact}) ${v.nodes.map((n) => `${n.target.join(' ')} ${n.html.slice(0, 110)}`).join(' | ')}`,
  )
}

/** The every-state board open on the map, at the window size the test runs in. */
async function openEveryState(page: Page, size: { width: number; height: number }) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(size)
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

for (const size of WINDOWS) {
  test(`axe finds no violation on the map at ${size.width}`, async ({ page }) => {
    await openEveryState(page, size)
    expect(await scan(page, 'map')).toEqual([])
  })

  test(`axe finds no violation on the first view of the sidebar at ${size.width}`, async ({ page }) => {
    await openEveryState(page, size)
    await showSidebar(page)
    expect(await scan(page, 'details')).toEqual([])
  })

  test(`axe finds no violation on a part open in Details at ${size.width}`, async ({ page }) => {
    await openEveryState(page, size)
    await showSidebar(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await page.locator('.react-flow__node-card[data-id="web-form"]').click()
    await expect(sidebar.getByRole('heading', { level: 2, name: 'Web form' })).toBeVisible()
    await drawerRested(page)
    expect(await scan(page, 'part')).toEqual([])
  })

  test(`axe finds no violation on the page of the notes at ${size.width}`, async ({ page }) => {
    await openEveryState(page, size)
    await showSidebar(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await showNotes(page)
    await expect(sidebar.getByRole('region', { name: 'New answers' })).toBeVisible()
    expect(await scan(page, 'notes')).toEqual([])
  })

  test(`axe finds no violation on the shortcut sheet at ${size.width}`, async ({ page }) => {
    await openEveryState(page, size)
    await page.keyboard.press('?')
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
    expect(await scan(page, 'shortcuts')).toEqual([])
  })

  test(`axe finds no violation on the Overview at ${size.width}`, async ({ page }) => {
    await openEveryState(page, size)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await expect(page.getByTestId('overview')).toBeVisible()
    expect(await scan(page, 'overview')).toEqual([])
  })
}

const REFUND = 'e2e/fixtures/refund-approval.board.json'

/** The every-state board, open on the map in a wide window. */
async function openStates(page: Page) {
  await page.setViewportSize(WINDOWS[0])
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await showSidebar(page)
  return page.getByRole('complementary', { name: 'Sidebar' })
}

test('a part moved with the keys in move mode is kept after a reload, and the arrow keys alone leave it where it is', async ({ page }) => {
  await openStandInFolder(page, REFUND)
  const spot = await grabbable(page)
  await page.mouse.click(spot.x, spot.y)
  const start = await cardTransform(page, spot.id)
  // The arrow keys move focus, never the part.
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await page.locator(`.react-flow__node-card[data-id="${spot.id}"]`).focus()
  expect(await cardTransform(page, spot.id)).toBe(start)
  // M picks it up, the arrows move it, and Enter drops it and saves it.
  await page.keyboard.press('m')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Enter')
  // The saved place is the one on the map.
  await expect
    .poll(async () => {
      const saved = (await storedLayer(page))?.positions[spot.id]
      return saved && `translate(${saved.x}px, ${saved.y}px)` === (await cardTransform(page, spot.id))
    })
    .toBe(true)
  const moved = await cardTransform(page, spot.id)
  expect(moved).not.toBe(start)
  await page.reload()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  expect(await cardTransform(page, spot.id)).toBe(moved)
})

test('Skip to map is the first stop on the map and takes focus onto a card, and is gone on the Overview', async ({ page }) => {
  await open(page, REFUND)
  const skip = page.getByRole('button', { name: 'Skip to map' })
  // At the edge itself, a browser drew its rim as a thin line over the title.
  expect(await skip.evaluate((e) => e.getBoundingClientRect().bottom)).toBeLessThan(-8)
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press('Enter')
  await expect(page.locator('.react-flow__node-card:focus')).toHaveCount(1)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await expect(skip).toHaveCount(0)
})

test('Skip to map takes focus onto a group in the far view, where the cards cannot take it', async ({ page }) => {
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await expect(page.locator('.react-flow__node-card:focus')).toHaveCount(0)
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-unit] button:focus, button[data-far-label]:focus')).toHaveCount(1)
})

test('a step from the arrow keys on the map moves focus to its card, which says how many connections it has, and the bar keeps its own focus', async ({
  page,
}) => {
  await open(page, REFUND)
  await (await walkStart(page.getByRole('complementary', { name: 'Sidebar' }), 'Approve and pay')).click()
  const bar = page.getByRole('region', { name: 'Walkthrough: Approve and pay' })
  const next = bar.getByRole('button', { name: 'Next' })
  await expect(bar.getByText('Step 1 of 5')).toBeVisible()
  await next.click()
  await expect(bar.getByText('Step 2 of 5')).toBeVisible()
  await expect(next).toBeFocused()
  await page.locator('.react-flow__node-card').first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(bar.getByText('Step 3 of 5')).toBeVisible()
  const focused = page.locator('.react-flow__node:focus')
  await expect(focused).toHaveCount(1)
  expect(await focused.getAttribute('aria-description')).toMatch(/\d+ connections?( in| out|: \d+ out, \d+ in)\.$/)
  const third = await focused.getAttribute('data-id')
  await page.keyboard.press('ArrowLeft')
  await expect(bar.getByText('Step 2 of 5')).toBeVisible()
  await expect.poll(() => page.locator('.react-flow__node:focus').getAttribute('data-id')).not.toBe(third)
  await expect(page.locator('.react-flow__node:focus')).toHaveCount(1)
})

test.describe('focus in the panels after an action takes its row away', () => {
  test('Still true in the notes keeps the note, which is not sent, with the focus on it', async ({ page }) => {
    const sidebar = await openStates(page)
    await showNotes(page)
    const unsent = sidebar.getByRole('region', { name: 'Not sent' })
    const before = await unsent.getByRole('listitem').count()
    await unsent.getByRole('button', { name: 'Still true' }).click()
    await expect(unsent.getByRole('button', { name: 'Still true' })).toHaveCount(0)
    await expect(unsent.getByRole('listitem')).toHaveCount(before)
    await expect(unsent.locator(':focus')).toHaveCount(1)
  })

  test('Delete in the notes goes to the next row, then to the panel heading when the section is gone', async ({ page }) => {
    await page.setViewportSize(WINDOWS[0])
    const { text, layer } = await everyState()
    const lost = layer.notes.at(-1) as Record<string, unknown>
    await seedFolder(page, text, {
      ...layer,
      notes: [lost, { ...lost, id: 'note-lost0001', text: 'A second note with no part' }],
      answers: [],
      sent: undefined,
    })
    await page.goto('/')
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await showSidebar(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await showNotes(page)
    const group = sidebar.getByRole('region', { name: 'Not sent' })
    await expect(group.locator('li')).toHaveCount(2)
    await group.locator('li').first().getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(group.locator('li')).toHaveCount(1)
    await expect(group.locator('li').first().getByRole('button').first()).toBeFocused()
    await group.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(group).toHaveCount(0)
    await expect(sidebar.getByRole('heading', { level: 2, name: 'Notes', exact: true })).toBeFocused()
  })

  test("Escape in a note field in Details puts focus back on the note's Edit button", async ({ page }) => {
    const sidebar = await openStates(page)
    await pickPart(page, 'web-form')
    await showSidebar(page)
    await sidebar.getByRole('button', { name: 'Edit note' }).click()
    await expect(sidebar.getByRole('textbox', { name: 'Edit note' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(sidebar.getByRole('textbox', { name: 'Edit note' })).toHaveCount(0)
    await expect(sidebar.getByRole('button', { name: 'Edit note' })).toBeFocused()
  })
})
