/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { drawerRested, open, openedView, openKept, settleMap } from './helpers.ts'
import { readFile } from 'node:fs/promises'

/*
 * A small desktop window, and a window at 200% browser zoom, which is 720 px wide on a 1440 px screen.
 * Below 1100 px the sidebar is a drawer over the map at every width, with the same tools and shortcuts as the wide layout.
 */

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SMALL = [
  { width: 720, height: 450 },
  { width: 640, height: 480 },
] as const

/** The page never scrolls sideways: nothing sticks out of the window. */
async function expectNoSideScroll(page: Page, what: string) {
  const over = await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth)
  expect(over, `${what}: the page is no wider than the window`).toBeLessThanOrEqual(0)
}

test('at 720x450 the sidebar is a drawer over the map, and the toolbar draws', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 })
  await open(page, REFUND)
  await settleMap(page)
  const toolbar = page.getByRole('toolbar', { name: 'Whiteboard tools' })
  await expect(toolbar).toBeVisible()

  // The drawer is shut at first and opens on a selected part.
  const sidebar = page.getByTestId('inspector')
  await expect(sidebar).toHaveAttribute('data-drawer', '')
  await expect(sidebar).not.toHaveAttribute('data-open', 'true')
  await page.locator('.react-flow__node-card').first().click()
  await expect(sidebar).toHaveAttribute('data-open', 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(sidebar).not.toHaveAttribute('data-open', 'true')

  // A pen stroke from the toolbar.
  await toolbar.getByRole('button', { name: 'Pen' }).click()
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  const map = (await page.locator('.react-flow').boundingBox())!
  const start = { x: map.x + 60, y: map.y + map.height - 120 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let i = 1; i <= 20; i++) await page.mouse.move(start.x + i * 5, start.y + Math.sin(i / 4) * 20)
  await page.mouse.up()
  await expect(page.locator('[data-mark]')).toHaveCount(1)
})

test('at 720x450 a sidebar opened before the map has loaded stays open when the Overview takes over', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 })
  // The script of the map is held back, so the drawer opens before the map has made its first fit.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route(/\/assets\/Canvas-[^/]*\.js$/, async (route) => {
    await held
    await route.continue()
  })
  await openKept(page, await readFile('e2e/fixtures/sixty-parts.board.json', 'utf8'))
  await page.getByRole('button', { name: 'Show sidebar' }).click()
  const sidebar = page.getByTestId('inspector')
  await expect(sidebar).toHaveAttribute('data-open', 'true')
  release()
  // Sixty parts fit only in the far view, so a board that opens for the first time goes to the Overview.
  expect(await openedView(page)).toBe('overview')
  await expect(page.getByTestId('overview')).toBeVisible()
  await expect(sidebar).toHaveAttribute('data-open', 'true')
})

for (const size of SMALL) {
  test(`at ${size.width}x${size.height} no screen scrolls sideways`, async ({ page }) => {
    await page.setViewportSize(size)
    await page.goto('/')
    await expect(page.getByRole('button', { name: /^How Claude Code works/ })).toBeVisible()
    await expectNoSideScroll(page, 'the start screen')

    await open(page, REFUND)
    await settleMap(page)
    await expectNoSideScroll(page, 'the map')
    await page.locator('.react-flow__node-card').first().click()
    await expect(page.getByTestId('inspector')).toHaveAttribute('data-open', 'true')
    await expectNoSideScroll(page, 'the map with the drawer')

    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await expect(page.getByTestId('overview')).toBeVisible()
    await expectNoSideScroll(page, 'the Overview')

    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible()
    await expectNoSideScroll(page, 'the command menu')
  })
}

