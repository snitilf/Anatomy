/// <reference lib="dom" />
/**
 * Map quick wins (18.6a): where a message sits, and what a card with a note keeps.
 */
import { readFile, writeFile } from 'node:fs/promises'
import type { Page, TestInfo } from '@playwright/test'
import { expect, test } from './test.ts'
import { grabbable, open, openStandInFolder, pickPart, settleMap, viewport, writeStandInFile } from './helpers.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const SIXTEEN = 'e2e/fixtures/sixteen-parts.board.json'

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

const WIDE = { width: 1440, height: 900 }
const MIDDLE = { width: 1024, height: 768 }
const SMALL = { width: 640, height: 480 }

/** The window, whether a walkthrough plays, and whether the first-run hint shows. The hint steps aside only in a wide window. */
const CASES = [
  { size: WIDE, bar: false, hint: true },
  { size: MIDDLE, bar: true, hint: false },
  { size: SMALL, bar: true, hint: true },
  { size: SMALL, bar: false, hint: false },
]

/** Moves one card, so that Tidy layout has something to put back. */
async function moveACard(page: Page) {
  const spot = await grabbable(page, { dx: 90, dy: 0 })
  await page.mouse.move(spot.x, spot.y)
  await page.mouse.down()
  await page.mouse.move(spot.x + 90, spot.y, { steps: 10 })
  await page.mouse.up()
}

/**
 * Loads a second revision of the open board with one more part and connection, which keeps the map still, so that Tidy layout has
 * something to do. A board that the agent writes is no touch of the map, so the first-run hint stays.
 */
async function revise(page: Page, testInfo: TestInfo, file: string) {
  const board = JSON.parse(await readFile(file, 'utf8')) as {
    revision: number
    components: { id: string; label: string; summary: string; position?: unknown }[]
    relationships: { id: string }[]
  }
  board.revision += 1
  const { position: _p, ...base } = board.components[0]!
  board.components.push({ ...base, id: 'added-in-revision', label: 'Added in revision', summary: 'A part the next revision adds.' })
  board.relationships.push({
    ...structuredClone(board.relationships[0]!),
    id: 'added-line',
    from: base.id,
    to: 'added-in-revision',
    label: 'hands over to',
  } as (typeof board.relationships)[number])
  const path = testInfo.outputPath(`revision-${board.revision}.board.json`)
  await writeFile(path, JSON.stringify(board))
  await writeStandInFile(page, 'board.json', await readFile(path, 'utf8'))
  await expect(page.locator('.react-flow__node-card[data-id="added-in-revision"]')).toBeAttached()
}

/** Makes a toast with a button, the widest the app shows on a board with nothing new in it: Tidy layout, with Undo. */
async function tidyLayout(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Tidy layout')
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
}

/** How far the message stands from the bottom right: from the open panel, or else from the edge of the window, and from the bottom. */
const fromCorner = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector('[data-sonner-toast]')?.getBoundingClientRect()
    if (!t) return []
    // A closed drawer is not seen, though it may stand where the open one does.
    const panel = [...document.querySelectorAll('aside#sidebar')].find((el) => getComputedStyle(el).visibility === 'visible')
    const edge = panel ? panel.getBoundingClientRect().left : window.innerWidth
    return [Math.round(edge - t.right), Math.round(window.innerHeight - t.bottom)]
  })

