import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { nextFrame, open, openStandInFolder, pickPart, settleMap, showSidebar, viewport, writeStandInFile } from './helpers.ts'
import { openStates } from './states.ts'
import type { Locator, Page } from '@playwright/test'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const WORST = 'e2e/fixtures/worst-text.board.json'
const EXAMPLES = [
  { name: 'Claude Code', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'Anatomy', file: 'src/examples/anatomy.board.json' },
  { name: 'How an LLM works', file: 'src/examples/how-an-llm-works.board.json' },
] as const

const tab = (page: Page, name: 'Map' | 'Overview') => page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name })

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

test('G then O and G then M switch the view', async ({ page }) => {
  await open(page, SHORTENER)
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(page.getByTestId('overview')).toBeVisible()
  // O alone is not the Ellipse tool on this page, and the map did not change tool.
  await page.keyboard.press('g')
  await page.keyboard.press('m')
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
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

/** The left list: the item of a section, and the section the list lights. */
const rail = (page: Page) => page.getByTestId('overview').getByRole('navigation', { name: 'Overview' })
const railItem = (page: Page, id: string) => rail(page).locator(`[data-rail="${id}"]`)
const lit = (page: Page) => page.getByTestId('overview').locator('nav [data-rail][aria-current="true"]')
const railCount = async (page: Page, id: string) => Number(((await railItem(page, id).innerText()) ?? '').match(/(\d+)\s*$/)?.[1])
/** The row of a part, a connection or an open item, by its key. */
const rowOf = (page: Page, key: string) => page.getByTestId('overview').locator(`[data-row="${key}"]`)
/** A part row by the start of its name. A row can begin with words for a screen reader, such as Undecided, so the name is matched on its own. */
const partRow = (page: Page, name: RegExp) =>
  page
    .getByTestId('overview')
    .locator('[data-row^="part:"]')
    .filter({ has: page.locator('[data-name]').filter({ hasText: name }) })
/** A capped list shows a link for the rest. Opens it when there is one. */
async function showAll(page: Page, section: string) {
  const more = page
    .getByTestId('overview')
    .locator(`[data-section="${section}"]`)
    .getByRole('button', { name: /^Show all/ })
  if ((await more.count()) > 0) await more.click()
}

test('a click on a part row opens it in place and selects it in the sidebar, and a double click opens it on the map', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await showSidebar(page)
  const overview = page.getByTestId('overview')
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  const row = rowOf(page, 'part:redirect-handler')
  await row.click()
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toHaveAttribute('data-picked', 'true')
  await expect(overview).toBeVisible()
  await expect(overview.locator('[data-detail]')).toHaveCount(1)
  await expect(sidebar.getByRole('heading', { name: 'Redirect handler', level: 2 })).toBeVisible()
  await row.dblclick()
  await expect(overview).toHaveCount(0)
  await expect(tab(page, 'Map')).toHaveAttribute('aria-current', 'page')
  await expect(sidebar.getByRole('heading', { name: 'Redirect handler', level: 2 })).toBeVisible()
  await expect(page.locator('.react-flow__node-card[data-id="redirect-handler"]')).toHaveClass(/selected/)
  // The map is framed on the part: its card is on screen.
  const box = await page.locator('.react-flow__node-card[data-id="redirect-handler"]').boundingBox()
  const map = (await page.locator('.react-flow').boundingBox())!
  expect(box!.x).toBeGreaterThan(map.x)
  expect(box!.x + box!.width).toBeLessThan(map.x + map.width)
})

test('one row is open at a time, a second click on it closes it, and the panel names its connections and has Open on map', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const first = rowOf(page, 'part:redirect-handler')
  const second = rowOf(page, 'part:web-form')
  await first.click()
  await expect(overview.locator('[data-detail]')).toHaveCount(1)
  await expect(overview.locator('[data-detail]').getByRole('button', { name: /^Open on map/ })).toBeVisible()
  await expect(overview.locator('[data-detail] li[data-flow]').first()).toBeVisible()
  await second.click()
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  await expect(second).toHaveAttribute('aria-expanded', 'true')
  await expect(overview.locator('[data-picked="true"]')).toHaveCount(1)
  await second.click()
  await expect(second).toHaveAttribute('aria-expanded', 'false')
  await expect(overview.locator('[data-detail]')).toHaveCount(0)
  // Open on map in the panel does what Enter does.
  await first.click()
  await overview
    .locator('[data-detail]')
    .getByRole('button', { name: /^Open on map/ })
    .click()
  await expect(overview).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card[data-id="redirect-handler"]')).toHaveClass(/selected/)
})

test('a double click on a row near the bottom of the window still opens the map: the page does not move under the pointer', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 560 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const row = rowOf(page, 'part:link-store')
  await row.scrollIntoViewIfNeeded()
  await overview.evaluate((el) => {
    const row = el.querySelector('[data-row="part:link-store"]')!.getBoundingClientRect()
    el.scrollTop += row.bottom - (el.getBoundingClientRect().bottom - 8)
  })
  await row.dblclick()
  await expect(overview).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card[data-id="link-store"]')).toHaveClass(/selected/)
})

test('a click near the bottom of the window brings the open panel into view once the double-click time has passed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 560 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const row = rowOf(page, 'part:link-store')
  await row.scrollIntoViewIfNeeded()
  await overview.evaluate((el) => {
    const row = el.querySelector('[data-row="part:link-store"]')!.getBoundingClientRect()
    el.scrollTop += row.bottom - (el.getBoundingClientRect().bottom - 8)
  })
  await row.click()
  await expect(overview.locator('[data-detail]')).toBeInViewport({ ratio: 1 })
})

