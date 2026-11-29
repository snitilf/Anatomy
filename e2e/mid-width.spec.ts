/// <reference lib="dom" />
/**
 * Mid width (760 to 1100 px): the sidebar is a drawer over the right of the map, closed on first view.
 * The map keeps the whole panel, so opening and closing the drawer never moves it.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, viewport } from './helpers.ts'

const HARNESS = 'src/examples/claude-code-harness.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'
const WINDOWS = [
  { width: 1024, height: 768, panel: 1006 },
  { width: 900, height: 700, panel: 882 },
] as const

const drawer = (page: Page) => page.locator('aside[data-drawer]')
const toggle = (page: Page) => page.getByRole('button', { name: /^(Show|Hide) sidebar$/ })
const card = (page: Page, id: string) => page.locator(`.react-flow__node-card[data-id="${id}"]`)
const mapBox = (page: Page) => page.locator('.react-flow').evaluate((el) => {
  const r = el.getBoundingClientRect()
  return { left: r.left, right: r.right, width: r.width, height: r.height }
})
/** The drawer is at rest: a pointer open takes 200 ms to slide in. */
const rested = (page: Page) => page.waitForTimeout(300)

for (const win of WINDOWS) {
  test.describe(`${win.width}x${win.height}`, () => {
    test.use({ viewport: { width: win.width, height: win.height } })

    test('opens closed with the whole panel for the map, and the toggle opens it without moving the map', async ({ page }) => {
      await open(page, HARNESS)
      await expect(drawer(page)).toBeHidden()
      expect((await mapBox(page)).width).toBe(win.panel)
      await expect(page.locator('[data-detail]').first()).not.toHaveAttribute('data-detail', 'far')

      const before = { box: await mapBox(page), view: await viewport(page) }
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      const box = await drawer(page).boundingBox()
      expect(box?.width).toBe(360)
      expect(Math.round((box?.x ?? 0) + (box?.width ?? 0))).toBe(Math.round(before.box.right))
      await expect(page.getByRole('button', { name: 'Hide sidebar' })).toHaveAttribute('aria-pressed', 'true')
      await expect(drawer(page).locator('h2').first()).toBeFocused()
      expect(await mapBox(page)).toEqual(before.box)
      expect(await viewport(page)).toBe(before.view)
    })

    test('selecting a part opens the drawer on it and moves the part clear of it', async ({ page }) => {
      await open(page, HARNESS)
      await card(page, 'context-window').click()
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page).locator('h2').first()).toHaveText('Context and memory files')
      await expect.poll(async () => {
        const c = await card(page, 'context-window').boundingBox()
        const d = await drawer(page).boundingBox()
        return c && d ? Math.round(d.x - (c.x + c.width)) >= 0 : false
      }).toBe(true)

      // Another card switches the drawer to it and leaves it open.
      await card(page, 'you').click()
      await expect(drawer(page).locator('h2').first()).toHaveText('You and your prompt')
      await expect(drawer(page)).toBeVisible()
    })

    test('Escape closes the drawer and keeps the part, then clears it, and focus goes back to the toggle', async ({ page }) => {
      await open(page, HARNESS)
      await card(page, 'you').click()
      await expect(drawer(page)).toBeVisible()
      const selected = page.locator('.react-flow__node-card[data-id="you"] [data-selected], .react-flow__node-card[data-id="you"][data-selected]')
      await expect(selected.first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(drawer(page)).toBeHidden()
      await expect(selected.first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(selected).toHaveCount(0)

      // Opened from the toggle, it gives focus back to the toggle.
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(drawer(page)).toBeHidden()
      await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeFocused()
    })

    test('a click on the empty map closes the drawer', async ({ page }) => {
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await rested(page)
      const at = await page.evaluate(() => {
        const map = document.querySelector('.react-flow')!.getBoundingClientRect()
        const side = document.querySelector('aside[data-drawer]')!.getBoundingClientRect()
        for (let y = map.top + 60; y < map.bottom - 120; y += 20) {
          for (let x = map.left + 20; x < side.left - 20; x += 20) {
            if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
          }
        }
        return undefined
      })
      if (!at) throw new Error('no empty point on the map')
      await page.mouse.click(at.x, at.y)
      await expect(drawer(page)).toBeHidden()
    })

    for (const [name, file] of [['harness', HARNESS], ['sixty parts', SIXTY]] as const) {
      test(`with the drawer open, no control sits under it (${name})`, async ({ page }) => {
        await open(page, file)
        await toggle(page).click()
        await rested(page)
        const clashes = await page.evaluate(() => {
          const rect = (el: Element) => el.getBoundingClientRect()
          const hit = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
          const side = rect(document.querySelector('aside[data-drawer]')!)
          const shown = (el: Element) => !el.closest('.react-flow__viewport') && rect(el).width > 0 && getComputedStyle(el).visibility !== 'hidden'
          const floating = [...document.querySelectorAll('[role="toolbar"], [data-testid="hidden-detail"], [role="note"], [data-notices] > *')].filter(shown)
          const out: string[] = []
          floating.forEach((el, i) => {
            const name = el.getAttribute('data-testid') ?? el.getAttribute('aria-label') ?? el.getAttribute('role') ?? el.tagName
            if (hit(rect(el), side)) out.push(`${name} is under the drawer`)
            floating.slice(i + 1).forEach((other) => {
              if (!el.contains(other) && !other.contains(el) && hit(rect(el), rect(other))) out.push(`${name} overlaps ${other.getAttribute('data-testid') ?? other.getAttribute('role')}`)
            })
          })
          return out
        })
        expect(clashes).toEqual([])
      })
    }

    test('] opens and closes without motion, and a click on the toggle moves it', async ({ page }) => {
      await open(page, HARNESS)
      await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } })
      await page.keyboard.press(']')
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page)).toHaveAttribute('data-instant', '')
      await expect(drawer(page)).toHaveCSS('transition-duration', '0s')
      await page.keyboard.press(']')
      await expect(drawer(page)).toBeHidden()
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page)).not.toHaveAttribute('data-instant')
    })

    test('with reduced motion the open drawer does not move into place', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await open(page, HARNESS)
      await toggle(page).click()
      await expect(drawer(page)).toBeVisible()
      await expect(drawer(page)).toHaveCSS('transform', 'none')
      await expect(drawer(page)).toHaveCSS('opacity', '1')
    })
  })
}

test('crossing a breakpoint: the docked sidebar comes back as it was, and a narrow window starts with the drawer closed', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await open(page, HARNESS)
  await toggle(page).click()
  await expect(drawer(page)).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.locator('aside[data-testid="inspector"]')).toBeVisible()
  await expect(page.locator('aside[data-testid="inspector"]')).not.toHaveAttribute('data-drawer')
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect(drawer(page)).toBeHidden()
  await expect.poll(async () => (await mapBox(page)).width).toBe(1006)
})
