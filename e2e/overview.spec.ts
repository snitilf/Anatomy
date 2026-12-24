import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { fitBoard, nextFrame, open, quiet, settleMap, showSidebar, viewport } from './helpers.ts'
import { openStates } from './states.ts'
import type { Locator, Page, TestInfo } from '@playwright/test'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const EXAMPLES = [
  { name: 'Claude Code', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'Anatomy', file: 'src/examples/anatomy.board.json' },
  { name: 'How an LLM works', file: 'src/examples/how-an-llm-works.board.json' },
] as const

const tab = (page: Page, name: 'Map' | 'Overview') => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name })

const view = (page: Page, name: string) => page.getByTestId('overview').getByRole('navigation', { name: 'Overview' }).getByRole('button', { name })
const goTo = async (page: Page, name: string) => {
  await tab(page, 'Overview').click()
  await view(page, name).click()
}

test('a board opens on the map, and the tabs switch the view and the address', async ({ page }) => {
  await open(page, SHORTENER)
  await expect(tab(page, 'Map')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await tab(page, 'Overview').click()
  await expect(page.getByTestId('overview')).toBeVisible()
  expect(new URL(page.url()).hash).toBe('#overview')
  // The sidebar is shut on the Overview until it is asked for, and its toggle says so.
  await expect(page.getByTestId('inspector')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show sidebar' })).toHaveAttribute('aria-pressed', 'false')
  await showSidebar(page)
  await expect(page.getByTestId('inspector')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Hide sidebar' })).toBeVisible()
  await tab(page, 'Map').click()
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Hide sidebar' })).toBeVisible()
})

test('the browser back button returns to the map and forward to the Overview', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await page.goBack()
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await page.goForward()
  await expect(page.getByTestId('overview')).toBeVisible()
})

test('the command menu goes to the Overview and back to the map', async ({ page }) => {
  await open(page, SHORTENER)
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option', { name: /^Go to Overview/ }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('option', { name: /^Go to Map/ }).click()
  await expect(page.getByTestId('overview')).toHaveCount(0)
})

test('the last view is remembered per board', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await page.reload()
  await expect(page.getByTestId('overview')).toBeVisible()
})

test('undo and redo are the first controls of the zoom surface, not the top bar', async ({ page }) => {
  await open(page, SHORTENER)
  await expect(page.getByRole('banner').getByRole('button', { name: 'Undo' })).toHaveCount(0)
  const zoom = page.getByRole('toolbar', { name: 'Zoom' })
  const undo = zoom.getByRole('button', { name: 'Undo' })
  const redo = zoom.getByRole('button', { name: 'Redo' })
  const out = zoom.getByRole('button', { name: 'Zoom out' })
  const [u, r, o] = await Promise.all([undo.boundingBox(), redo.boundingBox(), out.boundingBox()])
  expect(u!.x).toBeLessThan(r!.x)
  expect(r!.x).toBeLessThan(o!.x)
  await expect(undo).toBeDisabled()
  await expect(redo).toBeDisabled()
  await page.locator('.react-flow__node-card').first().click()
  const composer = page.locator('[data-composer]')
  await composer.fill('A note to undo')
  await composer.press('ControlOrMeta+Enter')
  await expect(undo).toBeEnabled()
  await undo.click()
  await expect(undo).toBeDisabled()
  await expect(redo).toBeEnabled()
  await redo.click()
  await expect(redo).toBeDisabled()
})

test('Cmd or Ctrl with Enter adds after a click on either choice, and the arrow keys keep focus on the choice', async ({ page }) => {
  await open(page, SHORTENER)
  await page.locator('.react-flow__node-card').first().click()
  const composer = page.locator('[data-composer]')
  const listed = (text: string) => page.getByRole('complementary').getByRole('listitem').filter({ hasText: text })
  await composer.fill('Is this one cached?')
  // The choice that is already on keeps the focus in the field too.
  await page.getByRole('radio', { name: 'Note' }).click()
  await expect(composer).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(composer).toHaveValue('')
  await expect(listed('Is this one cached?')).toBeVisible()

  await composer.fill('Where does this one live?')
  await page.getByRole('radio', { name: 'Question' }).click()
  await expect(composer).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(composer).toHaveValue('')
  await expect(listed('Where does this one live?')).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Question' })).toBeChecked()

  // A key keeps it on the choice.
  await composer.fill('Third')
  await page.getByRole('radio', { name: 'Question' }).focus()
  await page.keyboard.press('ArrowLeft')
  await expect(page.getByRole('radio', { name: 'Note' })).toBeFocused()
  await expect(page.getByRole('radio', { name: 'Note' })).toBeChecked()
})

test('undo does nothing on the Overview', async ({ page }) => {
  await open(page, SHORTENER)
  await page.locator('.react-flow__node-card').first().click()
  const composer = page.locator('[data-composer]')
  await composer.fill('Stays after a hidden undo')
  await composer.press('ControlOrMeta+Enter')
  await tab(page, 'Overview').click()
  await showSidebar(page)
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+k')
  // The menu loads on demand: wait for it before reading what it lacks.
  await expect(page.getByRole('option', { name: /^Go to Map/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /^Undo/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('overview').getByRole('navigation', { name: 'Overview' })).toBeVisible()
  await tab(page, 'Map').click()
  await expect(page.getByRole('toolbar', { name: 'Zoom' }).getByRole('button', { name: 'Undo' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('region', { name: 'Walkthroughs' })).toBeVisible()
  await tab(page, 'Overview').click()
  await showSidebar(page)
  await showSidebar(page)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText('Covers')).toHaveCount(0)
})

test('after G the next key is taken: G then P keeps Select, G G O still goes to the Overview, and G then M on the map does nothing', async ({ page }) => {
  await open(page, SHORTENER)
  await page.keyboard.press('g')
  await page.keyboard.press('p')
  await expect(page.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('g')
  await page.keyboard.press('m')
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await page.keyboard.press('g')
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(page.getByTestId('overview')).toBeVisible()
})

test('the map shows the same view when the Overview is left, even after the window changed size', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, SHORTENER)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  let before = ''
  await expect
    .poll(
      async () => {
        const now = await viewport(page)
        const same = now === before
        before = now
        return same
      },
      { intervals: [150] },
    )
    .toBe(true)
  await tab(page, 'Overview').click()
  await tab(page, 'Map').click()
  await expect.poll(() => viewport(page)).toBe(before)
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
})

test('Back and Forward never carry the view of one board onto another', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await tab(page, 'Map').click()
  await page.getByRole('banner').locator('[data-board-menu]').click()
  await page.getByRole('dialog', { name: 'Open' }).getByRole('button', { name: 'Anatomy itself' }).click()
  await expect(page.getByRole('heading', { name: /how a board becomes a map/, level: 2 })).toBeVisible()
  await page.goBack()
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await expect(tab(page, 'Map')).toHaveAttribute('aria-current', 'page')
  expect(new URL(page.url()).hash).toBe('')
})

test('a walkthrough step in the far view names the tiles it highlights', async ({ page }, testInfo) => {
  const board = JSON.parse(await readFile('e2e/fixtures/sixty-parts.board.json', 'utf8')) as { components: { id: string }[]; scenarios: unknown[] }
  const ids = board.components.slice(0, 4).map((c) => c.id)
  board.scenarios = [{ id: 'far-tour', title: 'A tour', steps: [{ caption: 'These four.', highlight: ids }] }]
  const path = testInfo.outputPath('sixty-with-tour.board.json')
  await writeFile(path, JSON.stringify(board))
  await open(page, path)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await showSidebar(page)
  await view(page, 'Walkthroughs').click()
  await page.getByTestId('overview').getByRole('button', { name: 'Start A tour' }).click()
  await expect(page.getByRole('region', { name: 'Walkthrough: A tour' })).toBeVisible()
  await fitBoard(page)
  await expect(page.locator('[data-far]')).toBeVisible()
  const tip = page.locator(`.react-flow__node[data-id="${ids[0]}"] [class*="tip"]`)
  await expect(tip).toBeVisible()
  await expect(page.locator(`.react-flow__node[data-id="${board.components[10]!.id}"] [class*="tip"]`)).toBeHidden()
  // Every name stays inside the map, including the tile at its left edge.
  await settleMap(page, 250, 3000)
  const map = (await page.locator('.react-flow').boundingBox())!
  for (const id of ids) {
    const box = (await page.locator(`.react-flow__node[data-id="${id}"] [class*="tip"]`).boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(map.x - 1)
    expect(box.x + box.width).toBeLessThanOrEqual(map.x + map.width + 1)
    expect(box.y).toBeGreaterThanOrEqual(map.y - 1)
  }
})

test('a part opened from the open items is spotlit: the lines that do not touch it step back', async ({ page }) => {
  await open(page, SHORTENER)
  await goTo(page, 'Open items')
  await page.getByTestId('overview').locator('[data-open-group] [data-about-link]').first().click()
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('.react-flow__edge g[data-faded]').length)).toBeGreaterThan(0)
})

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
  [720, 450],
] as const) {
  test(`the walkthrough bar never covers the zoom surface or the tool dock at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await open(page, REFUND)
    await page.keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    await menu.getByRole('combobox').fill('Play')
    await menu.getByRole('option', { name: /^Play/ }).first().click()
    const bar = page.getByRole('region', { name: /^Walkthrough: / })
    await expect(bar).toBeVisible()
    await nextFrame(page)
    await page.waitForFunction(() => document.getAnimations().length === 0)
    const box = async (locator: Locator) => ((await locator.count()) > 0 && (await locator.first().isVisible()) ? await locator.first().boundingBox() : null)
    const mine = (await bar.boundingBox())!
    const others = [await box(page.getByRole('toolbar', { name: 'Zoom' })), await box(page.getByRole('toolbar', { name: 'Whiteboard tools' }))]
    for (const other of others) {
      if (!other) continue
      const apart = mine.x + mine.width <= other.x || other.x + other.width <= mine.x || mine.y + mine.height <= other.y || other.y + other.height <= mine.y
      expect(apart).toBe(true)
    }
  })
}

const count = async (page: Page, name: string) => Number((await view(page, name).innerText()).replace(/\D+/g, ''))

const BLOCKS = (page: Page) => page.getByTestId('overview').locator('[data-block]')

test('the first view says what the board is made of, starts the first walkthrough, and opens a part on the map', async ({ page }) => {
  const board = JSON.parse(await readFile(REFUND, 'utf8')) as {
    groups: { label: string; description?: string }[]
    components: { label: string }[]
    scenarios: { title: string }[]
  }
  await open(page, REFUND)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(overview.getByRole('heading', { level: 2, name: 'What it is made of' })).toBeVisible()
  await expect(overview.getByRole('heading', { level: 3 })).toHaveText(board.groups.map((g) => g.label))
  await expect(BLOCKS(page).getByRole('button')).toHaveCount(board.components.length)
  for (const g of board.groups) if (g.description) await expect(overview.getByText(g.description)).toBeVisible()
  await overview.getByRole('button', { name: 'Start the first walkthrough' }).click()
  await expect(page.getByRole('region', { name: `Walkthrough: ${board.scenarios[0]!.title}` })).toBeVisible()
  await page.keyboard.press('Escape')
  await tab(page, 'Overview').click()
  const part = BLOCKS(page).getByRole('button').last()
  const name = (await part.textContent())!
  await part.click()
  await expect(overview).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card.selected')).toContainText(name)
  await expect(page.getByTestId('inspector').getByRole('heading', { level: 2 })).toHaveText(name)
})

test('a board with no walkthrough has no button, a group with no description no empty line, and parts in no group a block of their own', async ({
  page,
}, testInfo) => {
  const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as {
    groups: { description?: string }[]
    components: { group?: string }[]
    scenarios: unknown[]
  }
  board.scenarios = []
  for (const g of board.groups) delete g.description
  delete board.components[0]!.group
  const path = testInfo.outputPath('bare.board.json')
  await writeFile(path, JSON.stringify(board))
  await open(page, path)
  await tab(page, 'Overview').click()
  await expect(BLOCKS(page).last().getByRole('heading', { level: 3 })).toHaveText('Not in a group')
  await expect(page.getByTestId('overview').getByRole('button', { name: /^Start/ })).toHaveCount(0)
  await expect(BLOCKS(page).locator('p')).toHaveCount(0)
})

/** A board at the limits of its groups and parts, with names as long as a name may be, with and without spaces. */
async function largestBoard(testInfo: TestInfo) {
  const long = (start: string, length: number) => `${start} ${'and more words '.repeat(20)}`.slice(0, length).trim()
  const groups = Array.from({ length: 12 }, (_, i) => ({
    id: `g${i}`,
    label: i === 1 ? 'W'.repeat(60) : long(`Group ${i}`, 60),
    description: long('It does', 280),
  }))
  const components = Array.from({ length: 60 }, (_, i) => ({
    id: `p${i}`,
    label: i === 1 ? 'x'.repeat(60) : long(`Part ${i}`, 60),
    summary: 'A part.',
    group: `g${i % 12}`,
    source: { kind: 'agent-explanation' },
  }))
  const path = testInfo.outputPath('largest.board.json')
  await writeFile(
    path,
    JSON.stringify({
      format: 'anatomy-board',
      schemaVersion: 1,
      revision: 1,
      id: 'largest',
      title: long('A board', 120),
      goal: long('The goal', 600),
      scope: { includes: [], excludes: [] },
      groups,
      components,
    }),
  )
  return path
}

test('the most groups and parts a board may have, with very long names, stay inside the page', async ({ page }, testInfo) => {
  const file = await largestBoard(testInfo)
  await page.setViewportSize({ width: 1211, height: 800 })
  await open(page, file)
  await tab(page, 'Overview').click()
  for (const [width, height] of [
    [1440, 900],
    [1211, 800],
    [720, 450],
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(BLOCKS(page)).toHaveCount(12)
    await expect(BLOCKS(page).getByRole('button')).toHaveCount(60)
    const out = await page.getByTestId('overview').evaluate((root) => {
      const edge = root.querySelector('[data-overview-column]')!.getBoundingClientRect().right
      return [...root.querySelectorAll('[data-block] :is(h3, p, button), h1')].filter((el) => el.getBoundingClientRect().right > edge + 0.5).length
    })
    expect(out).toBe(0)
  }
})

test('the Waiting line links to what waits', async ({ page }) => {
  await openStates(page)
  await tab(page, 'Overview').click()
  const waiting = page.getByTestId('overview').locator('[data-waiting]')
  await expect(waiting.getByRole('button').first()).toBeVisible()
})

test('the Walkthroughs view lists every walkthrough and plays one', async ({ page }) => {
  await open(page, REFUND)
  await goTo(page, 'Walkthroughs')
  const total = await count(page, 'Walkthroughs')
  expect(total).toBeGreaterThan(0)
  const rows = page.getByTestId('overview').locator('[data-row^="walk:"]')
  await expect(rows).toHaveCount(total)
  if ((await rows.first().getAttribute('aria-expanded')) === 'false') await rows.first().click()
  await page
    .getByTestId('overview')
    .getByRole('button', { name: /^Start / })
    .first()
    .click()
  await expect(page.getByRole('region', { name: /^Walkthrough: / })).toBeVisible()
})

test('the open items show once each, and a name goes to the map', async ({ page }) => {
  await open(page, SHORTENER)
  await goTo(page, 'Open items')
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-item-kind]')).toHaveCount(await count(page, 'Open items'))
  const term = overview.locator('[data-term]').first()
  if ((await term.count()) > 0) {
    await term.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(term).toBeFocused()
    await expect(page.getByRole('tooltip')).toBeVisible()
  }
  await overview.locator('[data-open-group] [data-about-link]').first().click()
  await expect(page.getByTestId('overview')).toHaveCount(0)
})

/** The Anatomy example with open items enough that they and its references are both longer than a window. */
async function longBoard(testInfo: TestInfo) {
  const board = JSON.parse(await readFile(EXAMPLES[1].file, 'utf8')) as { items: object[] }
  for (let i = 0; i < 40; i++) board.items.push({ id: `more-${i}`, kind: 'question', text: `Does case ${i} need a second look before it ships?` })
  const path = testInfo.outputPath('long.board.json')
  await writeFile(path, JSON.stringify(board))
  return path
}

test('the page scrolls, with its scrollbar at the side of the window, and the list stays in sight', async ({ page }, testInfo) => {
  await open(page, await longBoard(testInfo))
  await goTo(page, 'Open items')
  const overview = page.getByTestId('overview')
  const nav = overview.getByRole('navigation', { name: 'Overview' })
  for (const [width, height] of [
    [1211, 800],
    [880, 700],
  ] as const) {
    await page.setViewportSize({ width, height })
    await view(page, 'Open items').click()
    // One scroller, as wide as the window: nothing inside it scrolls by itself.
    const scrollers = await overview.evaluate((root) =>
      [root, ...root.querySelectorAll<HTMLElement>('*')]
        .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowY))
        .map((el) => ({ page: el === root, left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right })),
    )
    expect(scrollers).toEqual([{ page: true, left: 0, right: width }])
    const top = (await nav.boundingBox())!.y
    // The wheel far from the words, at the edge of the window, scrolls the page.
    await page.mouse.move(width - 40, height / 2)
    await page.mouse.wheel(0, 900)
    await expect(overview.getByRole('heading', { level: 2 })).not.toBeInViewport()
    await expect(nav).toBeInViewport({ ratio: 1 })
    expect((await nav.boundingBox())!.y).toBeLessThanOrEqual(top)
    // The list lies over what scrolls under it, and stays the thing a pointer meets.
    const box = (await nav.boundingBox())!
    expect(await nav.evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x, y)), [box.x + 8, box.y + box.height / 2] as const)).toBe(true)
  }
})

test('a section opens at its top, and the Overview comes back from the map at the same place', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1211, height: 800 })
  await open(page, await longBoard(testInfo))
  await goTo(page, 'Open items')
  const overview = page.getByTestId('overview')
  const title = (name: string) => overview.getByRole('heading', { level: 2, name })
  const entry = overview.locator('[data-item-kind]').nth(20)
  const scrollDown = async () => {
    await page.mouse.move(600, 500)
    await page.mouse.wheel(0, 900)
    await expect(title('Open items')).not.toBeInViewport()
    await quiet(entry)
  }
  await scrollDown()
  await view(page, 'References').click()
  await expect(title('References')).toBeInViewport()
  await view(page, 'Open items').click()
  await expect(title('Open items')).toBeInViewport()
  // Choosing the section that shows goes to its top too.
  await scrollDown()
  await view(page, 'Open items').click()
  await expect(title('Open items')).toBeInViewport()
  // To the map and back, by the tabs and by the browser's own Back: the same section, at the same place.
  await scrollDown()
  const before = (await entry.boundingBox())!.y
  for (const back of [() => tab(page, 'Overview').click(), () => page.goBack()]) {
    await tab(page, 'Map').click()
    await expect(overview).toHaveCount(0)
    await back()
    await expect(view(page, 'Open items')).toHaveAttribute('aria-current', 'page')
    await expect.poll(async () => (await entry.boundingBox())!.y).toBeCloseTo(before, 0)
  }
})

test('the words of the open walkthrough start where the heading does, and its ground stays beside the list', async ({ page }) => {
  for (const [width, height] of [
    [1211, 800],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await open(page, REFUND)
    await goTo(page, 'Walkthroughs')
    const overview = page.getByTestId('overview')
    const row = overview.locator('[data-overview-column] li').first()
    const toggle = row.locator('button[aria-expanded]')
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
    const heading = (await overview.getByRole('heading', { level: 2 }).boundingBox())!
    const words = await toggle.evaluate((el) => el.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(el).paddingLeft))
    expect(Math.abs(words - heading.x)).toBeLessThanOrEqual(0.5)
    const list = (await overview.getByRole('navigation', { name: 'Overview' }).boundingBox())!
    const ground = (await row.boundingBox())!
    expect(ground.x).toBeGreaterThanOrEqual(list.x + list.width)
    expect(ground.x + ground.width).toBeLessThanOrEqual(width)
  }
})

test('a notice never covers the heading of the Overview', async ({ page }, testInfo) => {
  const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as { components: Record<string, unknown>[] }
  // An answer that names a part the board does not have is a warning the reader is shown.
  Object.assign(board, {
    responses: { respondsTo: 'feedback-notice01', items: [{ feedbackId: 'note-notice01', status: 'answered', text: 'Done.', changed: ['no-such-part'] }] },
  })
  const path = testInfo.outputPath('warned.board.json')
  await writeFile(path, JSON.stringify(board))
  for (const [width, height] of [
    [1211, 800],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await open(page, path)
    const notice = page.locator('[data-notices] [data-notice]').first()
    await expect(notice).toBeVisible()
    await tab(page, 'Overview').click()
    for (const name of ['Goal', 'On this board', 'Walkthroughs', 'Open items', 'References']) {
      await view(page, name).click()
      const heading = (await page.getByTestId('overview').locator('h1, h2').first().boundingBox())!
      const n = (await notice.boundingBox())!
      expect(heading.y).toBeGreaterThanOrEqual(n.y + n.height - 1)
      expect((await view(page, 'Goal').boundingBox())!.y).toBeGreaterThanOrEqual(n.y + n.height - 1)
    }
  }
})

test('the map comes back from the Overview as it was left', async ({ page }) => {
  await open(page, EXAMPLES[0].file)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  const card = page.locator('.react-flow__node-card').first()
  await card.focus()
  await page.keyboard.press('Enter')
  await settleMap(page, 400, 4000)
  const before = await viewport(page)
  await tab(page, 'Overview').click()
  // Escape takes no step on what is out of sight, so the selection waits with the view.
  await page.keyboard.press('Escape')
  await settleMap(page, 400, 4000)
  await tab(page, 'Map').click()
  await settleMap(page, 600, 4000)
  expect(await viewport(page)).toBe(before)
  await expect(card).toHaveClass(/selected/)
})

for (const { name, file } of [EXAMPLES[0], EXAMPLES[2]]) {
  test(`in the Open items of ${name} every name starts at one left edge, with or without a dot`, async ({ page }) => {
    await open(page, file)
    await goTo(page, 'Open items')
    const lefts = await page.getByTestId('overview').evaluate((root) =>
      [...root.querySelectorAll<HTMLElement>('[data-open-group] h3')].map((h) => {
        const range = document.createRange()
        range.selectNodeContents(h.querySelector('[data-about-link]') ?? h)
        return { left: range.getBoundingClientRect().left, dot: h.querySelector('[data-group-dot]') !== null }
      }),
    )
    expect(lefts.some((l) => l.dot)).toBe(true)
    expect(lefts.some((l) => !l.dot)).toBe(true)
    for (const l of lefts) expect(Math.abs(l.left - lefts[0]!.left)).toBeLessThanOrEqual(1)
  })
}

test('under 900px the list is a wrapping row', async ({ page }) => {
  await page.setViewportSize({ width: 880, height: 700 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const buttons = page.getByTestId('overview').getByRole('navigation', { name: 'Overview' }).getByRole('button')
  const first = (await buttons.nth(0).boundingBox())!
  const second = (await buttons.nth(1).boundingBox())!
  expect(Math.abs(first.y - second.y)).toBeLessThan(first.height)
})