test('a double click on a row below an open row opens that row on the map, though the open row closes and the page moves under the pointer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await rowOf(page, 'part:web-form').click()
  await expect(overview.locator('[data-detail]')).toHaveCount(1)
  await rowOf(page, 'part:link-store').dblclick()
  await expect(overview).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card[data-id="link-store"]')).toHaveClass(/selected/)
})

test('a second click that lands on another row, because the page moved between the two, still opens the first row on the map', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const row = rowOf(page, 'part:web-form')
  await row.scrollIntoViewIfNeeded()
  const box = (await row.boundingBox())!
  const x = box.x + 40
  const y = box.y + box.height / 2
  await page.mouse.click(x, y)
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  // Only the reading position changes here, so no other rule of the page can hide a missing one.
  await overview.evaluate((el) => el.scrollBy(0, 120))
  await page.mouse.click(x, y, { clickCount: 2 })
  await expect(overview).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card[data-id="web-form"]')).toHaveClass(/selected/)
})

test('after a click near the bottom of the window the page stands still while a double click is still possible', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 560 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const row = rowOf(page, 'part:link-store')
  await row.scrollIntoViewIfNeeded()
  await overview.evaluate((el) => {
    const row = el.querySelector('[data-row="part:link-store"]')!.getBoundingClientRect()
    el.scrollTop += row.bottom - (el.getBoundingClientRect().bottom - 8)
  })
  const box = (await row.boundingBox())!
  // The page waits half a second of its own clock, so the test moves that clock by hand: a slow machine cannot run out the wait before the check.
  await page.clock.install()
  await page.clock.pauseAt(new Date(Date.now() + 60_000))
  await page.mouse.click(box.x + 40, box.y + box.height / 2)
  await expect(overview.locator('[data-detail]')).toHaveCount(1)
  await page.clock.runFor(400)
  expect((await row.boundingBox())!.y).toBeCloseTo(box.y, 0)
  await page.clock.runFor(200)
  await expect(overview.locator('[data-detail]')).toBeInViewport({ ratio: 1 })
  // The checks that run when a test ends need a clock that moves.
  await page.clock.resume()
})

test('Enter on a row opens the map with that part selected', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await rowOf(page, 'part:redirect-handler').focus()
  await page.keyboard.press('Enter')
  await expect(overview).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card[data-id="redirect-handler"]')).toHaveClass(/selected/)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Redirect handler', level: 2 })).toBeVisible()
})

test('one filter narrows every section, the left list counts what is shown, and Clear filter ends it', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const connections = await railCount(page, 'connections')
  const questions = await railCount(page, 'open')
  expect(connections).toBeGreaterThan(0)
  expect(questions).toBeGreaterThan(0)
  await page.keyboard.press('/')
  await page.keyboard.type('zzzz-nothing')
  // The lists follow the field one render later, so the counts are read until they settle.
  await expect.poll(() => railCount(page, 'parts')).toBe(0)
  await expect.poll(() => railCount(page, 'connections')).toBe(0)
  await expect.poll(() => railCount(page, 'open')).toBe(0)
  await expect(railItem(page, 'connections')).toBeDisabled()
  await expect(overview.getByRole('searchbox', { name: 'Filter' })).toHaveValue('zzzz-nothing')
  // The page says so once, in one line, and no section is drawn for nothing.
  await expect(overview.getByText('Nothing matches "zzzz-nothing".')).toBeVisible()
  await expect(overview.locator('[data-section="parts"], [data-section="connections"], [data-section="open"]')).toHaveCount(0)
  await overview.getByRole('button', { name: 'Clear filter' }).click()
  await expect(overview.getByRole('searchbox', { name: 'Filter' })).toHaveValue('')
  await expect.poll(() => railCount(page, 'connections')).toBe(connections)
  await expect.poll(() => railCount(page, 'open')).toBe(questions)
})

test('1, 2, 3 and 4 jump to Parts, Connections, Open questions and Yours, and Escape closes the open row', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await showSidebar(page)
  const overview = page.getByTestId('overview')
  const jumped = async (id: string, section: string) => {
    await expect(lit(page)).toHaveAttribute('data-rail', id)
    // The section is in view, and the page does not scroll further for it once it stands still.
    await expect.poll(() => overview.locator(`[data-section="${section}"]`).evaluate((el) => el.getBoundingClientRect().top < window.innerHeight)).toBe(true)
  }
  const row = rowOf(page, 'part:redirect-handler')
  await row.click()
  await page.keyboard.press('2')
  await jumped('connections', 'connections')
  await page.keyboard.press('3')
  await jumped('open', 'open')
  await page.keyboard.press('4')
  await jumped('yours', 'yours')
  await page.keyboard.press('1')
  await jumped('parts', 'parts')
  // The row stayed open through the jumps.
  await expect(row).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(row).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { level: 2, name: /Redirect handler/ })).toHaveCount(0)
  // A digit typed into the filter stays in the filter.
  await page.keyboard.press('/')
  await page.keyboard.type('2')
  await expect(overview.getByRole('searchbox', { name: 'Filter' })).toHaveValue('2')
})

