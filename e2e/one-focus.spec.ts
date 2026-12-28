import type { Page } from '@playwright/test'
import { boardName, boardsOfRun } from './helpers.ts'
import { SHORTENER } from './states.ts'
import { expect, test } from './test.ts'
import { after, closeLayers, haves, lit, openStand, rest, standOf, STATES, toView, WAYS, type Lit } from './ways.ts'

/** Puts everything away, one Escape at a time, whatever the pair before left. */
async function reset(page: Page) {
  await closeLayers(page)
  await toView(page, 'Map')
  for (let i = 0; i < 8; i++) {
    const now = await lit(page)
    const tool = await page.evaluate(() => document.querySelector<HTMLElement>('[data-tool]')?.dataset.tool)
    if (now.things.length === 0 && now.box === 'none' && !now.notes && tool === 'select') return
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Escape')
    await rest(page)
  }
  throw new Error('Escape did not put everything away')
}

/** What is wrong with what is on the map, or nothing. */
function wrong(before: Lit, now: Lit, leaves: (typeof WAYS)[number]['leaves']): string | undefined {
  const said = `${now.things.join(' + ') || 'nothing'}, ${now.step ? 'a step' : 'no step'}, box ${now.box}`
  if (now.things.length > 1 || (now.things.length > 0 && now.step)) return `two lit: ${said}`
  if (now.things.length > 0 && now.box === 'whole') return `the box over a chosen thing: ${said}`
  const want = after(leaves, before)
  if (!want) return undefined
  return want.thing === now.things.length > 0 && want.box === now.box ? undefined : `${said}, not ${want.thing ? 'a thing' : 'nothing'}, box ${want.box}`
}

// A picture of every press would take longer than the presses.
// The frame rate keeps its limit: without it, four browsers on one CI runner spend the processor on frames, and the table takes a fifth longer.
test.use({ trace: 'off' })

/**
 * Every pair on every board takes a machine 40 minutes (`EVERY_PAIR=1 npx playwright test e2e/one-focus.spec.ts`). Every run
 * crosses every state on one board. The states with a walkthrough that a thing is chosen over, where two things could be lit,
 * run on a board of one part and on one of sixty parts too. The shortener has no bundle, so that state runs on the sixty parts.
 */
const ONE_PART = 'e2e/fixtures/one-part.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts-walkthrough.board.json'
const EVERYWHERE = ['a step', 'a part, over a step']
const boardsFrom = (state: string) => boardsOfRun(state === 'a bundle' ? [SIXTY] : EVERYWHERE.includes(state) ? [ONE_PART, SIXTY, SHORTENER] : [SHORTENER])

test.describe('one focus, for every way in from every state', () => {
  for (const state of STATES)
    test.describe(`from ${state.name}`, () => {
      for (const file of boardsFrom(state.name))
        test(boardName(file), async ({ page }) => {
          test.setTimeout(180_000)
          await page.emulateMedia({ reducedMotion: 'reduce' })
          await page.setViewportSize({ width: 1440, height: 900 })
          const stand = await standOf(file)
          await openStand(page, stand)
          const has = await haves(page, stand)
          test.skip(!has(state.needs), 'this board has nothing to start from there')
          const failed: string[] = []
          for (const way of WAYS.filter((w) => has(w.needs))) {
            try {
              await reset(page)
              await state.enter(page, stand)
              const before = await lit(page)
              if (way.closed?.(before)) continue
              await way.go(page, stand)
              const problem = wrong(before, await lit(page), way.leaves)
              if (problem) failed.push(`${way.name}: ${problem}`)
            } catch (error) {
              failed.push(`${way.name}: ${String(error).split('\n')[0]}`)
            }
          }
          expect(failed).toEqual([])
        })
    })
})
