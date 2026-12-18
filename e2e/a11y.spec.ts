/// <reference lib="dom" />
/**
 * Accessibility checks with axe: the map, the sidebar with its Details and Review panels, a part open in Details, and the
 * Overview, in light and dark, at a wide window and at mid width, where the sidebar is a drawer.
 * The board has a note in every state, so the Review panel has every group.
 * Each surface is its own test, so no test scans long enough to time out on a loaded machine.
 */
import { AxeBuilder } from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { cardTransform, chooseTheme, drawerRested, grabbable, open, openStandInFolder, pickPart, settleMap, showSidebar, storedLayer } from './helpers.ts'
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

/** The every-state board open on the map, in the color scheme and at the window size the test runs in. */
async function openEveryState(page: Page, scheme: 'light' | 'dark', size: { width: number; height: number }) {
  await chooseTheme(page, scheme)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize(size)
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
}

for (const scheme of ['light', 'dark'] as const) {
  for (const size of WINDOWS) {
    test(`axe finds no violation on the map, ${scheme} at ${size.width}`, async ({ page }) => {
      await openEveryState(page, scheme, size)
      expect(await scan(page, 'map')).toEqual([])
    })

    test(`axe finds no violation on the sidebar Details panel, ${scheme} at ${size.width}`, async ({ page }) => {
      await openEveryState(page, scheme, size)
      await showSidebar(page)
      const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
      await sidebar.getByRole('tab', { name: /^Details/ }).click()
      expect(await scan(page, 'details')).toEqual([])
    })

    test(`axe finds no violation on a part open in Details, ${scheme} at ${size.width}`, async ({ page }) => {
      await openEveryState(page, scheme, size)
      await showSidebar(page)
      const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
      await sidebar.getByRole('tab', { name: /^Details/ }).click()
      await page.locator('.react-flow__node-card[data-id="web-form"]').click()
      await expect(sidebar.getByRole('heading', { level: 2, name: 'Web form' })).toBeVisible()
      await drawerRested(page)
      expect(await scan(page, 'part')).toEqual([])
    })

    test(`axe finds no violation on the sidebar Review panel, ${scheme} at ${size.width}`, async ({ page }) => {
      await openEveryState(page, scheme, size)
      await showSidebar(page)
      const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
      await sidebar.getByRole('tab', { name: /^Review/ }).click()
      await expect(sidebar.getByRole('region', { name: 'Answers' })).toBeVisible()
      expect(await scan(page, 'review')).toEqual([])
    })

    test(`axe finds no violation on the shortcut sheet, ${scheme} at ${size.width}`, async ({ page }) => {
      await openEveryState(page, scheme, size)
      await page.keyboard.press('?')
      await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
      expect(await scan(page, 'shortcuts')).toEqual([])
    })

    test(`axe finds no violation on the Overview, ${scheme} at ${size.width}`, async ({ page }) => {
      await openEveryState(page, scheme, size)
      await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
      await expect(page.getByTestId('overview')).toBeVisible()
      expect(await scan(page, 'overview')).toEqual([])
    })
  }
}

const REFUND = 'e2e/fixtures/refund-approval.board.json'

/** The every-state board, open on the map in a wide window. */
async function openStates(page: Page) {
  await page.setViewportSize(WINDOWS[0])
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await showSidebar(page)
  return page.getByRole('complementary', { name: 'Sidebar' })
}

test('an arrow-key move of a card is kept after a reload', async ({ page }) => {
  await openStandInFolder(page, REFUND)
  const spot = await grabbable(page, { dx: 40, dy: 0 })
  await page.mouse.click(spot.x, spot.y)
  const start = await cardTransform(page, spot.id)
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  // The keys are saved together once they stop, and the saved place is the one on the map.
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
  await page.keyboard.press('Tab')
  const skip = page.getByRole('button', { name: 'Skip to map' })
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
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: 'Play Approve and pay' }).click()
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

test('the arrow keys on the sidebar tabs move between the tabs during a walkthrough, and do not step it', async ({ page }) => {
  const sidebar = await openStates(page)
  await sidebar.getByRole('button', { name: /^Play Create a short link/ }).click()
  const bar = page.getByRole('region', { name: 'Walkthrough: Create a short link' })
  await expect(bar.getByText(/^Step 1 of/)).toBeVisible()
  await sidebar.getByRole('tab', { name: /^Details/ }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(sidebar.getByRole('tab', { name: /^Review/ })).toBeFocused()
  await expect(bar.getByText(/^Step 1 of/)).toBeVisible()
})

test.describe('focus in the panels after an action takes its row away', () => {
  test('Still true in Possibly outdated, with no row left, goes to the panel heading', async ({ page }) => {
    const sidebar = await openStates(page)
    await sidebar.getByRole('tab', { name: /^Review/ }).click()
    await sidebar.getByRole('region', { name: 'Possibly outdated' }).getByRole('button', { name: 'Still true' }).click()
    await expect(sidebar.getByRole('region', { name: 'Possibly outdated' })).toHaveCount(0)
    await expect(sidebar.getByRole('heading', { level: 2, name: 'Review' })).toBeFocused()
  })

  test('Delete in Needs relinking goes to the next row, then to the panel heading when the group is gone', async ({ page }) => {
    await page.setViewportSize(WINDOWS[0])
    const { text, layer } = await everyState()
    const lost = { ...(layer.notes.at(-1) as Record<string, unknown>), id: 'note-lost0001', text: 'A second note with no part' }
    await seedFolder(page, text, { ...layer, notes: [...layer.notes, lost] })
    await page.goto('/')
    await page.getByRole('button', { name: 'Open folder' }).click()
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await showSidebar(page)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await sidebar.getByRole('tab', { name: /^Review/ }).click()
    const group = sidebar.getByRole('region', { name: 'Needs relinking' })
    await expect(group.locator('li')).toHaveCount(2)
    await group.locator('li').first().getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(group.locator('li')).toHaveCount(1)
    await expect(group.locator('li').first().getByRole('button').first()).toBeFocused()
    await group.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(group).toHaveCount(0)
    await expect(sidebar.getByRole('heading', { level: 2, name: 'Review' })).toBeFocused()
  })

  test("Escape in a note field in Details puts focus back on the note's Edit button", async ({ page }) => {
    const sidebar = await openStates(page)
    await sidebar.getByRole('tab', { name: /^Details/ }).click()
    await pickPart(page, 'web-form')
    await showSidebar(page)
    await sidebar.getByRole('button', { name: 'Edit note' }).click()
    await expect(sidebar.getByRole('textbox', { name: 'Edit note' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(sidebar.getByRole('textbox', { name: 'Edit note' })).toHaveCount(0)
    await expect(sidebar.getByRole('button', { name: 'Edit note' })).toBeFocused()
  })
})