test('a jump by key right after a click is not undone when the double-click time ends', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const row = rowOf(page, 'part:link-store')
  await row.scrollIntoViewIfNeeded()
  await overview.evaluate((el) => {
    const row = el.querySelector('[data-row="part:link-store"]')!.getBoundingClientRect()
    el.scrollTop += row.bottom - (el.getBoundingClientRect().bottom - 8)
  })
  await row.click()
  await page.keyboard.press('3')
  const top = () =>
    overview
      .locator('[data-section="open"]')
      .evaluate((el) => Math.round(el.getBoundingClientRect().top - el.closest<HTMLElement>('[data-overview-page]')!.getBoundingClientRect().top))
  await expect.poll(top).toBeLessThan(120)
  // The click's own wait for a double click is over after this long.
  for (let frame = 0; frame < 60; frame++) await nextFrame(page)
  expect(await top()).toBeLessThan(120)
})

test('the marker of a group has its hue, and its head has the hue of the area on the map', async ({ page }) => {
  await open(page, EXAMPLES[0].file)
  const areas = await page
    .locator('.react-flow__node-group-area')
    .evaluateAll((els) =>
      els.map((el) => [el.getAttribute('data-id')!.replace('group:', ''), el.querySelector('[data-hue]')?.getAttribute('data-hue') ?? null] as const),
    )
  expect(areas.length).toBeGreaterThan(0)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const heads = await overview
    .locator('[data-section="parts"] [data-head]')
    .evaluateAll((els) => els.map((el) => [el.getAttribute('data-head')!, el.querySelector('[data-group-marker]')?.getAttribute('data-hue') ?? null] as const))
  for (const [id, hue] of areas) expect(heads.find(([key]) => key === id)?.[1], `the head of ${id}`).toBe(hue)
  const first = overview.locator('[data-section="parts"] [data-head]').first()
  // The marker is a tiny map: the tint of the hue under the cards, never the color that the lines of the group are drawn in.
  const [ground, tint, line] = await first.evaluate((el) => {
    const paint = (token: string) => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = `var(${token})`
      el.appendChild(probe)
      const value = getComputedStyle(probe).backgroundColor
      probe.remove()
      return value
    }
    const marker = el.querySelector('[data-group-marker]')!
    const hue = marker.getAttribute('data-hue')
    return [getComputedStyle(marker.querySelector('svg > rect')!).fill, paint(`--group-mark-tint-${hue}`), paint(`--group-line-${hue}`)]
  })
  expect(ground).toBe(tint)
  expect(ground).not.toBe(line)
  // The head itself takes no tint from the hue.
  const headColor = await first.evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor)
  expect(headColor).not.toBe(tint)
})

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
] as const) {
  test(`no part row is taller than two lines at ${width}px, whatever the summary says`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    for (const file of [WORST, EXAMPLES[1].file]) {
      await open(page, file)
      await tab(page, 'Overview').click()
      const heights = await page
        .getByTestId('overview')
        .locator('[data-row^="part:"]')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))
      expect(heights.length).toBeGreaterThan(5)
      // 8px of air above and below, and two lines of 20px.
      expect(Math.max(...heights)).toBeLessThanOrEqual(56.5)
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(36)
    }
  })
}

test('with 60 parts the group head and the left list stay at the top while the page scrolls, and no row shows above the head', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row^="part:"]').first()).toBeVisible()
  await overview.evaluate((el) => el.scrollTo({ top: el.scrollHeight / 2 }))
  await expect.poll(() => overview.evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
  const stack = await overview.evaluate((el) => {
    const top = el.getBoundingClientRect().top
    const list = el.querySelector('nav')!.getBoundingClientRect()
    const stuck = [...el.querySelectorAll('[data-section="parts"] [data-head]')]
      .map((h) => h.parentElement!.getBoundingClientRect())
      .find((b) => Math.abs(b.top - top) <= 1)
    const x = el.getBoundingClientRect().left + 232 + 300
    const rowsUnder = [2, 10, 20, 30, 38].filter((y) => document.elementsFromPoint(x, top + y)[0]?.closest('[data-row]')).length
    return { list: { top: list.top - top, height: list.height, page: el.clientHeight }, stuck: stuck ? stuck.height : undefined, rowsUnder }
  })
  // The list stays where it is.
  expect(Math.abs(stack.list.top)).toBeLessThanOrEqual(1)
  expect(Math.abs(stack.list.height - stack.list.page)).toBeLessThanOrEqual(1)
  // The head of the group at the top is stuck to it, and no row shows through it.
  expect(stack.stuck).toBeDefined()
  expect(stack.stuck!).toBeLessThanOrEqual(40.5)
  expect(stack.rowsUnder).toBe(0)
})

test('the left list lights the section in view as the page scrolls, and a click on an item jumps to its section', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row^="part:"]').first()).toBeVisible()
  await expect(lit(page)).toHaveCount(1)
  // Scrolling to the end of the page lights a later section, one at a time.
  await overview.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
  await expect.poll(async () => (await lit(page).getAttribute('data-rail')) ?? '').not.toBe('parts')
  await expect(lit(page)).toHaveCount(1)
  // A click on an item scrolls its section under the top of the page and puts focus on its heading.
  await railItem(page, 'parts').click()
  await expect(lit(page)).toHaveAttribute('data-rail', 'parts')
  await expect(overview.locator('[data-section="parts"] h2')).toBeFocused()
  // The scroll of a click is smooth, so wait until the section has come to rest.
  await expect
    .poll(() =>
      overview
        .locator('[data-section="parts"]')
        .evaluate((el) => Math.round(el.getBoundingClientRect().top - el.closest<HTMLElement>('[data-overview-page]')!.getBoundingClientRect().top)),
    )
    .toBe(24)
  // The section holds its mark through the jump, until the reader scrolls.
  for (let frame = 0; frame < 12; frame++) await nextFrame(page)
  await expect(lit(page)).toHaveAttribute('data-rail', 'parts')
})

