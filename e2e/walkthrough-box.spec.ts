/// <reference lib="dom" />
import { writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { open, play, raw, settleMap } from './helpers.ts'
import { expect, test } from './test.ts'

/* The walkthrough box stays put, so Next is under the pointer from the first step to the last, and when it moves, it goes with the map. */

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const REFUND = 'e2e/fixtures/refund-approval.board.json'
const HUB = 'e2e/fixtures/agent-loop-hub.board.json'

/** The main button: Next, and Done on the last step. */
const main = (bar: Locator) => bar.getByRole('button', { name: /^(Next|Done)$/ })
const place = (bar: Locator) => bar.getAttribute('data-place')
const at = async (button: Locator) => {
  const { x, y, width, height } = (await button.boundingBox())!
  return [x, y, width, height].map((n) => Math.round(n)).join()
}

/**
 * Where the box is drawn, its left and bottom edge, and the point of the board at the corner of the map, as one painted
 * frame shows them. On a straight glide that point goes straight also when the zoom changes, and the board on the screen
 * does not.
 */
type Frame = readonly [boxX: number, boxBottom: number, x: number, y: number]

/** Every frame that is painted while `act` runs and until the map rests. */
async function film(page: Page, act: () => Promise<void>): Promise<Frame[]> {
  await page.evaluate(() => {
    const frames: Frame[] = []
    ;(window as unknown as { frames: Frame[] }).frames = frames
    let started: () => void
    const first = new Promise<void>((resolve) => (started = resolve))
    const read = () => {
      // Its bottom edge: the top one also follows the length of the words.
      const { x, bottom } = document.querySelector('[data-covers-map]')!.getBoundingClientRect()
      const view = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform)
      frames.push([x, bottom, -view.e / view.a, -view.f / view.a])
      started()
      requestAnimationFrame(later)
    }
    // Read once the frame's own callbacks have run, so what is read is what is painted.
    const later = () => setTimeout(read, 0)
    requestAnimationFrame(later)
    return first
  })
  await act()
  await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
  await settleMap(page, 400)
  return page.evaluate(() => (window as unknown as { frames: Frame[] }).frames)
}

/**
 * In every frame, all that moves far enough to tell is as far on its way: the box across and down, and the map across and
 * down. Returns how many frames show them on their way, which a jump has none of.
 */
function expectTogether(frames: readonly Frame[]): number {
  const [first, last] = [frames[0]!, frames.at(-1)!]
  const far = ([0, 1, 2, 3] as const).filter((i) => Math.abs(last[i] - first[i]) > 40)
  expect(
    far.some((i) => i < 2),
    'the box moves',
  ).toBe(true)
  expect(
    far.some((i) => i > 1),
    'the map moves',
  ).toBe(true)
  const ways = frames.map((frame) => far.map((i) => (frame[i] - first[i]) / (last[i] - first[i])))
  for (const [n, way] of ways.entries())
    expect(Math.max(...way) - Math.min(...way), `frame ${n}: ${way.map((w) => w.toFixed(2)).join(', ')}`).toBeLessThan(0.02)
  return ways.filter(([way]) => way! > 0.02 && way! < 0.98).length
}

/** Presses a button, and then keeps the page from drawing for longer than any glide takes. */
const busyClick = (button: Element) => {
  ;(button as HTMLElement).click()
  const from = performance.now()
  while (performance.now() - from < 450);
}

test('the box goes with the map and the side panel when the panel closes and opens', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await play(page, raw(REFUND).scenarios[0]!.title)
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
  await settleMap(page, 300)
  // The glide is short, and a busy machine may draw no frame of it. Every round must agree, and one must show it on its way.
  let between = 0
  for (let round = 0; round < 5 && between === 0; round++) {
    const [closing, opening] = [
      await film(page, () => page.getByRole('button', { name: 'Hide sidebar' }).click()),
      await film(page, () => page.getByRole('button', { name: 'Show sidebar' }).click()),
    ]
    between += expectTogether(closing) + expectTogether(opening)
    // The step has its own view for the room there is, so the same room shows the same view.
    for (const [i, value] of opening.at(-1)!.entries()) expect(value, `what ${i} of the frame says`).toBeCloseTo(closing[0]![i]!, 0)
  }
  expect(between, 'it glides').toBeGreaterThan(0)
})

/** A small board, a hub, sixty parts and long words in the narrower window, and an example in the wider one. */
const RESTS = [
  [{ width: 1211, height: 800 }, [SHORTENER, HUB, 'e2e/fixtures/sixty-parts-walkthrough.board.json', 'e2e/fixtures/worst-text.board.json']],
  [{ width: 1440, height: 900 }, ['src/examples/how-claude-code-works.board.json']],
] as const

for (const [size, files] of RESTS)
  test.describe(`at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, reducedMotion: 'reduce' })

    for (const file of files)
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
    // The first frame after the press comes when the glide should be over.
    ['a press that keeps the page busy', (bar: Locator) => main(bar).evaluate(busyClick)],
  ] as const)
    test(`a box that moves goes with the map, frame by frame, after ${how}`, async ({ page }) => {
      const bar = await beforeMove(page)
      const frames = await film(page, () => press(bar))
      await expect(bar).toHaveAttribute('data-place', /^top/)
      const between = expectTogether(frames)
      if (how !== 'a press that keeps the page busy') expect(between, 'it glides').toBeGreaterThan(0)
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
