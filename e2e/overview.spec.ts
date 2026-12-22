import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { fitBoard, nextFrame, open, openStandInFolder, settleMap, showSidebar, viewport, writeStandInFile, zoomOf } from './helpers.ts'
import { openStates } from './states.ts'
import type { Locator, Page } from '@playwright/test'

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
const BOARDS = ['e2e/fixtures/sixty-parts.board.json', REFUND, SHORTENER, ...EXAMPLES.map((e) => e.file)]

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
  // O alone is not the circle tool on this page, and the map did not change tool.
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
  await expect(banner).toContainText('1 change')
  await tab(page, 'Overview').click()
  await expect(banner).toBeHidden()
  await view(page, 'On this board').click()
  await expect(page.getByTestId('overview').getByText(/Revision 2/)).toBeVisible()
  await revise(3)
  await expect(page.getByTestId('overview').getByText(/Revision 3/)).toBeVisible()
  await expect(banner).toHaveCount(0)
  await tab(page, 'Map').click()
  await expect(banner).toContainText('1 change')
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

test('the list holds five views in order with their counts, and 1 to 5 pick them', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const buttons = page.getByTestId('overview').getByRole('navigation', { name: 'Overview' }).getByRole('button')
  await expect(buttons).toHaveCount(5)
  const names = ['Goal', 'On this board', 'Walkthroughs', 'Open items', 'References']
  for (const [i, name] of names.entries()) await expect(buttons.nth(i)).toContainText(name)
  await expect(buttons.nth(0)).toHaveAttribute('aria-current', 'page')
  for (const [i, name] of names.entries()) {
    await page.keyboard.press(String(i + 1))
    await expect(view(page, name)).toHaveAttribute('aria-current', 'page')
  }
})

test('the Goal view has a title, the goal and the map box, and no Waiting line when nothing waits', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(overview.locator('[data-waiting]')).toHaveCount(0)
  await expect(overview.locator('[data-overview-map]')).toHaveCount(1)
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

test('the References view counts distinct references', async ({ page }) => {
  await open(page, EXAMPLES[1].file)
  await goTo(page, 'References')
  const overview = page.getByTestId('overview')
  const total = await count(page, 'References')
  expect(total).toBeGreaterThan(0)
  await expect(overview.locator('[data-ref]')).toHaveCount(total)
  expect(await overview.locator('[data-ref] code').count()).toBeGreaterThan(0)
})

test('a count in the panel opens its view and brings the entry into focus', async ({ page }) => {
  await open(page, EXAMPLES[0].file)
  await page.locator('.react-flow__node-card').first().click()
  const link = page.locator('[data-overview-count]').first()
  await expect(link).toBeVisible()
  const kind = await link.getAttribute('data-overview-count')
  await link.click()
  await expect(view(page, kind === 'open' ? 'Open items' : 'References')).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('overview').locator('[data-about-link]:focus')).toHaveCount(1)
})

