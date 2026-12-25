/// <reference lib="dom" />
import type { Locator, Page } from '@playwright/test'
import { open, openKept, raw, showSidebar, walkStart } from './helpers.ts'
import { expect, test } from './test.ts'

/** One frame: where every walkthrough of the panel stands, and what the pointer lights. */
interface Frame {
  rows: string
  lit: string
}

/** Films every frame of what `act` does, until nothing has changed for a while. Only frames that differ are kept. */
async function film(page: Page, act: () => Promise<unknown>): Promise<Frame[]> {
  await page.evaluate(() => {
    const frames: (Frame & { at: number })[] = []
    const look = (at: number) => {
      const lit = document.documentElement.hasAttribute('data-still') ? null : document.querySelector<HTMLElement>(':is(button, a):hover')
      const frame = {
        rows: [...document.querySelectorAll('#sidebar [data-row^="walk:"]')]
          .map((row) => row.getBoundingClientRect())
          .map(({ top, height }) => `${Math.round(top)}+${Math.round(height)}`)
          .join(' '),
        lit: (lit ?? document.querySelector<HTMLElement>('[data-pointed]'))?.innerText ?? '',
      }
      const last = frames.at(-1)
      if (frame.rows !== last?.rows || frame.lit !== last.lit) frames.push({ ...frame, at })
      if ((window as unknown as { filming: boolean }).filming) requestAnimationFrame(look)
    }
    Object.assign(window, { filming: true, frames })
    // The first frame is the one before anything is done.
    return new Promise<void>((begun) =>
      requestAnimationFrame((at) => {
        look(at)
        begun()
      }),
    )
  })
  await act()
  await page.waitForFunction(() => {
    const last = (window as unknown as { frames: { at: number }[] }).frames.at(-1)
    return last !== undefined && performance.now() - last.at > 300 && document.getAnimations().every((a) => a.playState !== 'running')
  })
  return page.evaluate(() => {
    const made = window as unknown as { filming: boolean; frames: Frame[] }
    made.filming = false
    return made.frames.map(({ rows, lit }) => ({ rows, lit }))
  })
}