for (const { size, bar, hint } of CASES) {
  const name = `${size.width}x${size.height}, ${bar ? 'with' : 'without'} a walkthrough bar, ${hint ? 'with' : 'without'} the map hint`
  test.describe(`a toast sits clear of the map: ${name}`, () => {
    test.use({ viewport: size, reducedMotion: 'reduce' })

    test('under the cards, at the bottom right of the map, clear of its controls', async ({ page }, testInfo) => {
      if (!hint) await page.addInitScript(() => window.localStorage.setItem('anatomy:map-hint-seen', '1'))
      await openStandInFolder(page, REFUND)
      if (bar) {
        await page.keyboard.press('ControlOrMeta+k')
        const menu = page.getByRole('dialog', { name: 'Command menu' })
        await menu.getByRole('combobox').fill('Play Approve and pay')
        await page.keyboard.press('Enter')
        await expect(page.getByRole('region', { name: 'Walkthrough: Approve and pay' })).toBeVisible()
        // The camera has put the bar in one of its places.
        await expect(page.locator('[data-covers-map][data-place]')).toBeVisible()
      }
      await revise(page, testInfo, REFUND)
      await tidyLayout(page)
      const toast = page.locator('[data-sonner-toast]')
      await expect(toast).toBeVisible()
      await expect(toast).toContainText('Layout tidied')
      // With reduced motion the toast is at rest once it is mounted.
      await expect(toast).toHaveAttribute('data-mounted', 'true')
      // The message shows a moment before the map frames the tidied board, so the places are read once the map rests.
      await settleMap(page)

      const read = await page.evaluate(() => {
        const box = (r: DOMRect): Box => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
        const map = box(document.querySelector('.react-flow')!.getBoundingClientRect())
        const t = box(document.querySelector('[data-sonner-toast]')!.getBoundingClientRect())
        const shown = (el: Element) => {
          const r = el.getBoundingClientRect()
          return r.width > 0 && r.height > 0
        }
        const cards = [...document.querySelectorAll('.react-flow__node-card')]
          .filter(shown)
          .map((el) => ({ id: (el as HTMLElement).dataset.id ?? '', ...box(el.getBoundingClientRect()) }))
        const controls = [...document.querySelectorAll('.react-flow [role="toolbar"]')].filter(shown).map((el) => box(el.getBoundingClientRect()))
        const walkthrough = document.querySelector('section[aria-label^="Walkthrough:"]')
        const bar = walkthrough ? box(walkthrough.getBoundingClientRect()) : undefined
        // The lowest edge of the board: of its cards and group areas.
        const edge = Math.max(...[...document.querySelectorAll('.react-flow__node')].filter(shown).map((el) => el.getBoundingClientRect().bottom))
        return { map, toast: t, cards, controls, bar, edge }
      })
      const overlap = (a: Box, b: Box) =>
        Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5
      const t = read.toast

      // On the map, whole.
      expect(t.left, 'inside the map on the left').toBeGreaterThanOrEqual(read.map.left)
      expect(t.right, 'inside the map on the right').toBeLessThanOrEqual(read.map.right)
      expect(t.top, 'inside the map at the top').toBeGreaterThanOrEqual(read.map.top)
      expect(t.bottom, 'inside the map at the bottom').toBeLessThanOrEqual(read.map.bottom)
      // At the right of the map, not of the window: the sidebar takes one side of it.
      expect(Math.abs(read.map.right - t.right - 12), 'at the right of the map').toBeLessThanOrEqual(0.5)
      // At the bottom of the map too, unless a bar reaches into the corner.
      if (!bar && size.width > 760) expect(Math.abs(read.map.bottom - t.bottom - 12), 'at the bottom of the map').toBeLessThanOrEqual(0.5)
      // Above every control at the bottom of the map, and never on one or on the bar.
      for (const control of read.controls) expect(overlap(t, control), 'not over a toolbar').toBe(false)
      if (read.bar) expect(overlap(t, read.bar), 'not over the walkthrough bar').toBe(false)
      // The toast may cover the lowest edge of the board for the seconds it shows, but no card. A walkthrough bar takes the bottom of the map
      // over the cards, and walkthrough-framing.spec.ts checks the bar against the lit parts, so the cards are checked without it.
      if (!bar) for (const card of read.cards) expect(overlap(t, card), `not over the card ${card.id}`).toBe(false)
      if (!bar) {
        const lowest = Math.max(...read.cards.map((c) => c.bottom))
        expect(t.top, 'below the last row of cards').toBeGreaterThanOrEqual(lowest)
        expect(read.edge - t.top, 'on no more than the lowest 20px of the board').toBeLessThanOrEqual(20.5)
      }
      // The first-run hint steps aside while the message shows and comes back after.
      if (hint && size.width > 760) {
        const note = page.getByRole('note')
        await expect(note).toBeHidden()
        await expect(toast).toBeHidden({ timeout: 8000 })
        await expect(note).toBeVisible()
      }
    })
  })
}