for (const touch of [false, true]) {
  test.describe(touch ? 'with a touch screen' : 'with a mouse', () => {
    test.use({ hasTouch: touch })

    for (const size of SMALL) {
      test(`at ${size.width}x${size.height} with the drawer open, the controls of the map cover each other nowhere and stay left of the drawer`, async ({
        page,
      }) => {
        await page.setViewportSize(size)
        // Sixty parts open in the far view, which adds the notice of what the zoom hides.
        await open(page, 'e2e/fixtures/sixty-parts.board.json')
        await settleMap(page)
        await page.getByRole('button', { name: 'Show sidebar' }).click()
        await drawerRested(page)
        const clashes = await page.evaluate(() => {
          const map = document.querySelector('.react-flow')!.getBoundingClientRect()
          const side = document.querySelector('aside[data-drawer]')!.getBoundingClientRect()
          const floating = [...document.querySelectorAll('[role="toolbar"], [data-testid="hidden-detail"], [role="note"]')]
            .filter((el) => !el.closest('.react-flow__viewport'))
            .map((el) => ({ name: el.getAttribute('aria-label') ?? el.getAttribute('data-testid') ?? el.tagName, box: el.getBoundingClientRect() }))
            .filter(({ box }) => box.width > 0)
          const out = floating.filter(({ box }) => box.left < map.left || box.right > side.left).map(({ name }) => `${name} is cut`)
          floating.forEach((a, i) => {
            for (const b of floating.slice(i + 1))
              if (a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom)
                out.push(`${a.name} on ${b.name}`)
          })
          return { out, count: floating.length }
        })
        expect(clashes.out).toEqual([])
        expect(clashes.count).toBeGreaterThanOrEqual(2)
      })
    }
  })
}

/**
 * What the view hides stays on the map, left of an open drawer, and off the tool bar, the zoom bar, and the hint. The far
 * view has the longest words and the map opens in it; one step short of full size the labels are held back.
 */
for (const size of [
  { width: 1440, height: 900 },
  { width: 1211, height: 800 },
  { width: 1024, height: 768 },
  { width: 900, height: 700 },
]) {
  test(`at ${size.width}x${size.height} the line about what is hidden overlaps no floating control, with the sidebar shown and hidden`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, 'e2e/fixtures/forty-parts.board.json')
    await settleMap(page)
    const line = page.getByTestId('hidden-detail')
    const faults = () =>
      page.evaluate(() => {
        const map = document.querySelector('.react-flow')!.getBoundingClientRect()
        const side = document.querySelector('aside[data-drawer][data-open="true"]')?.getBoundingClientRect()
        const own = document.querySelector('[data-testid="hidden-detail"]')!.getBoundingClientRect()
        const out = own.left < map.left || own.right > (side?.left ?? map.right) ? ['cut'] : []
        for (const el of document.querySelectorAll('[role="toolbar"], [role="note"]')) {
          const box = el.getBoundingClientRect()
          if (box.width === 0 || el.closest('.react-flow__viewport')) continue
          if (own.left < box.right && box.left < own.right && own.top < box.bottom && box.top < own.bottom)
            out.push(el.getAttribute('aria-label') ?? el.textContent)
        }
        return out
      })
    const check = async (what: string) => {
      await expect(line, what).toBeVisible()
      await expect.poll(faults, { message: what }).toEqual([])
    }

    for (const state of ['far', 'near']) {
      if (state === 'near') {
        await page.keyboard.press('Shift+Digit0')
        await settleMap(page)
        await page.keyboard.press('ControlOrMeta+Minus')
        await settleMap(page)
        await expect(page.locator('[data-labels="quiet"]')).toBeAttached()
      }
      // The sidebar is docked and shown in a wide window, and a shut drawer in a narrower one.
      await check(`${state}, as it opens`)
      const wide = size.width >= 1100
      await page.getByRole('button', { name: wide ? 'Hide sidebar' : 'Show sidebar' }).click()
      if (!wide) await drawerRested(page)
      await settleMap(page)
      await check(`${state}, with the sidebar ${wide ? 'hidden' : 'open'}`)
      await page.getByRole('button', { name: wide ? 'Show sidebar' : 'Hide sidebar' }).click()
      await settleMap(page)
    }
  })
}

test('a saved sidebar state from before the phone layout went away still loads', async ({ page }) => {
  await page.addInitScript(() =>
    window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: false, width: 400, sheet: 2, groups: { notes: false } })),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await settleMap(page)
  // The docked sidebar was saved shut: it stays shut, and opens with its key.
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toBeVisible()
  await page.keyboard.press(']')
  await expect(page.getByTestId('inspector')).toBeVisible()
  await page.setViewportSize({ width: 720, height: 450 })
  await expect(page.getByTestId('inspector')).toHaveAttribute('data-drawer', '')
})