const panel = (page: Page) => page.locator('#sidebar')
const walk = (page: Page) => page.getByRole('region', { name: /^Walkthrough: / })
const atRest = (page: Page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
const middle = async (target: Locator) => {
  const { x, y, width, height } = (await target.boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}

/** Nothing moved, and nothing was ever lit but the thing that was `pressed`. */
function expectStill(frames: Frame[], what: string, pressed = '') {
  expect([...new Set(frames.map((f) => f.rows))], `${what}: the rows stay`).toHaveLength(1)
  expect(
    frames.map((f) => f.lit.trim()).filter((lit) => lit !== '' && lit !== pressed),
    `${what}: nothing lights`,
  ).toEqual([])
}

/** Both presses of a double click land in one place, and all they do is to start this walkthrough. */
async function expectStarted(page: Page, title: string) {
  await expect(page.getByRole('region', { name: `Walkthrough: ${title}` })).toContainText('Step 1 of')
  await expect(walk(page).getByRole('button', { name: 'Continue' }), 'nothing on the map was chosen').toHaveCount(0)
}

const ENDS: Record<string, (page: Page) => Promise<unknown>> = {
  Escape: (page) => page.keyboard.press('Escape'),
  'the cross': (page) => walk(page).getByRole('button', { name: 'Close walkthrough' }).dblclick(),
  Done: (page) => walk(page).getByRole('button', { name: 'Done' }).dblclick(),
}

for (const [file, width, height] of [
  ['e2e/fixtures/url-shortener.board.json', 1440, 900],
  ['e2e/fixtures/worst-text.board.json', 1211, 800],
] as const)
  test(`a walkthrough that starts and ends moves no row of the list and lights nothing: ${file}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await open(page, file)
    await showSidebar(page)
    const titles = await panel(page).locator('[data-row^="walk:"] > span:first-child').allInnerTexts()
    for (const title of new Set([titles[0]!, titles.at(-1)!]))
      for (const [name, end] of Object.entries(ENDS).slice(0, title === titles[0] ? 3 : 1)) {
        const start = await walkStart(panel(page), title)
        await start.scrollIntoViewIfNeeded()
        const at = await middle(start)
        await page.mouse.move(at.x, at.y)
        await atRest(page)
        expectStill(await film(page, () => page.mouse.dblclick(at.x, at.y)), `Start ${title}`, 'Start')
        await expectStarted(page, title)
        if (name === 'Done') {
          const next = walk(page).getByRole('button', { name: 'Next', exact: true })
          while ((await next.count()) > 0) await next.press('ArrowRight')
        }
        expectStill(await film(page, () => end(page)), `${name} ends ${title}`, name === 'Done' ? 'Done' : 'Esc')
        await expect(walk(page)).toHaveCount(0)
        await expect(page.locator('.react-flow__node.selected')).toHaveCount(0)
      }
  })

test('a note on the first step, the next walkthrough and a row picked meanwhile move no row either', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'src/examples/claude-code-harness.board.json')
  const rows = panel(page).locator('[data-row^="walk:"]')
  const start = await walkStart(panel(page))
  const at = await middle(start)
  await page.mouse.click(at.x, at.y)
  await panel(page).locator('[data-composer]').fill('why here')
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(panel(page).getByRole('heading', { name: /^Notes on this step/ })).toBeVisible()
  await walk(page).getByRole('button', { name: 'Close walkthrough' }).click()
  await expect(panel(page).getByRole('heading', { name: /^Notes on this step/ })).toHaveCount(0)
  await page.mouse.move(at.x, at.y)
  expectStill(await film(page, () => page.mouse.dblclick(at.x, at.y)), 'Start with a note on its step', 'Start')
  await expect(panel(page).getByRole('heading', { name: /^Notes on this step/ })).toBeVisible()

  // The row the reader opens while it plays stays open when it ends.
  await rows.nth(2).click()
  await expect(rows.nth(2)).toHaveAttribute('aria-expanded', 'true')
  await atRest(page)
  expectStill(await film(page, () => page.keyboard.press('Escape')), 'Escape after another row was opened', (await rows.nth(2).innerText()).trim())
})

test('a double click on Start on the Overview starts the walkthrough, and chooses nothing on the card that comes up under it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'e2e/fixtures/refund-approval.board.json')
  for (const [key, name] of [
    ['3', /^Start /],
    ['1', 'Start the first walkthrough'],
  ] as const) {
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await page.keyboard.press(key)
    const at = await middle(page.locator('[data-overview-column]').getByRole('button', { name }).first())
    await page.mouse.move(at.x, at.y)
    const frames = await film(page, () => page.mouse.dblclick(at.x, at.y))
    expect(frames.map((f) => f.lit.trim()).filter((lit) => !/^(Start.*)?$/.test(lit))).toEqual([])
    await expect(walk(page)).toContainText('Step 1 of')
    await expect(walk(page).getByRole('button', { name: 'Continue' }), 'nothing on the map was chosen').toHaveCount(0)
    const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.react-flow__node-card') !== null, at)
    if (key === '1') expect(under, 'a card is under the pointer').toBe(true)
    await page.keyboard.press('Escape')
  }
})

test('a double click on the button that shows the rest of a list opens it, and picks no row that came up under it', async ({ page }) => {
  await page.setViewportSize({ width: 1211, height: 800 })
  const board = raw('e2e/fixtures/url-shortener.board.json') as { scenarios: { id: string }[] }
  const [walk] = board.scenarios
  board.scenarios = Array.from({ length: 9 }, (_, i) => ({ ...walk!, id: `${walk!.id}-${i}` }))
  await openKept(page, JSON.stringify(board))
  await showSidebar(page)
  const at = await middle(panel(page).getByRole('button', { name: 'Show all 9' }))
  // Slower than the list needs to come up under the pointer.
  await page.mouse.dblclick(at.x, at.y, { delay: 90 })
  await atRest(page)
  const rows = panel(page).locator('[data-row^="walk:"]')
  await expect(rows).toHaveCount(9)
  expect(await rows.evaluateAll((all) => all.findIndex((row) => row.getAttribute('aria-expanded') === 'true'))).toBe(0)
  await expect(panel(page).getByRole('button', { name: 'Show less' })).toBeVisible()
})
