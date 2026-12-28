import { expect, test, type Page } from '@playwright/test'
import { arrowCorners, boxCorners, byHand, circleCorners, drawnLines, randomFrom, type DrawnLine } from '../src/test/drawnLines'
import { openStandInFolder, settleMap } from './helpers'

/** Moves the mouse along a line, one event for each place, as a hand does. */
async function draw(page: Page, stroke: readonly { x: number; y: number }[], at: { x: number; y: number }) {
  await page.mouse.move(at.x + stroke[0]!.x, at.y + stroke[0]!.y)
  await page.mouse.down()
  for (const p of stroke) await page.mouse.move(at.x + p.x, at.y + p.y)
  await page.mouse.up()
}

/** Thirty lines from a seed that no other test reads: 20 clear shapes and 10 that must stay as they are. */
function thirty(): DrawnLine[] {
  const r = randomFrom(4242)
  const by = (kind: DrawnLine['kind'], name: string, corners: { x: number; y: number }[][]): DrawnLine => ({
    kind,
    name,
    strokes: corners.map((line) => byHand(line, r, 0.7 + r() * 0.8)),
  })
  const others = drawnLines(4243).filter((l) => ['letter', 'number', 'cross', 'scribble', 'line'].includes(l.kind))
  return [
    ...[20, 80, 140, 200, 260, 320].flatMap((degrees) =>
      ([1, 2] as const).map((strokes) => by('arrow', `arrow in ${strokes}, ${degrees}°`, arrowCorners(190, degrees, strokes, r))),
    ),
    ...[1, 1.5, 0.7, 1.2].map((share) => by('box', `box ${share}`, [boxCorners(150 * share, 150, r)])),
    ...[1, 1.5, 0.7, 1.2].map((share) => by('circle', `circle ${share}`, [circleCorners(150 * share, 150, r)])),
    ...(['letter', 'number', 'cross', 'scribble', 'line'] as const).flatMap((kind) =>
      others.filter((l) => l.kind === kind && l.strokes.flat().every((p) => Math.abs(p.x) < 260 && Math.abs(p.y) < 260)).slice(3, 5),
    ),
  ]
}

/** Three lines in each test, so a slow machine has time for every one. */
const PARTS = 10

// Two of the parts hold an arrow in one stroke and in two, a box, a circle, a number and a scribble. `tidy.test.ts` reads many more.
for (const part of [2, 7])
  test(`the pen makes a clear shape clean, and the first undo gives the drawn line back, part ${part + 1}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStandInFolder(page, 'e2e/fixtures/one-part.board.json')
    await settleMap(page)
    await page.keyboard.press('p')
    const wrong: string[] = []
    const lines = thirty()
    expect(lines).toHaveLength(30)
    for (const line of lines.filter((_, i) => i % PARTS === part)) {
      const all = line.strokes.flat()
      const middle = (k: 'x' | 'y') => (Math.min(...all.map((p) => p[k])) + Math.max(...all.map((p) => p[k]))) / 2
      // Left of the card, on the empty map.
      const at = { x: 230 - middle('x'), y: 420 - middle('y') }
      for (const stroke of line.strokes) await draw(page, stroke, at)
      const shapes = page.locator('[data-mark]')
      const clear = line.kind === 'arrow' || line.kind === 'box' || line.kind === 'circle'
      const names = await shapes.evaluateAll((list) => list.map((el) => el.getAttribute('aria-label')))
      const name = line.kind === 'arrow' ? 'Arrow' : line.kind === 'circle' ? 'Circle' : 'Drawing'
      if (names.length !== (clear ? 1 : line.strokes.length) || names[0] !== name) wrong.push(`${line.name}: ${names.join(', ')}`)
      else if (clear) {
        // The drawn lines are back, each as it was drawn, and the next undo takes the last of them away.
        await page.keyboard.press('ControlOrMeta+z')
        await expect(shapes, line.name).toHaveCount(line.strokes.length)
        await expect(shapes.first(), line.name).toHaveAccessibleName('Drawing')
        await page.keyboard.press('ControlOrMeta+z')
        await expect(shapes, line.name).toHaveCount(line.strokes.length - 1)
      }
      while ((await shapes.count()) > 0) await page.keyboard.press('ControlOrMeta+z')
    }
    expect(wrong).toEqual([])
  })

for (const motion of ['no-preference', 'reduce'] as const)
  test(`the change to the clean shape is ${motion === 'reduce' ? 'at once for a user who asks for less motion' : 'a short movement'}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStandInFolder(page, 'e2e/fixtures/one-part.board.json')
    await settleMap(page)
    // Every step of the movement writes the line again.
    await page.evaluate(() => {
      const page = window as unknown as { steps: number }
      page.steps = 0
      new MutationObserver((list) => (page.steps += list.filter((m) => (m.target as Element).closest('[data-mark]')).length)).observe(document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['d'],
      })
    })
    await page.keyboard.press('p')
    const circle = thirty().find((l) => l.kind === 'circle')!
    for (const stroke of circle.strokes) await draw(page, stroke, { x: 230, y: 420 })
    await expect(page.locator('[data-mark] ellipse').first()).toBeAttached()
    const steps = await page.evaluate(() => (window as unknown as { steps: number }).steps)
    if (motion === 'reduce') expect(steps).toBe(0)
    else expect(steps).toBeGreaterThan(1)
  })
