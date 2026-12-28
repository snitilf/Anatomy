/// <reference lib="dom" />
/**
 * The whole board stands in the middle of the map: as much room above it as below it, and as much left as right. A tool
 * bar that is lifted pushes it up, and a notice or the first-run hint takes its room.
 */
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { expectMiddle, open, openStandInFolder, settleMap, storedLayer, viewport, writeStandInFile } from './helpers.ts'

// The last is narrow enough that the sidebar is a drawer over the map, and the tool bar is lifted.
const SIZES = [
  { width: 1907, height: 877 },
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]

/**
 * Fit board, by the key that does what a short press of Space does. A Space counts as short only when it is let go in time,
 * and on a loaded runner the release can reach the page so late that the app takes the press as the hand.
 */
const FIT = 'Shift+Digit1'

const hintSeen = (page: Page) => page.addInitScript(() => window.localStorage.setItem('anatomy:map-hint-seen', '1'))

test.use({ reducedMotion: 'reduce', viewport: SIZES[0]! })

/** The boards that differ in shape: one part, a few, two far views, long words, a hub, and an example. */
const BOARDS = [
  'e2e/fixtures/one-part.board.json',
  'e2e/fixtures/six-parts.board.json',
  'e2e/fixtures/sixty-parts.board.json',
  'e2e/fixtures/forty-parts.board.json',
  'e2e/fixtures/worst-text.board.json',
  'e2e/fixtures/agent-loop-hub.board.json',
  'src/examples/how-claude-code-works.board.json',
]

for (const file of BOARDS) {
  test(`${file.split('/').pop()} stands in the middle`, async ({ page }) => {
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
        await expectMiddle(page, `${when}, after plus and fit`, uneven)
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