test('a section is lit once its heading has passed the line near the top, and not before', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row^="part:"]').first()).toBeVisible()
  const place = (top: number) =>
    overview.evaluate((el, top) => {
      const h = el.querySelector('[data-section="connections"]')!.getBoundingClientRect().top - el.getBoundingClientRect().top
      el.scrollTop += h - top
    }, top)
  await place(400)
  // The mark follows the scroll a frame or two later, so the frames pass before it is read.
  for (let frame = 0; frame < 6; frame++) await nextFrame(page)
  await expect(lit(page)).toHaveAttribute('data-rail', 'parts')
  await place(60)
  // The end of the page cannot bring the heading higher, and the line moves down there, so a later section may be the lit one.
  await expect.poll(async () => await lit(page).getAttribute('data-rail')).not.toBe('parts')
})

test('when a filter takes the lit section away, the mark moves to a section that is still on the page', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // A board of one part, made from the shortener, so the page is too short to scroll.
  const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as {
    components: { id: string; group?: string }[]
    relationships: unknown[]
    items: unknown[]
    scenarios: unknown[]
    groups: { id: string }[]
  }
  board.components = board.components.slice(0, 1)
  board.relationships = []
  board.items = []
  board.scenarios = []
  board.groups = board.groups.filter((g) => g.id === board.components[0]?.group)
  const file = testInfo.outputPath('one-part.board.json')
  await writeFile(file, JSON.stringify(board))
  await open(page, file)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(lit(page)).toHaveCount(1)
  await page.keyboard.press('/')
  await page.keyboard.type('zzzz-nothing')
  await expect(overview.locator('[data-section="parts"]')).toHaveCount(0)
  // The page is too short to scroll, so only the change of the sections can move the mark.
  await expect(lit(page)).toHaveCount(1)
  const id = await lit(page).getAttribute('data-rail')
  await expect(overview.locator(`[data-section="${id}"]`)).toHaveCount(1)
})

test('a jump to a section lights only that section on the way, not each one it passes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row^="part:"]').first()).toBeVisible()
  await overview.evaluate((el) => el.scrollTo({ top: 0 }))
  await expect(lit(page)).toHaveCount(1)
  await page.evaluate(() => {
    const seen: string[] = []
    ;(window as unknown as { __seen: string[] }).__seen = seen
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target as HTMLElement
        if (el.getAttribute('aria-current')) seen.push(el.dataset['rail'] ?? '')
      }
    }).observe(document.querySelector('nav[aria-label="Overview"]')!, { attributes: true, subtree: true, attributeFilter: ['aria-current'] })
  })
  await railItem(page, 'connections').click()
  // The scroll is smooth: wait until the page has stood still for ten frames.
  await overview.evaluate(async (el) => {
    let still = 0
    let last = -1
    while (still < 10) {
      await new Promise((resolve) => requestAnimationFrame(resolve))
      still = el.scrollTop === last ? still + 1 : 0
      last = el.scrollTop
    }
  })
  expect(await page.evaluate(() => (window as unknown as { __seen: string[] }).__seen)).toEqual(['connections'])
})

test('every part of a long board is in the page, so find in page reaches it, and the rows have one Tab stop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const rows = overview.locator('[data-row^="part:"]')
  await expect(rows.first()).toBeVisible()
  expect(await rows.count()).toBe(60)
  // The last row is real text of the page, far below the fold.
  const last = (await rows.last().locator('[data-name]').first().innerText()).trim()
  expect(await page.evaluate((text) => (window as unknown as { find: (s: string) => boolean }).find(text), last)).toBe(true)
  await expect(overview.locator('[data-row][tabindex="0"]')).toHaveCount(1)
})

test('a summary takes two lines before it is cut, and its tooltip carries the whole text only once cut', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, WORST)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const summaries = overview.locator('[data-row^="part:"] [data-clamp]:not([data-name])')
  const m = await summaries.evaluateAll((els) =>
    els.map((el, index) => ({
      index,
      cut: el.scrollHeight > el.clientHeight + 1,
      height: el.clientHeight,
      line: Number.parseFloat(getComputedStyle(el).lineHeight),
    })),
  )
  const cut = m.find((s) => s.cut)
  const whole = m.find((s) => !s.cut)
  expect(cut, 'a board with long summaries cuts one').toBeDefined()
  expect(whole, 'a short summary shows whole').toBeDefined()
  for (const s of m) expect(s.height, `summary ${s.index} is at most two lines`).toBeLessThanOrEqual(s.line * 2 + 0.5)
  const tooltip = async (index: number) => {
    const el = summaries.nth(index)
    await el.hover()
    return { title: await el.getAttribute('title'), text: ((await el.textContent()) ?? '').trim() }
  }
  const long = await tooltip(cut!.index)
  expect(long.title).toBe(long.text)
  const short = await tooltip(whole!.index)
  expect(short.title).toBeNull()
})

test('back at the Overview, the scroll position returns and the row you left from has focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const row = rowOf(page, 'part:edge-dns')
  await row.scrollIntoViewIfNeeded()
  await row.dblclick()
  await expect(overview).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(overview).toBeVisible()
  await expect(rowOf(page, 'part:edge-dns')).toBeFocused()
  expect(await overview.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
  // The browser back button restores it too.
  await rowOf(page, 'part:web-form').dblclick()
  await page.goBack()
  await expect(overview).toBeVisible()
  await expect(rowOf(page, 'part:web-form')).toBeFocused()
})