test('a long view scrolls inside its column and the list stays', async ({ page }) => {
  await page.setViewportSize({ width: 1211, height: 800 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await goTo(page, 'Open items')
  const nav = page.getByTestId('overview').getByRole('navigation', { name: 'Overview' })
  const before = (await nav.boundingBox())!
  await page
    .getByTestId('overview')
    .locator('[data-overview-column]')
    .evaluate((el) => el.scrollTo(0, 9999))
  expect((await nav.boundingBox())!.y).toBe(before.y)
})

const MAP_BOARDS = [...BOARDS, 'e2e/fixtures/one-part.board.json', 'e2e/fixtures/worst-text.board.json']

/** Every card and group block that the map draws, in the pixels of the window. */
const drawn = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node')]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
  )

for (const file of MAP_BOARDS) {
  for (const [width, height] of [
    [1211, 800],
    [1440, 900],
    [1750, 900],
    [2200, 1000],
    [720, 450],
  ] as const) {
    test(`the map of the Goal view starts at the left edge of the list, well below it, and shows the whole board: ${file} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await open(page, file)
      await tab(page, 'Overview').click()
      await settleMap(page, 250, 3000)
      const list = (await page.getByTestId('overview').getByRole('navigation', { name: 'Overview' }).boundingBox())!
      const box = (await page.getByTestId('overview').locator('[data-overview-map]').boundingBox())!
      expect(Math.abs(box.x - list.x)).toBeLessThanOrEqual(1)
      // The box spans the whole frame: it ends as far from the page's right edge (its scrollbar left out) as the list starts from its left.
      const pageBox = await page.getByTestId('overview').evaluate((el) => ({ left: el.getBoundingClientRect().left, inner: el.clientWidth }))
      expect(Math.abs(pageBox.left + pageBox.inner - (box.x + box.width) - (list.x - pageBox.left))).toBeLessThanOrEqual(1)
      expect(box.y).toBeGreaterThanOrEqual(list.y + list.height + 31)
      const nodes = await drawn(page)
      expect(nodes.length).toBeGreaterThan(0)
      expect(Math.abs(Math.min(...nodes.map((n) => n.left)) - list.x)).toBeLessThanOrEqual(1)
      expect(Math.min(...nodes.map((n) => n.top))).toBeGreaterThanOrEqual(list.y + list.height + 31)
      for (const n of nodes) {
        expect(n.left).toBeGreaterThanOrEqual(box.x - 1)
        expect(n.top).toBeGreaterThanOrEqual(box.y - 1)
        expect(n.right).toBeLessThanOrEqual(box.x + box.width + 1)
        expect(n.bottom).toBeLessThanOrEqual(box.y + box.height + 1)
      }
    })
  }
}

/** A copy of a real project, kept outside the repository: its cases run where the copy is. */
const NORDET = '/Users/snitil/Documents/GitHub/anatomy/scratch/run/improve/nordet-copy-7/.anatomy/'
interface WideCase {
  name: string
  file: string
  /** The files of a project folder, when the case is one. */
  files?: string[]
}
const WIDE_CASES: WideCase[] = [
  ...MAP_BOARDS.map((file) => ({ name: file, file })),
  { name: 'e2e/fixtures/forty-parts.board.json', file: 'e2e/fixtures/forty-parts.board.json' },
  ...(existsSync(NORDET) ? [{ name: 'a copy of a real project', file: NORDET, files: ['board.json', 'layer.json', 'feedback.json'] }] : []),
]

/** Opens a case, on the stand-in folder with all its files when it has some, and goes to the Overview. */
async function openCase(page: Page, c: WideCase) {
  if (c.files) {
    const files: Record<string, { text: string; lastModified: number }> = {}
    for (const f of c.files) files[f] = { text: await readFile(c.file + f, 'utf8'), lastModified: 1 }
    await page.addInitScript(
      ([key, body]) => {
        if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify({ name: 'project', files: body, remembered: false }))
      },
      ['anatomy:test-folder', files] as const,
    )
    await page.goto('/')
    await expect(page.locator('.react-flow__node').first()).toBeVisible()
  } else await open(page, c.file)
  await tab(page, 'Overview').click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await settleMap(page, 400, 4000)
}

for (const c of WIDE_CASES) {
  for (const [width, height] of [
    [1211, 800],
    [1440, 900],
  ] as const) {
    test(`the map of the Goal view fills the width of the frame and the page scrolls: ${c.name} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await openCase(page, c)
      const list = (await page.getByTestId('overview').getByRole('navigation', { name: 'Overview' }).boundingBox())!
      const box = (await page.getByTestId('overview').locator('[data-overview-map]').boundingBox())!
      const nodes = await drawn(page)
      const left = Math.min(...nodes.map((n) => n.left))
      const right = Math.max(...nodes.map((n) => n.right))
      const zoom = await zoomOf(page)
      // The zoom is the one that fits the width, or 100% for a board narrower than the box.
      // A far view draws labels past the parts, so the fit counts them: allow that margin.
      expect(zoom).toBeGreaterThanOrEqual(Math.min(1, box.width / ((right - left) / zoom)) * 0.97)
      expect(Math.abs(left - list.x)).toBeLessThanOrEqual(1)
      if (zoom < 0.995) expect(Math.abs(right - (box.x + box.width))).toBeLessThanOrEqual(box.width * 0.04)
      expect(Math.min(...nodes.map((n) => n.top))).toBeGreaterThanOrEqual(list.y + list.height + 31)
      // The whole board is in the box, and the box is as tall as the board needs.
      for (const n of nodes) {
        expect(n.right).toBeLessThanOrEqual(box.x + box.width + 1)
        expect(n.bottom).toBeLessThanOrEqual(box.y + box.height + 1)
      }
      // A group name with no room at its smallest size ends in an ellipsis, and then it can be read whole on hover.
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('[data-group-name]')]
          .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.getBoundingClientRect().width > 0 && el.title !== el.textContent)
          .map((el) => el.textContent),
      )
      expect(cut).toEqual([])
    })
  }
}

