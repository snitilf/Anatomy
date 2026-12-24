/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { nextFrame, open, showReview, showSidebar } from './helpers.ts'
import { openStates } from './states.ts'

/* What eases in and out: the change of view in the side panel, the menus and popovers, and the docked side panel itself. */

test.use({ viewport: { width: 1440, height: 900 } })

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

test('the picture of the old view in the side panel keeps its open folds drawn', async ({ page }) => {
  await open(page, SHORTENER)
  const panel = page.getByTestId('inspector')
  await expect(panel.locator('[data-state="open"]').first()).toBeVisible()
  // Read the picture in the task that puts it in the page, before any frame can take it away.
  await panel.evaluate((aside) => {
    const layer = aside.querySelector('[aria-hidden="true"][inert]')!
    new MutationObserver((_, watching) => {
      if (!layer.firstElementChild) return
      watching.disconnect()
      const folds = [...layer.querySelectorAll('[data-state="open"]')]
      Object.assign(window, {
        seen: folds.map((fold) => ({ height: fold.getBoundingClientRect().height, words: (fold as HTMLElement).innerText.trim().length })),
      })
    }).observe(layer, { childList: true })
  })
  await page.locator('.react-flow__node-card').first().click()
  const seen = await page.waitForFunction(() => (window as unknown as { seen?: { height: number; words: number }[] }).seen)
  const folds = await seen.jsonValue()
  expect(folds!.length).toBeGreaterThan(0)
  for (const fold of folds!) {
    expect(fold.height).toBeGreaterThan(0)
    expect(fold.words).toBeGreaterThan(0)
  }
})

const POPUPS = ':is([role="menu"], [role="dialog"])[data-side]'
const banner = (page: Page, name: RegExp) => page.getByRole('banner').getByRole('button', { name })

test('the five menus and popovers ease, and nothing else is taken for one', async ({ page }) => {
  await openStates(page)
  const eases = async () => {
    const popup = page.locator(POPUPS)
    await expect(popup).toHaveCount(1)
    await expect(popup).toBeVisible()
    await expect(popup).toHaveCSS('transition-property', 'opacity, scale')
    await page.keyboard.press('Escape')
    await expect(popup).toHaveCount(0)
  }
  await expect(page.locator(POPUPS)).toHaveCount(0)
  for (const name of [/^url shortener/i, /^Send to agent/, /^Help/]) {
    await banner(page, name).click()
    await eases()
  }
  // The status key stands beside the Overview, and the picker of a note whose part was removed is in Review.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await showSidebar(page)
  await page.getByRole('button', { name: 'Status key' }).click()
  await eases()
  await showReview(page)
  await page.getByTestId('inspector').getByRole('button', { name: 'Attach to' }).first().click()
  await eases()
})

test('a menu closed and opened in a hurry ends as asked and blocks nothing', async ({ page }) => {
  await open(page, SHORTENER)
  const trigger = banner(page, /^Help/)
  const popup = page.locator(POPUPS)
  const at = (await trigger.boundingBox())!
  // A quick hand: the next press comes as soon as the one before it is taken, while the menu is still on its way.
  let opened = false
  const press = async () => {
    await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2)
    opened = !opened
    await expect(trigger).toHaveAttribute('aria-expanded', String(opened))
  }

  for (let i = 0; i < 4; i++) await press()
  await expect(popup).toHaveCount(0)
  for (let i = 0; i < 3; i++) await press()
  await expect(popup).toBeVisible()
  await expect(popup).toHaveCSS('opacity', '1')

  // With a way out that takes long, a click where the menu was reaches what is under it.
  const box = (await popup.boundingBox())!
  const middle: [number, number] = [box.x + box.width / 2, box.y + box.height / 2]
  await page.addStyleTag({ content: ':root:root { --dur-quick: 5s }' })
  await press()
  await expect(popup).toHaveAttribute('data-ending-style', '')
  const under = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('main'), middle)
  expect(under).toBe(true)
})

/**
 * Presses the bar's sidebar button and follows the docked panel, or its picture, for some frames. It returns the first
 * place on the way, in percent of the panel's width to the right of its own place.
 */