test('the filter narrows the parts, / focuses it, and J and K move between rows without opening them', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await showSidebar(page)
  const overview = page.getByTestId('overview')
  // The page loads on its own script, so it is in front once its content shows.
  await expect(overview).toBeVisible()
  const filter = overview.getByRole('searchbox', { name: 'Filter' })
  await page.keyboard.press('/')
  await expect(filter).toBeFocused()
  await filter.fill('cache')
  await expect(partRow(page, /^Cache/)).toBeVisible()
  await expect(partRow(page, /^Web form/)).toHaveCount(0)
  await filter.fill('nothing like this')
  await expect(overview.getByText('Nothing matches "nothing like this".')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(filter).toHaveValue('')
  await page.keyboard.press('Escape')
  const first = rowOf(page, 'part:web-form')
  await first.focus()
  await page.keyboard.press('j')
  const second = rowOf(page, 'part:visitor-browser')
  await expect(second).toBeFocused()
  // Walking does not open a row and does not select.
  await expect(second).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Visitor browser', level: 2 })).toHaveCount(0)
  await page.keyboard.press('k')
  await expect(first).toBeFocused()
  // Space opens the row that has focus.
  await page.keyboard.press('j')
  await page.keyboard.press('Space')
  await expect(second).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Visitor browser', level: 2 })).toBeVisible()
})

test('C on a focused row opens the note field for that part on the map', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await partRow(page, /^Link store/).focus()
  await page.keyboard.press('c')
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Link store', level: 2 })).toBeVisible()
  await expect(page.locator('[data-composer]')).toBeFocused()
})

test('a group head folds its rows', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const head = overview.locator('[data-head="frontend"]')
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await head.click()
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  // The rows stay in the page, folded until found, so find in page reaches them.
  await expect(partRow(page, /^Web form/)).toHaveCount(1)
  await expect(partRow(page, /^Web form/)).toBeHidden()
  await head.click()
  await expect(partRow(page, /^Web form/)).toBeVisible()
})

test('Connections lists one row per connection, a click opens it and selects it in the sidebar, and Enter opens it on the map', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await showSidebar(page)
  const overview = page.getByTestId('overview')
  const connection = overview.locator('[data-section="connections"] [data-row^="conn:"]').first()
  const label = ((await connection.locator(':scope > [data-clamp]').last().textContent()) ?? '').trim()
  await connection.click()
  await expect(overview).toBeVisible()
  await expect(connection).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: label, level: 2 })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(overview).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: label, level: 2 })).toBeVisible()
})

test.describe('Open questions', () => {
  type Item = { id: string; kind: string; text: string; about?: string }
  const itemsOf = async (file: string) => (JSON.parse(await readFile(file, 'utf8')) as { items: Item[] }).items

  const questions = async (page: Page) => {
    await tab(page, 'Overview').click()
    await showSidebar(page)
    return page.getByTestId('overview')
  }

  test('each open item is one row with its text, and a click selects the part it is about', async ({ page }) => {
    const items = await itemsOf(SHORTENER)
    await open(page, SHORTENER)
    const overview = await questions(page)
    const table = overview.locator('[data-section="open"]')
    for (const item of items) await expect(table.getByText(item.text, { exact: true })).toBeVisible()
    await expect(table.locator('[data-row^="q:"]')).toHaveCount(items.length)
    const row = table.locator('[data-row^="q:"]').filter({ hasText: 'How are short codes made' })
    await expect(row).toContainText('Short code generator')
    await row.click()
    await expect(overview).toBeVisible()
    await expect(row).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Short code generator', level: 2 })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(overview).toHaveCount(0)
    await expect(page.locator('.react-flow__node-card[data-id="code-generator"]')).toHaveClass(/selected/)
  })

  test('an item about a connection names its two ends and selects that connection, and a board-wide item selects nothing', async ({ page }) => {
    await open(page, EXAMPLES[0].file)
    const overview = await questions(page)
    const table = overview.locator('[data-section="open"]')
    const wide = table.locator('[data-row^="q:"]').filter({ hasText: 'documentation as it was on 5 December 2026' })
    await expect(wide).toBeVisible()
    await expect(wide).toHaveCSS('cursor', 'default')
    await wide.click()
    // It opens in place and says what it is about. A board-wide item has no place on the map, so it has no map button.
    await expect(wide).toHaveAttribute('aria-expanded', 'true')
    await expect(overview.locator('[data-detail]')).toContainText('About the whole board.')
    await expect(overview.locator('[data-detail]').getByRole('button', { name: /^Open on map/ })).toHaveCount(0)
    const line = table.locator('[data-row^="q:"]').filter({ hasText: 'Tools to Your project' }).first()
    await line.click()
    await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'reads, edits, commands', level: 2 })).toBeVisible()
  })

  test('every open item is listed, with no limit, and the count equals the rows', async ({ page }, testInfo) => {
    const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as { items: Item[] }
    board.items = Array.from({ length: 8 }, (_, i) => ({
      id: `q-fold-${i}`,
      kind: 'question',
      text: `Listed question ${i + 1}.`,
      ...(i % 2 ? { about: 'web-form' } : {}),
    }))
    const file = testInfo.outputPath('many.board.json')
    await writeFile(file, JSON.stringify(board))
    await open(page, file)
    const overview = await questions(page)
    await expect(overview.locator('[data-section="open"] [data-row^="q:"]')).toHaveCount(8)
    await expect(overview.locator('[data-section="open"] h2')).toContainText('8')
    expect(await railCount(page, 'open')).toBe(8)
    await expect(overview.locator('[data-section="open"]').getByRole('button', { name: /^Show all/ })).toHaveCount(0)
  })

  test('the filter narrows the rows by their text and by what they are about', async ({ page }) => {
    await open(page, SHORTENER)
    const overview = await questions(page)
    const rows = overview.locator('[data-row^="q:"]')
    const all = await rows.count()
    await overview.getByRole('searchbox', { name: 'Filter' }).fill('Short code generator')
    const some = await rows.count()
    expect(some).toBeGreaterThan(0)
    expect(some).toBeLessThan(all)
    await overview.getByRole('searchbox', { name: 'Filter' }).fill('zzzz')
    await expect(overview.getByText('Nothing matches "zzzz".')).toBeVisible()
  })

  test('a list that was scrolled comes back with focus on the row you left from', async ({ page }, testInfo) => {
    const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as { items: Item[] }
    board.items = Array.from({ length: 8 }, (_, i) => ({ id: `q-back-${i}`, kind: 'question', text: `Returning question ${i + 1}.`, about: 'web-form' }))
    const file = testInfo.outputPath('back.board.json')
    await writeFile(file, JSON.stringify(board))
    await open(page, file)
    const overview = await questions(page)
    const sixth = overview.locator('[data-row="q:q-back-5"]')
    await sixth.focus()
    await page.keyboard.press('Enter')
    await expect(overview).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('g')
    await page.keyboard.press('o')
    await expect(overview).toBeVisible()
    await expect(sixth).toBeFocused()
    await expect(sixth).toBeInViewport()
  })

  test('a board with no open items has no section for them, and its list item is off', async ({ page }) => {
    await open(page, 'e2e/fixtures/sixteen-parts.board.json')
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(overview.locator('[data-section="open"]')).toHaveCount(0)
    await expect(railItem(page, 'open')).toBeDisabled()
    expect(await railCount(page, 'open')).toBe(0)
  })

  test('the Open questions count is the number of open items', async ({ page }) => {
    const items = await itemsOf(SHORTENER)
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    expect(await railCount(page, 'open')).toBe(items.length)
    await expect(page.getByTestId('overview').locator('[data-section="open"] h2')).toContainText(String(items.length))
  })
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