test.describe('a toast away from the map', () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

  test('on the Overview tab it is left of the panel, not placed by the map under it', async ({ page }) => {
    await open(page, SHORTENER)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await expect(page.getByTestId('overview')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    await menu.getByRole('combobox').fill('Download')
    const download = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    await download
    const toast = page.locator('[data-sonner-toast]')
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    await expect.poll(() => fromCorner(page)).toEqual([12, 12])
    // The map keeps its own place for its messages after the tab changes back.
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
    await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--toast-bottom'))).not.toBe('')
  })

  test('in the how-to dialog it is centered on the window', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    // In a folder the dialog still has a message to show: the agent files were written.
    await openStandInFolder(page, SHORTENER)
    await page.getByRole('button', { name: 'Help' }).click()
    await page.getByRole('menuitem', { name: 'How to make a board' }).click()
    const dialog = page.getByRole('dialog', { name: 'How to make a board' })
    await dialog.getByRole('button', { name: 'Copy prompt' }).click()
    const toast = page.locator('[data-sonner-toast]', { hasText: 'Prompt copied' })
    await expect(toast).toBeVisible()
    await expect(toast).toHaveAttribute('data-mounted', 'true')
    const box = await toast.boundingBox()
    expect(box!.x + box!.width / 2, 'centered on the window').toBeCloseTo(720, 0)
  })
})

for (const width of [1024, 1440]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 }, reducedMotion: 'reduce' })

    test('a message takes the bottom right, left of the panel, on the map and the Overview', async ({ page }) => {
      await open(page, SHORTENER)
      await moveACard(page)
      await tidyLayout(page)
      await expect.poll(() => fromCorner(page)).toEqual([12, 12])
      // The panel opens or closes, and the message moves with it. Beside the open drawer of a 1024px window, the tool bar
      // reaches into the corner, so the message is 8px above it.
      await page.keyboard.press(']')
      await expect.poll(() => fromCorner(page)).toEqual([12, width === 1024 ? 102 : 12])
      await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
      await expect.poll(() => fromCorner(page)).toEqual([12, 12])
      await page.keyboard.press(']')
      await expect.poll(() => fromCorner(page)).toEqual([12, 12])
    })

    // The start page has no panel, so one width is enough for it.
    if (width === 1024)
      test('an error takes the bottom right of the start page', async ({ page }) => {
        await page.route('**/how-claude-code-works.board-*.js', (route) => route.abort())
        await page.goto('/')
        await page.getByRole('button', { name: 'How Claude Code works', exact: true }).click()
        await expect.poll(() => fromCorner(page)).toEqual([12, 12])
      })
  })
}

