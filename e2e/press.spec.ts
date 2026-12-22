/// <reference lib="dom" />
import { expect, test } from './test.ts'
import { readFile } from 'node:fs/promises'
import { holdEach } from './holdEach.ts'
import { open, openKept, pickConnection, pickPart, play, raw, showReview, showSidebar, toFar, viewArrived } from './helpers.ts'
import { openStates } from './states.ts'

/*
 * Everything that can be pressed answers the press, in every state of the page. The wall of maps needs a server that knows
 * folders, so home-page.spec.ts holds its cards.
 */

test.use({ viewport: { width: 1440, height: 900 } })

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

test('the home page of someone with no map yet', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: /^Play the first walkthrough of / })).toHaveCount(3)
  await holdEach(page)
})

test('the map with the sidebar', async ({ page }) => {
  await openStates(page)
  await showSidebar(page)
  await holdEach(page)
})

test('a part selected', async ({ page }) => {
  await openStates(page)
  await pickPart(page, 'link-store')
  await holdEach(page)
})

test('a connection selected', async ({ page }) => {
  await openStates(page)
  await pickConnection(page, 'submit long URL')
  await viewArrived(page)
  await holdEach(page)
})

test('the far view', async ({ page }) => {
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  expect(await toFar(page)).toBe(true)
  await holdEach(page, '[data-detail]')
})

test('a walkthrough playing', async ({ page }) => {
  await open(page, SHORTENER)
  await play(page, raw(SHORTENER).scenarios[0]!.title)
  await holdEach(page)
})

test('Review with a note in every state, and the way back of a toast', async ({ page }) => {
  await openStates(page)
  await showReview(page)
  await holdEach(page, 'aside[data-testid="inspector"]')
  // Review holds what needs a decision, so the note to delete is the one whose part was removed.
  await page.getByTestId('inspector').getByText('Note whose part was removed').hover()
  await page.getByTestId('inspector').getByRole('button', { name: 'Delete' }).first().click()
  await expect(page.locator('[data-sonner-toast] [data-button]')).toBeVisible()
  // The toast is still on its way in, and a press would miss it.
  await page.waitForFunction(() => document.querySelector('[data-sonner-toast]')!.getAnimations().length === 0)
  await holdEach(page, '[data-sonner-toaster]')
})

for (const view of ['goal', 'on this board', 'walkthroughs', 'open items', 'references']) {
  test(`the Overview, ${view}`, async ({ page }) => {
    await openStates(page)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    const overview = page.getByTestId('overview')
    await overview
      .getByRole('button', { name: new RegExp(`^${view}`, 'i') })
      .first()
      .click()
    await holdEach(page, '[data-testid="overview"]')
  })
}

for (const [name, trigger] of [
  ['the menu of the board', /^url shortener/i],
  ['Help', /^Help/],
  ['Send to agent', /^Send to agent/],
] as const) {
  test(`the popover of ${name}`, async ({ page }) => {
    await openStates(page)
    await page.getByRole('banner').getByRole('button', { name: trigger }).click()
    const popup = '[role="menu"], [role="dialog"]'
    await expect(page.locator(popup).first()).toBeVisible()
    await holdEach(page, popup)
  })
}

test('the sidebar of the Overview, with the status key', async ({ page }) => {
  // The popover of the key holds signs and words only, so what is pressed is its button and what stands around it.
  await openStates(page)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await showSidebar(page)
  await expect(page.getByTestId('inspector').getByRole('button', { name: 'Status key' })).toBeVisible()
  await holdEach(page, 'aside[data-testid="inspector"]')
})

test('the command menu', async ({ page }) => {
  await openStates(page)
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible()
  await holdEach(page, '[role="dialog"]')
})

test('the dialogs', async ({ page }) => {
  await openKept(page, await readFile(SHORTENER, 'utf8'))
  const dialog = page.locator('dialog[open]')
  for (const name of [/keyboard shortcuts/i, /how to/i]) {
    await page.getByRole('banner').getByRole('button', { name: /^Help/ }).click()
    await page.getByRole('menuitem', { name }).click()
    await expect(dialog).toBeVisible()
    await holdEach(page, 'dialog[open]')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
  await page.locator('[data-board-menu]').click()
  await page.getByRole('button', { name: /^Delete / }).click()
  await expect(dialog).toBeVisible()
  await holdEach(page, 'dialog[open]')
})

test('the composer', async ({ page }) => {
  await openStates(page)
  await pickPart(page, 'link-store')
  const panel = page.getByTestId('inspector')
  await panel.getByRole('textbox').last().fill('A note')
  await holdEach(page, 'aside[data-testid="inspector"] form')
})

test('a shortcut shows its press on the button of its command', async ({ page }) => {
  await open(page, SHORTENER)
  await showSidebar(page)
  // A key came last, so the look is there at once.
  await page.keyboard.press('Shift')
  const looks = await page.locator('button[data-command]:not(:disabled, [aria-disabled="true"])').evaluateAll((buttons) =>
    buttons.map((button) => {
      const look = () => [getComputedStyle(button).scale, getComputedStyle(button).backgroundColor].join(' ')
      const rest = look()
      button.toggleAttribute('data-pressed', true)
      const held = look()
      button.toggleAttribute('data-pressed', false)
      return { command: button.getAttribute('data-command'), shows: held !== rest && !held.startsWith('none'), letsGo: look() === rest }
    }),
  )
  expect(looks.length).toBeGreaterThan(5)
  expect(looks.filter((look) => !look.shows || !look.letsGo)).toEqual([])
})
