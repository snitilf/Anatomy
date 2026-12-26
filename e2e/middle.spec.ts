/// <reference lib="dom" />
/**
 * The whole board stands in the middle of the map: as much room above it as below it, and as much left as right. A tool
 * bar that is lifted pushes it up, and a notice or the first-run hint takes its room.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { MAP_BOARDS, open, openStandInFolder, settleMap, storedLayer, viewport, writeStandInFile } from './helpers.ts'

// The last is narrow enough that the sidebar is a drawer over the map, and the tool bar is lifted.
const SIZES = [
  { width: 1907, height: 877 },
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]

/** The room around the board on each side of the free part of the map, and how far the highest tool bar reaches up. */
const gaps = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const drawer = document.querySelector('aside[data-drawer][data-open]')?.getBoundingClientRect()
    const notice = document.querySelector('[data-notices] > *')?.getBoundingClientRect()
    const far = document.querySelector('[data-hover-scope][data-far]') !== null
    // In the far view the lines run around the outside of the blocks, and are part of the board.
    const boxes = [...document.querySelectorAll(far ? '.react-flow__node, [data-unit] path[data-hit]' : '.react-flow__node')].map((el) =>
      el.getBoundingClientRect(),
    )
    const bars = [...document.querySelectorAll('.react-flow [role="toolbar"]')].filter((b) => !b.closest('.react-flow__viewport'))
    const top = notice && notice.height > 0 && notice.bottom > map.top ? notice.bottom + 8 : map.top
    return {
      left: Math.min(...boxes.map((b) => b.left)) - map.left,
      right: (drawer?.left ?? map.right) - Math.max(...boxes.map((b) => b.right)),
      top: Math.min(...boxes.map((b) => b.top)) - top,
      bottom: map.bottom - Math.max(...boxes.map((b) => b.bottom)),
      tools: map.bottom - Math.min(...bars.map((b) => b.getBoundingClientRect().top)),
    }
  })

/** A tool bar keeps 8px, and 18px more so that a toast covers 20px of the board at most. */
const TOOLS_CLEAR = 8 + 18

async function expectMiddle(page: Page, when: string) {
  await settleMap(page)
  await expect
    .poll(
      async () => {
        const g = await gaps(page)
        const sides = Math.abs(g.left - g.right) <= 2
        // Equal above and below, or as low as the lifted tool bar lets it come.
        const ends = Math.abs(g.top - g.bottom) <= 2 || (g.top < g.bottom && Math.abs(g.bottom - g.tools - TOOLS_CLEAR) <= 2)
        return sides && ends && g.bottom >= g.tools + 8 ? 'in the middle' : JSON.stringify(g)
      },
      { message: when },
    )
    .toBe('in the middle')
}

/**
 * Fit board, by the key that does what a short press of Space does. A Space counts as short only when it is let go in time,
 * and on a loaded runner the release can reach the page so late that the app takes the press as the hand.
 */
const FIT = 'Shift+Digit1'

const hintSeen = (page: Page) => page.addInitScript(() => window.localStorage.setItem('anatomy:map-hint-seen', '1'))

test.use({ reducedMotion: 'reduce', viewport: SIZES[0]! })

for (const file of MAP_BOARDS) {
  test(`${file.split('/').pop()} stands in the middle`, async ({ page }) => {
    // The far view's lines can lie unevenly around the blocks, so the sides of a board in it are not the same.
    const uneven = /sixty|forty/.test(file)
    await hintSeen(page)
    await open(page, file)
    const toggle = page.getByRole('button', { name: /^(Show|Hide) sidebar$/ })
    for (const size of SIZES) {
      await page.setViewportSize(size)
      for (const panel of ['as it was', 'toggled']) {
        if (panel === 'toggled') await toggle.click()
        const when = `${size.width}x${size.height}, panel ${panel}`
        // From a view that is not the fitted one, so the key has to bring the board there.
        await page.keyboard.press('+')
        await page.keyboard.press(FIT)
        if (!uneven) await expectMiddle(page, `${when}, after plus and fit`)
        else {
          await settleMap(page)
          const g = await gaps(page)
          expect(Math.abs(g.top - g.bottom) <= 2 || g.top < g.bottom, `${when}: ${JSON.stringify(g)}`).toBe(true)
          expect(g.bottom, when).toBeGreaterThanOrEqual(g.tools + 8)
        }
      }
      await toggle.click()
    }
  })
}

for (const file of ['e2e/fixtures/sixteen-parts.board.json', 'e2e/fixtures/six-parts.board.json']) {
  test(`${file.split('/').pop()} stands in the middle of the room below a notice`, async ({ page }) => {
    await hintSeen(page)
    await openStandInFolder(page, file)
    const board = JSON.parse(await readFile(file, 'utf8')) as { revision: number; components: { summary: string }[] }
    board.revision += 1
    board.components[0]!.summary = 'Changed in the next revision.'
    await writeStandInFile(page, 'board.json', JSON.stringify(board))
    await expect(page.locator('[data-notice="revision"]')).toBeVisible()
    await page.keyboard.press(FIT)
    await expectMiddle(page, 'below the revision banner')
  })
}

for (const file of ['e2e/fixtures/six-parts.board.json', 'e2e/fixtures/worst-text.board.json']) {
  test(`the first-run hint covers no box of ${file.split('/').pop()}`, async ({ page }) => {
    await open(page, file)
    const note = page.getByRole('note')
    await expect(note).toBeVisible()
    const covered = () =>
      page.evaluate(() => {
        const hint = document.querySelector('.react-flow [role="note"]')!.getBoundingClientRect()
        return [...document.querySelectorAll<HTMLElement>('.react-flow__node')]
          .filter((el) => {
            const r = el.getBoundingClientRect()
            return r.left < hint.right - 0.5 && r.right > hint.left + 0.5 && r.top < hint.bottom - 0.5 && r.bottom > hint.top + 0.5
          })
          .map((el) => el.dataset.id)
      })
    await expect.poll(covered).toEqual([])
    // Space does not put the hint away, and gives the view the board opened on.
    const opened = await viewport(page)
    await page.keyboard.press('Space')
    await settleMap(page)
    expect(await viewport(page)).toBe(opened)
    // Putting it away moves nothing.
    await page.getByRole('button', { name: 'Dismiss hint' }).click()
    await expect(note).toHaveCount(0)
    await settleMap(page)
    expect(await viewport(page)).toBe(opened)
  })
}

test('opening a board and pressing Space give the same view, with the drawings in its middle', async ({ page }) => {
  await hintSeen(page)
  await openStandInFolder(page, 'e2e/fixtures/six-parts.board.json')
  const before = await viewport(page)
  // A line drawn in the free room at the left of the board.
  const map = (await page.locator('.react-flow').boundingBox())!
  await page.getByRole('toolbar', { name: 'Whiteboard tools' }).getByRole('button', { name: 'Pen' }).click()
  await page.mouse.move(map.x + 40, map.y + 200)
  await page.mouse.down()
  await page.mouse.move(map.x + 120, map.y + 320, { steps: 8 })
  await page.mouse.up()
  await expect.poll(async () => (await storedLayer(page)) && 'saved').toBe('saved')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Fit board' }).click()
  await settleMap(page)
  const fitted = await viewport(page)
  expect(fitted, 'the drawing is part of what is fitted').not.toBe(before)
  await page.reload()
  await expect(page.locator('.react-flow')).toHaveAttribute('data-opened', 'map', { timeout: 30_000 })
  await expect.poll(async () => (await settleMap(page), viewport(page))).toBe(fitted)
})