test('the time of a message stands still under the pointer and under the focus of Tab', async ({ page }) => {
  await page.clock.install()
  // At this size the map leaves a label out, and says so in the corner where the message goes.
  await page.setViewportSize({ width: 1211, height: 800 })
  await open(page, SHORTENER)
  await moveACard(page)
  await tidyLayout(page)
  const message = page.locator('[data-sonner-toast]')
  const hidden = page.getByTestId('hidden-detail')
  await expect(hidden).toHaveCSS('opacity', '0')
  await message.hover()
  await page.clock.runFor(8000)
  await expect(message).toBeVisible()
  await page.mouse.move(2, 200)
  // The messages come after the panel, so Tab goes on from its note field into them.
  await page.getByRole('textbox', { name: 'Add a note' }).focus()
  for (let i = 0; i < 8 && !(await message.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
  await expect(message).toBeFocused()
  await page.clock.runFor(8000)
  await expect(message).toBeVisible()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.clock.runFor(8000)
  await expect(message).toHaveCount(0)
  await expect(hidden).toHaveCSS('opacity', '1')
})

test.describe('the room the fit keeps', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('gives the same zoom with the first-run hint and without it, and the board stands clear of the hint', async ({ browser }) => {
    const views: { x: number; y: number; zoom: number }[] = []
    for (const seen of [false, true]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const page = await context.newPage()
      if (seen) await page.addInitScript(() => window.localStorage.setItem('anatomy:map-hint-seen', '1'))
      // A board that fits by its height, so the room at the bottom decides its zoom.
      await open(page, SIXTEEN)
      await expect(page.getByRole('note')).toHaveCount(seen ? 0 : 1)
      const [, x, y, zoom] = /translate\(([^p]+)px, ([^p]+)px\) scale\(([^)]+)\)/.exec(await viewport(page))!.map(Number)
      views.push({ x: x!, y: y!, zoom: zoom! })
      await context.close()
    }
    const [hinted, plain] = [views[0]!, views[1]!]
    expect([plain.x, plain.zoom]).toEqual([hinted.x, hinted.zoom])
    // The hint is not under the board, so the board stands higher while it shows.
    expect(hinted.y).toBeLessThan(plain.y)
  })
})

test.describe('a message with a button', () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

  test('Alt+T moves to the toasts, Tab reaches Undo, and Enter undoes the tidy', async ({ page }) => {
    await open(page, SHORTENER)
    await moveACard(page)
    const moved = await page.evaluate(() =>
      Object.fromEntries([...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((n) => [n.dataset.id ?? '', n.style.transform])),
    )
    await tidyLayout(page)
    const toast = page.locator('[data-sonner-toast]')
    await expect(toast).toBeVisible()
    await page.keyboard.press('Alt+KeyT')
    // The toast takes a stop of its own, and its button is the next.
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    const undo = toast.getByRole('button', { name: 'Undo' })
    await expect(undo).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(toast).toBeHidden()
    await expect
      .poll(() =>
        page.evaluate(() =>
          Object.fromEntries([...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((n) => [n.dataset.id ?? '', n.style.transform])),
        ),
      )
      .toEqual(moved)
  })
})

test.describe('a card with a note', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  const WEB_FORM = '.react-flow__node-card[data-id="web-form"]'

  const read = (page: Page) =>
    page.evaluate((selector) => {
      const card = document.querySelector<HTMLElement>(selector)!
      const summary = card.querySelector<HTMLElement>('p')!
      const title = card.querySelector<HTMLElement>('[class*="label"]')!
      return {
        text: summary.textContent ?? '',
        height: card.querySelector<HTMLElement>('[data-card]')!.offsetHeight,
        clipped: summary.scrollHeight > summary.clientHeight + 1 || title.scrollHeight > title.clientHeight + 1,
        marks: card.querySelectorAll('[data-card] [role="img"], [data-card] svg').length,
      }
    }, WEB_FORM)

  test('keeps its card as it was, with no mark on it, and says the note in its description', async ({ page }) => {
    await open(page, SHORTENER)
    const before = await read(page)
    expect(before.clipped).toBe(false)

    await pickPart(page, 'web-form')
    const inspector = page.getByRole('complementary', { name: 'Sidebar' })
    await inspector.getByRole('textbox', { name: 'Add a note' }).fill('Where are the short codes kept?')
    await inspector.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(inspector.getByRole('region', { name: 'Notes' }).getByText('Where are the short codes kept?')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator(`${WEB_FORM} [data-selected]`)).toHaveCount(0)
    await expect(page.locator(WEB_FORM)).toHaveAttribute('aria-description', /1 note or question from you, not sent/)

    const after = await read(page)
    expect(after.marks, 'no mark on the card').toBe(0)
    expect(after.text).toBe(before.text)
    expect(after.height, 'the card is as tall as without the note').toBe(before.height)
    expect(after.clipped, 'no line is cut off').toBe(false)
  })
})