test('the wheel scrolls the Overview page over its map until the map is clicked', async ({ page }) => {
  await page.setViewportSize({ width: 1211, height: 800 })
  await openCase(page, WIDE_CASES.find((x) => x.files) ?? { name: 'forty-parts', file: 'e2e/fixtures/forty-parts.board.json' })
  const pageBox = page.locator('[data-overview-page]')
  expect(await pageBox.evaluate((el) => el.scrollHeight > el.clientHeight + 1)).toBe(true)
  const at = (await page.locator('[data-overview-map]').boundingBox())!
  await page.mouse.move(at.x + at.width / 2, at.y + 100)
  const zoom = await zoomOf(page)
  await page.mouse.wheel(0, 240)
  await expect.poll(() => pageBox.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
  expect(await zoomOf(page)).toBe(zoom)
  // A click on the map gives it the wheel.
  await pageBox.evaluate((el) => el.scrollTo(0, 0))
  const spot = (await page.locator('[data-overview-map]').boundingBox())!
  await page.mouse.click(spot.x + spot.width - 6, spot.y + 12)
  await page.mouse.move(spot.x + spot.width / 2, spot.y + 100)
  await page.mouse.wheel(0, -240)
  await expect.poll(() => zoomOf(page)).not.toBe(zoom)
  expect(await pageBox.evaluate((el) => el.scrollTop)).toBe(0)
})

test('the open walkthrough lies inside the scroller, its words stay in the column, and the scroller reaches the bottom', async ({ page }) => {
  for (const [width, height] of [
    [1211, 800],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await open(page, REFUND)
    await goTo(page, 'Walkthroughs')
    const overview = page.getByTestId('overview')
    const column = overview.locator('[data-overview-column]')
    const row = column.locator('li').first()
    const toggle = row.locator('button[aria-expanded]')
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
    const outer = (await column.boundingBox())!
    const inner = (await row.boundingBox())!
    expect(inner.x).toBeGreaterThanOrEqual(outer.x - 0.5)
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 0.5)
    const heading = (await column.getByRole('heading', { level: 2 }).boundingBox())!
    expect(Math.abs(heading.x - outer.x - 12)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(outer.y + outer.height - height)).toBeLessThanOrEqual(1)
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

test('the map of the Overview fits again when the window changes size', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, EXAMPLES[0].file)
  await tab(page, 'Overview').click()
  await settleMap(page, 250, 3000)
  await page.setViewportSize({ width: 1211, height: 800 })
  await settleMap(page, 400, 4000)
  const list = (await page.getByTestId('overview').getByRole('navigation', { name: 'Overview' }).boundingBox())!
  const box = (await page.getByTestId('overview').locator('[data-overview-map]').boundingBox())!
  const nodes = await drawn(page)
  expect(Math.abs(Math.min(...nodes.map((n) => n.left)) - list.x)).toBeLessThanOrEqual(1)
  expect(Math.max(...nodes.map((n) => n.right))).toBeLessThanOrEqual(box.x + box.width + 1)
  expect(Math.max(...nodes.map((n) => n.bottom))).toBeLessThanOrEqual(box.y + box.height + 1)
})

test('only the zoom buttons of the map show on the Overview', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await settleMap(page, 250, 3000)
  const zoom = page.getByRole('toolbar', { name: 'Zoom' })
  await expect(zoom.getByRole('button', { name: 'Zoom in' })).toBeVisible()
  await expect(zoom.getByRole('button', { name: 'Undo' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Select' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Tidy layout/ })).toHaveCount(0)
  await expect(page.getByRole('note')).toHaveCount(0)
})

test('the map comes back from the Overview as it was left', async ({ page }) => {
  await open(page, EXAMPLES[0].file)
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await settleMap(page, 400, 4000)
  const before = await viewport(page)
  await tab(page, 'Overview').click()
  await settleMap(page, 400, 4000)
  expect(await viewport(page)).not.toBe(before)
  await tab(page, 'Map').click()
  await settleMap(page, 600, 4000)
  expect(await viewport(page)).toBe(before)
})

test('a card picked on the map of the Overview is open on the Map', async ({ page }) => {
  await page.setViewportSize({ width: 1750, height: 900 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await settleMap(page, 250, 3000)
  await page.locator('.react-flow__node-card').first().click()
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await expect(tab(page, 'Map')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('.react-flow__node-card.selected')).toHaveCount(1)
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