test('the Parts count is the number of rows, with the new parts the user proposed', async ({ page }) => {
  await open(page, SHORTENER)
  await page.keyboard.press('n')
  const map = (await page.locator('.react-flow').boundingBox())!
  await page.mouse.click(map.x + map.width - 200, map.y + map.height - 120)
  await page.keyboard.type('Rate limiter')
  await page.keyboard.press('Escape')
  await expect(page.locator('.react-flow__node-proposal')).toContainText('Rate limiter')
  await tab(page, 'Overview').click()
  await showSidebar(page)
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row^="part:"]')).toHaveCount(9)
  await expect(overview.locator('[data-section="parts"] h2')).toContainText('9')
  expect(await railCount(page, 'parts')).toBe(9)
  await overview.getByRole('searchbox', { name: 'Filter' }).fill('cache')
  await expect(overview.locator('[data-row^="part:"]')).toHaveCount(1)
  // The new part is in a group of its own, with the plus of the user, and a click opens it and selects it in the sidebar.
  await overview.getByRole('searchbox', { name: 'Filter' }).fill('')
  const mine = overview.locator('[data-row^="part:"][data-yours]')
  await expect(mine).toHaveCount(1)
  // It was the selection on the map, so it comes open. A click closes it, and the next one opens it and selects it in the sidebar.
  const heading = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Rate limiter', level: 2 })
  await expect(mine).toHaveAttribute('aria-expanded', 'true')
  await expect(heading).toBeVisible()
  await mine.click()
  await expect(mine).toHaveAttribute('aria-expanded', 'false')
  await mine.click()
  await expect(mine).toHaveAttribute('aria-expanded', 'true')
  await expect(heading).toBeVisible()
})

for (const file of [SHORTENER, ...EXAMPLES.map((e) => e.file)]) {
  test(`the Connections rows are the count of the list: ${file}`, async ({ page }) => {
    await open(page, file)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    const total = await railCount(page, 'connections')
    await expect(overview.locator('[data-section="connections"] h2')).toContainText(String(total))
    await showAll(page, 'connections')
    await expect(overview.locator('[data-section="connections"] [data-row^="conn:"]')).toHaveCount(total)
  })
}

test('a link the user drew shows in Connections with the mark of the user', async ({ page }) => {
  await open(page, SHORTENER)
  await pickPart(page, 'web-form')
  await page.keyboard.press('l')
  await page.getByPlaceholder('Search parts').fill('Link store')
  await page.keyboard.press('Enter')
  await page.getByLabel('Label', { exact: true }).fill('my link')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('inspector').getByRole('heading', { level: 2 })).toHaveText('my link')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await showAll(page, 'connections')
  const mine = overview.locator('[data-row^="conn:"][data-yours]')
  await expect(mine).toHaveCount(1)
  await expect(mine).toContainText('my link')
  // The mark is a glyph and a word for a screen reader, not a color.
  await expect(mine.locator('[data-lead][data-state="yours"]')).toContainText('Yours')
})

