import type { Page } from '@playwright/test'
import { bareSpot, changed, look, rested, start, STATES, type Action, type Look } from './interaction.ts'
import { sendButton } from './helpers.ts'
import { expect, test } from './test.ts'

/** Escape never takes more steps than this: a thing in hand, a tool, a walkthrough, a selection, the notes, the drawer. */
const STEPS = 6

/** Presses once, and waits until the page shows what the table says. A change that comes late is as wrong as none. */
async function step(page: Page, action: Action, before: Look, says: string) {
  if (action === 'Beside') {
    const at = await bareSpot(page)
    await page.mouse.click(at.x, at.y)
  } else await page.keyboard.press(action)
  const seen = async () => changed(before, await look(page))
  await expect.poll(seen, { message: `${action} says "${says}"`, timeout: 3000 }).toBe(says)
  const now = await rested(page)
  expect(changed(before, now), `${action}, a moment later`).toBe(says)
  return now
}

/** Where a held thing is, or the line of a drawing that is under way. */
const whereIs = (page: Page, thing: string) =>
  page.evaluate(
    (thing) =>
      [...document.querySelectorAll(thing)].map((el) => {
        const { x, y } = el.getBoundingClientRect()
        return `${Math.round(x)},${Math.round(y)} ${el.getAttribute('d') ?? ''}`
      }),
    thing,
  )

/** The first Escape puts a held thing back, and after it the pointer takes it nowhere and leaves nothing behind. */
async function putBack(page: Page, thing: string) {
  const { work } = await look(page)
  const held = await whereIs(page, thing)
  await page.keyboard.press('Escape')
  await expect.poll(() => whereIs(page, thing), 'Escape puts it back').not.toEqual(held)
  const home = await whereIs(page, thing)
  await page.mouse.move(500, 500, { steps: 3 })
  await page.mouse.up()
  expect((await rested(page)).work, 'nothing is kept').toBe(work)
  expect(await whereIs(page, thing), 'it stays where it was put back').toEqual(home)
}

test.describe('what every key does in every state', () => {
  for (const state of STATES) {
    const all = Object.entries(state.does) as [Action, readonly string[]][]
    // The keys that do nothing leave the state as it is, so they share one page, before the key that ends it.
    const idle = all.filter(([, says]) => says.length === 0).map(([action]) => action)
    for (const [action, says] of all.filter((one) => one[0] === 'Escape' || one[1].length > 0))
      test(`${state.name}: ${action}`, async ({ page }) => {
        const problems: string[] = []
        page.on('pageerror', (e) => problems.push(e.message))
        page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && problems.push(m.text()))
        await start(page, state)
        await state.enter(page)
        const began = await rested(page)
        let now = began
        if (action === 'Escape') for (const key of idle) if (key !== 'Escape') now = await step(page, key, now, '')
        if (state.inHand) await putBack(page, state.inHand)
        for (const one of says) now = await step(page, action, now, one)
        // A tooltip that goes moves nothing, so focus that was nowhere is still nowhere.
        const onlyTip = says.every((one) => one === 'layers: -')
        if (says.length > 0 && !onlyTip) expect(now.focusShown, `focus is on ${now.focus}`).toBe(true)
        if (state.words) expect(now.work).toContain(state.words)
        if (action === 'Escape') {
          expect(says.length).toBeLessThanOrEqual(STEPS)
          // At the bottom of the ladder nothing is left, and one more press does nothing.
          await step(page, action, now, '')
          expect(now).toMatchObject({ selected: '-', tool: 'select', walk: '-', held: '-' })
          expect(['-', 'toast']).toContain(now.layers)
          if (state.fits) {
            await page.keyboard.press('Shift+1')
            expect((await rested(page)).camera, 'the map is fitted').toBe(now.camera)
          } else if (!state.glides) expect(now.camera, 'the map stands still').toBe(began.camera)
        }
        expect(problems).toEqual([])
      })
  }
})

test('from the board to a sent note with the keyboard alone', async ({ page }) => {
  await start(page)
  // Skip to the map, the part at the right, open it, write, add, send.
  for (const key of ['Tab', 'Enter', 'ArrowRight', 'Enter', 'c']) await page.keyboard.press(key)
  await expect(page.locator('[data-composer]')).toBeFocused()
  await page.keyboard.type('Who makes this code?')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByTestId('inspector').getByText('Who makes this code?')).toBeVisible()
  await expect(page.locator('[data-composer]')).toHaveValue('')
  // With nothing left to add, the same key goes on to Send.
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(sendButton(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByText('Sent 5 items')).toBeVisible()
  // Escape lets go of the part, and the next one closes the notes.
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await look(page)).focus).toBe('the panel heading')
  await page.keyboard.press('Escape')
  await expect.poll(async () => (await look(page)).focus).toBe('button Notes 3 (3 new answers)')
})