function pressAndLook(page: Page) {
  return page.evaluate(async () => {
    const toggle = [...document.querySelectorAll<HTMLElement>('header button')].find((b) => /^(Show|Hide) sidebar$/.test(b.getAttribute('aria-label') ?? ''))
    toggle!.click()
    let seen = { shift: 0, width: 0, panels: 0 }
    for (let frame = 0; frame < 8 && !(seen.shift > 0 && seen.shift < 100); frame++) {
      await new Promise(requestAnimationFrame)
      const asides = [...document.querySelectorAll<HTMLElement>('main aside')]
      const aside = asides[0]
      seen = { shift: aside ? Number.parseFloat(getComputedStyle(aside).translate) || 0 : 0, width: aside?.offsetWidth ?? 0, panels: asides.length }
    }
    return seen
  })
}

test('the docked side panel slides out and back in, and stands at once after a key', async ({ page }) => {
  await open(page, SHORTENER)
  const panels = page.locator('main aside')
  const toggle = banner(page, /^(Show|Hide) sidebar$/)
  await expect(panels).toHaveCount(1)
  const width = (await panels.boundingBox())!.width
  // A press of the pointer, so that the clicks made from the page below count as the pointer's.
  await page.mouse.click(2, 898)

  const closing = await pressAndLook(page)
  expect(closing.panels).toBe(1)
  expect(closing.width).toBe(width)
  expect(closing.shift).toBeGreaterThan(0)
  expect(closing.shift).toBeLessThan(100)
  await expect(page.getByTestId('inspector')).toHaveCount(0)
  await expect(panels).toHaveCount(0)

  const opening = await pressAndLook(page)
  expect(opening.panels).toBe(1)
  expect(opening.shift).toBeGreaterThan(0)
  expect(opening.shift).toBeLessThan(100)
  await expect(panels).toHaveCSS('translate', 'none')
  await expect(page.getByTestId('inspector')).toBeVisible()

  await toggle.focus()
  await page.keyboard.press('Enter')
  await nextFrame(page)
  await expect(panels).toHaveCount(0, { timeout: 0 })
  await page.keyboard.press('Enter')
  await nextFrame(page)
  await expect(panels).toHaveCSS('translate', 'none', { timeout: 0 })
})

/** Counts the moves started on the side panel and on the Overview's column, from here on. */
async function countMoves(page: Page) {
  await page.evaluate(() => {
    const moves = { panel: 0, section: 0 }
    Object.assign(window, { moves })
    const animate = Element.prototype.animate
    Element.prototype.animate = function (this: Element, ...args: Parameters<Element['animate']>) {
      if (this.matches('main aside')) moves.panel++
      if (this.matches('[data-overview-column]')) moves.section++
      return animate.apply(this, args)
    }
  })
  return () => page.evaluate(() => (window as unknown as { moves: { panel: number; section: number } }).moves)
}

test('a change of page fades without travel, and so does a change of section', async ({ page }) => {
  await open(page, SHORTENER)
  await expect(page.locator('main aside')).toHaveCount(1)
  const moves = await countMoves(page)
  const places = page.getByRole('navigation', { name: 'Places' })
  const sections = page.getByTestId('overview').getByRole('navigation', { name: 'Overview' })
  // There and back with the pointer: the side panel is neither slid out over the Overview nor slid back onto the map.
  for (const name of ['Overview', 'Map', 'Overview']) await places.getByRole('button', { name }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  expect(await moves()).toEqual({ panel: 0, section: 0 })
  // A section that is chosen fades in. After a key it is there at once.
  await sections.getByRole('button', { name: 'References' }).click()
  await expect(page.getByTestId('overview').getByRole('heading', { name: 'References' })).toBeVisible()
  expect(await moves()).toEqual({ panel: 0, section: 1 })
  await sections.getByRole('button', { name: 'Goal' }).press('Enter')
  await expect(page.getByTestId('overview').getByRole('heading', { level: 1 })).toBeVisible()
  expect(await moves()).toEqual({ panel: 0, section: 1 })
  // Asked for by its button, the panel still slides, out and back in.
  await places.getByRole('button', { name: 'Map' }).click()
  await banner(page, /^Hide sidebar$/).click()
  await expect.poll(async () => (await moves()).panel).toBe(1)
  await banner(page, /^Show sidebar$/).click()
  await expect.poll(async () => (await moves()).panel).toBe(2)
})