test('undo does nothing on the Overview, and the sidebar leaves the scope to the Scope section', async ({ page }) => {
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
  // The page has a Scope section of its own.
  await expect(page.getByTestId('overview').getByRole('heading', { name: 'Scope', level: 2 })).toHaveCount(1)
  await tab(page, 'Map').click()
  await expect(page.getByRole('toolbar', { name: 'Zoom' }).getByRole('button', { name: 'Undo' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText('Covers')).toBeVisible()
  // With nothing selected, the sidebar beside the Overview leaves the scope to the page, and says what it shows.
  await tab(page, 'Overview').click()
  await showSidebar(page)
  await showSidebar(page)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText('Select a row to see it here.')).toBeVisible()
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText('Covers')).toHaveCount(0)
  await expect(page.getByTestId('overview').getByRole('heading', { name: 'Scope', level: 2 })).toHaveCount(1)
})

test('after G the next key is taken: G then R keeps Select, G G O still goes to the Overview, and G then M on the map does nothing', async ({ page }) => {
  await open(page, SHORTENER)
  await page.keyboard.press('g')
  await page.keyboard.press('r')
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

test('after J moves down the list, Shift+Tab leaves from the row that has focus', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await overview.locator('[data-row="part:web-form"]').focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('j')
  const here = await page.evaluate(() => document.activeElement?.getAttribute('data-row'))
  expect(here).not.toBe('part:web-form')
  await expect(overview.locator(`[data-row="${here}"]`)).toHaveAttribute('tabindex', '0')
  await expect(overview.locator('[data-row="part:web-form"]')).toHaveAttribute('tabindex', '-1')
  await page.keyboard.press('Shift+Tab')
  await expect(page.locator('[data-head]').first()).not.toBeFocused()
  const after = await page.evaluate(() => document.activeElement?.getAttribute('data-row') ?? document.activeElement?.getAttribute('data-head'))
  expect(after).not.toBe('part:web-form')
})

test('the revision banner shows on the map, stays away from the Overview, and comes back with the newest revision', async ({ page }, testInfo) => {
  const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as { revision: number; components: { summary: string }[] }
  const revise = async (revision: number) => {
    const next = structuredClone(board)
    next.revision = revision
    next.components[0]!.summary = `Changed in revision ${revision}`
    const path = testInfo.outputPath(`revision-${revision}.board.json`)
    await writeFile(path, JSON.stringify(next))
    await writeStandInFile(page, 'board.json', await readFile(path, 'utf8'))
  }
  await openStandInFolder(page, SHORTENER)
  await revise(2)
  const banner = page.getByRole('status', { name: 'Revision update' })
  await expect(banner).toContainText('Revision 2: 1 changed part.')
  await tab(page, 'Overview').click()
  await expect(banner).toBeHidden()
  await expect(page.getByTestId('overview').getByRole('button', { name: /changed in revision 2/i })).toBeVisible()
  await revise(3)
  await expect(page.getByTestId('overview').getByRole('button', { name: /changed in revision 3/i })).toBeVisible()
  await expect(banner).toHaveCount(0)
  await tab(page, 'Map').click()
  await expect(banner).toContainText('Revision 3: 1 changed part.')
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
  // The Overview plays it from its own Start here; the sidebar beside it leaves that list to the page.
  await page
    .getByTestId('overview')
    .getByRole('region', { name: 'Start here' })
    .getByRole('button', { name: /^A tour/ })
    .click()
  await expect(page.getByRole('region', { name: 'Walkthrough: A tour' })).toBeVisible()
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

test('a part opened from the Overview is spotlit: the lines that do not touch it step back', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await page.getByTestId('overview').locator('[data-row="part:redirect-handler"]').dblclick()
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

test('with sixty parts, Connections lists every row after Show all, and a row is never taller than two lines', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const total = await railCount(page, 'connections')
  await railItem(page, 'connections').click()
  await showAll(page, 'connections')
  const rows = overview.locator('[data-section="connections"] [data-row^="conn:"]')
  await expect(rows).toHaveCount(total)
  await rows.last().scrollIntoViewIfNeeded()
  const tallest = await rows.evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().height)))
  expect(tallest).toBeLessThanOrEqual(56.5)
})

