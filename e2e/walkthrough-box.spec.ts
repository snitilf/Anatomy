/// <reference lib="dom" />
import { writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { DESKTOP_SIZES, MAP_BOARDS, open, play, raw, settleMap } from './helpers.ts'
import { expect, test } from './test.ts'

/* The walkthrough box stays put, so Next is under the pointer from the first step to the last, and when it moves, it goes with the map. */

const WALKED = MAP_BOARDS.filter((file) => raw(file).scenarios.length > 0)
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const HUB = 'e2e/fixtures/agent-loop-hub.board.json'

/** The main button: Next, and Done on the last step. */
const main = (bar: Locator) => bar.getByRole('button', { name: /^(Next|Done)$/ })
const place = (bar: Locator) => bar.getAttribute('data-place')
const at = async (button: Locator) => {
  const { x, y, width, height } = (await button.boundingBox())!
  return [x, y, width, height].map((n) => Math.round(n)).join()
}

for (const size of DESKTOP_SIZES)
  test.describe(`at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, reducedMotion: 'reduce' })

    for (const file of WALKED)
      test(`a pointer that rests on Next walks to Done without a move: ${file}`, async ({ page }) => {
        await open(page, file)
        for (const { title, steps } of raw(file).scenarios) {
          const bar = await play(page, title)
          await settleMap(page)
          const first = await at(main(bar))
          await main(bar).hover()
          for (let step = 2; step <= steps.length; step++) {
            await page.mouse.down()
            await page.mouse.up()
            await expect(bar.getByText(`Step ${step} of ${steps.length}`)).toBeAttached()
            expect(await at(main(bar)), `${title}, step ${step}`).toBe(first)
          }
          await page.mouse.down()
          await page.mouse.up()
          await expect(bar).toBeHidden()
        }
      })
  })

test.describe('in a small window', () => {
  test.use({ viewport: { width: 720, height: 450 } })

  test('along the top, Next stays while the words change their length, with no empty line in the box', async ({ page }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const board = raw(SHORTENER)
    const words = [
      'A long sentence that takes more than one line of the box. '.repeat(3).trim(),
      'Short.',
      'Two lines of words, or a little more than that. '.repeat(2).trim(),
    ]
    const walk = { ...board.scenarios[0]!, steps: words.map((caption) => ({ ...board.scenarios[0]!.steps[0]!, caption })) }
    const file = info.outputPath('lengths.board.json')
    writeFileSync(file, JSON.stringify({ ...board, scenarios: [walk] }))
    await open(page, file)
    const bar = await play(page, walk.title)
    await settleMap(page)
    const top = (await main(bar).boundingBox())!.y
    const heights = new Set<number>()
    for (const step of words.keys()) {
      if (step > 0) await page.keyboard.press('ArrowRight')
      await expect(bar.getByText(words[step]!)).toBeVisible()
      expect(await place(bar), 'the box is along the top').toMatch(/^top/)
      expect((await main(bar).boundingBox())!.y, `step ${step + 1}`).toBeCloseTo(top, 0)
      const box = await bar.evaluate((el) => [el, el.querySelector('p')!].map((box) => box.getBoundingClientRect().height) as [number, number])
      // The words, one row of buttons, and one inset around them.
      heights.add(box[0] - box[1])
    }
    expect(heights.size, 'the box is as tall as its words ask').toBe(1)
  })

  /** At the step before the box leaves the bottom of the map. */
  async function beforeMove(page: Page) {
    await open(page, HUB)
    const { title, steps } = raw(HUB).scenarios[3]!
    const bar = await play(page, title)
    for (let step = 2; step <= 3; step++) {
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText(`Step ${step} of ${steps.length}`)).toBeAttached()
    }
    await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
    await settleMap(page, 300)
    expect(await place(bar)).toBe('bottom')
    return bar
  }

  for (const [how, press] of [
    ['the pointer', (bar: Locator) => main(bar).click()],
    ['a key', (bar: Locator) => bar.page().keyboard.press('ArrowRight')],
  ] as const)
    test(`a box that moves goes with the map, frame by frame, after ${how}`, async ({ page }) => {
      const bar = await beforeMove(page)
      await page.evaluate(() => {
        const film: number[][] = []
        ;(window as unknown as { film: number[][] }).film = film
        const read = () => {
          // Its bottom edge: the top one also follows the length of the words.
          const { x, bottom } = document.querySelector('[data-covers-map]')!.getBoundingClientRect()
          const view = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform)
          film.push([x, bottom, view.e, view.f, view.a])
          requestAnimationFrame(later)
        }
        // Read once the frame's own callbacks have run, so what is read is what is painted.
        const later = () => setTimeout(read, 0)
        requestAnimationFrame(later)
      })
      await press(bar)
      await expect(bar).toHaveAttribute('data-place', /^top/)
      await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
      await settleMap(page, 300)
      const film = await page.evaluate(() => (window as unknown as { film: number[][] }).film)
      const [first, last] = [film[0]!, film.at(-1)!]
      const done = (frame: number[], i: number) => (frame[i]! - first[i]!) / (last[i]! - first[i]!)
      // What moves far enough to tell how far on its way it is: the box down the map, and the map itself.
      const moved = [0, 2, 3].filter((i) => Math.abs(last[i]! - first[i]!) > 40)
      expect(Math.abs(last[1]! - first[1]!)).toBeGreaterThan(40)
      expect(moved).toContain(3)
      for (const [n, frame] of film.entries())
        for (const i of moved) expect(Math.abs(done(frame, i) - done(frame, 1)), `frame ${n}: the box and the map are as far on their way`).toBeLessThan(0.02)
      expect(film.filter((frame) => done(frame, 1) > 0.02 && done(frame, 1) < 0.98).length, 'it glides').toBeGreaterThan(1)
    })

  test('a box that is sent back on its way turns round where it is', async ({ page }) => {
    const bar = await beforeMove(page)
    const seen = await page.evaluate(
      () =>
        new Promise<{ start: number; before: number; after: number }>((resolve) => {
          const box = document.querySelector<HTMLElement>('[data-covers-map]')!
          const next = [...box.querySelectorAll('button')].find((b) => b.textContent.startsWith('Next'))!
          const y = () => next.getBoundingClientRect().y
          const start = y()
          next.click()
          const wait = () => {
            const before = y()
            if (Math.abs(before - start) < 40) return void requestAnimationFrame(wait)
            // Told as soon as the box has its new place, before a frame can move it.
            new MutationObserver(() => resolve({ start, before, after: y() })).observe(box, { attributeFilter: ['data-place'] })
            next.click()
          }
          requestAnimationFrame(wait)
        }),
    )
    expect(Math.abs(seen.after - seen.before), `it left ${seen.start}, was at ${seen.before}, and went on from ${seen.after}`).toBeLessThan(2)
    await expect(bar).toHaveAttribute('data-place', 'bottom')
    await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
    // Every glide is over, the one that was cut short too.
    await expect.poll(() => bar.evaluate((el) => el.getAnimations().length)).toBe(0)
    expect((await main(bar).boundingBox())!.y).toBeCloseTo(seen.start, 0)
  })
})