test.describe('the Overview page layout', () => {
  test('at 1440x900 the list stands at the left of one column, and the sidebar is beside them', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
    const [pageBox, listBox, titleBox] = await Promise.all([
      overview.boundingBox(),
      rail(page).boundingBox(),
      overview.getByRole('heading', { level: 1 }).boundingBox(),
    ])
    expect(Math.abs(listBox!.width - 232)).toBeLessThanOrEqual(1)
    expect(Math.abs(listBox!.x - pageBox!.x)).toBeLessThanOrEqual(1)
    expect(titleBox!.x).toBeGreaterThanOrEqual(listBox!.x + listBox!.width)
    expect(pageBox!.width).toBeGreaterThan(1000)
  })

  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
  ] as const) {
    test(`at ${width}x${height} the title, Needs you, Parts, Connections and Yours follow each other`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await openStates(page)
      if ((await page.getByTestId('overview').count()) === 0) await tab(page, 'Overview').click()
      const overview = page.getByTestId('overview')
      const top = async (sel: string) => (await overview.locator(sel).first().boundingBox())!.y
      const order = [await top('h1'), await top('[data-needs]'), await top('[data-section="parts"]'), await top('[data-section="connections"]')]
      for (let i = 1; i < order.length; i++) expect(order[i - 1]!).toBeLessThan(order[i]!)
    })
  }

  test('Needs you is a plain section: each line has its action word, and nothing on the page is a raised block', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStates(page)
    if ((await page.getByTestId('overview').count()) === 0) await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    const needs = overview.locator('[data-needs]')
    await expect(needs.getByRole('heading', { name: 'Needs you', level: 2 })).toBeVisible()
    const lines = needs.locator('[data-need]')
    expect(await lines.count()).toBeGreaterThan(0)
    await expect(overview.locator('[data-raised]')).toHaveCount(0)
    // Every Needs you row ends with a quiet trailing arrow at rest, and undecided uses Lightbulb rather than unsent's dashed circle.
    for (const row of await lines.all()) {
      await expect(row.locator('svg.lucide-arrow-right')).toBeVisible()
    }
    const undecided = needs.locator('[data-need="undecided"]')
    if ((await undecided.count()) > 0) {
      await expect(undecided.locator('svg.lucide-lightbulb')).toBeVisible()
      await expect(undecided.locator('svg.lucide-circle-dashed')).toHaveCount(0)
    }
    await expect(needs.locator('[data-need="unsent"] svg[data-state="unsent"]')).toBeVisible()
    // The words and the title stand on one edge.
    const [heading, title] = await Promise.all([
      needs.getByRole('heading', { level: 2 }).boundingBox(),
      overview.getByRole('heading', { level: 1 }).boundingBox(),
    ])
    expect(Math.abs(heading!.x - title!.x)).toBeLessThanOrEqual(1)
    // "Send to agent" is the end word of the not-sent line, and it opens the Send popover.
    await needs.locator('[data-need="unsent"]').click()
    await expect(page.getByRole('dialog', { name: 'Send to agent' })).toBeVisible()
  })

  test('the footer names the revision and the last send, and the undecided line of Needs you narrows the parts', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    await expect(overview.getByText(/^Revision 1, not sent yet/)).toBeVisible()
    const undecided = overview.locator('[data-need="undecided"]')
    await expect(undecided).toBeVisible()
    await undecided.click()
    await expect(overview.locator('[data-row^="part:"]')).toHaveCount(6)
    await expect(overview.locator('[data-section="parts"] h2')).toContainText('6 of')
    // The same line shows all again, and so does the link at the section.
    await expect(undecided).toContainText('Show all')
    await overview.locator('[data-section="parts"] h2').getByRole('button', { name: 'Show all' }).click()
    await expect(overview.locator('[data-row^="part:"]')).toHaveCount(8)
  })

  test('on worst-text nothing overflows the page sideways', async ({ page }) => {
    for (const [width, height] of [
      [1440, 900],
      [1024, 768],
    ] as const) {
      await page.setViewportSize({ width, height })
      await open(page, WORST)
      if ((await page.getByTestId('overview').count()) === 0) await tab(page, 'Overview').click()
      const overview = page.getByTestId('overview')
      const overflow = await overview.evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(overflow, `worst-text horizontal overflow at ${width}px`).toBeLessThanOrEqual(1)
    }
  })

  for (const example of EXAMPLES) {
    test(`the goal is at most 720px wide, and Show more opens the whole of it, on ${example.name}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, example.file)
      await tab(page, 'Overview').click()
      const overview = page.getByTestId('overview')
      for (const [width, height] of [
        [1440, 900],
        [1024, 768],
      ] as const) {
        await page.setViewportSize({ width, height })
        const measure = await overview
          .locator('[data-about] p')
          .first()
          .evaluate((el) => el.getBoundingClientRect().width)
        expect(measure, `width of the goal at ${width}`).toBeLessThanOrEqual(720)
      }
      const more = overview.locator('[data-about]').getByRole('button', { name: 'Show more' })
      if ((await more.count()) > 0) {
        const moreStyle = await more.evaluate((el) => {
          const probe = document.createElement('span')
          probe.style.color = 'var(--fg)'
          document.body.appendChild(probe)
          const fg = getComputedStyle(probe).color
          probe.remove()
          const s = getComputedStyle(el)
          return { color: s.color, fg, decoration: s.textDecorationLine }
        })
        expect(moreStyle.color).toBe(moreStyle.fg)
        expect(moreStyle.decoration).toBe('underline')
        await more.click()
        await expect(overview.locator('[data-about]').getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true')
      }
    })
  }

  test('the signals of a part row stand in fixed columns, and a name that is long is whole in two lines at most', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, EXAMPLES[0].file)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    const rows = overview.locator('[data-row^="part:"]')
    await expect(rows.first()).toBeVisible()
    const m = await rows.evaluateAll((els) =>
      els.map((row) => {
        const left = (sel: string) => row.querySelector(sel)?.getBoundingClientRect().left
        return {
          id: row.getAttribute('data-row')!,
          name: left('[data-name]'),
          lesson: left('[data-signal="lesson"]'),
          open: left('[data-signal="open"]'),
          yours: left('[data-signal="yours"]'),
        }
      }),
    )
    for (const key of ['name', 'lesson', 'open'] as const) {
      const xs = m.map((r) => r[key]).filter((x): x is number => x !== undefined)
      expect(xs.length, `rows have the ${key} column`).toBeGreaterThan(0)
      expect(new Set(xs.map(Math.round)).size, `the ${key} column is one column`).toBe(1)
    }
    // The lesson signal has its glyph and its words, on a part that has a lesson.
    await expect(rowOf(page, 'part:permission-check').locator('[data-signal="lesson"]')).toHaveAttribute('title', 'Has a lesson')
    for (const id of ['your-files', 'context-window']) {
      const lines = await rowOf(page, `part:${id}`)
        .locator('[data-name]')
        .first()
        .evaluate((el) => Math.round(el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight)))
      expect(lines, `${id} name is at most two lines`).toBeLessThanOrEqual(2)
    }
  })

  test('a clean board has zero raised blocks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    await expect(page.getByTestId('overview').locator('[data-raised]')).toHaveCount(0)
  })
})
