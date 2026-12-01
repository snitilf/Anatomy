import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { nextFrame, open, pickPart, settleMap, viewport } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'
import type { Locator, Page } from '@playwright/test'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const WORST = 'e2e/fixtures/worst-text.board.json'
const EXAMPLES = [
  { name: 'Claude Code', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'Anatomy', file: 'src/examples/anatomy.board.json' },
  { name: 'How an LLM works', file: 'src/examples/how-an-llm-works.board.json' },
] as const

async function openStates(page: Page) {
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('[data-detail]')).toBeAttached()
}

const tab = (page: Page, name: 'Map' | 'Overview') => page.getByRole('tab', { name })

test('a board opens on the map, and the tabs switch the view and the address', async ({ page }) => {
  await open(page, SHORTENER)
  await expect(tab(page, 'Map')).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await tab(page, 'Overview').click()
  await expect(page.getByTestId('overview')).toBeVisible()
  expect(new URL(page.url()).hash).toBe('#overview')
  // The sidebar and its toggle are the same on the Overview.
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
  await page.getByLabel('Board file').setInputFiles(SHORTENER)
  await expect(page.getByTestId('overview')).toBeVisible()
})

test('a click on a part row selects it in the sidebar and keeps the Overview, and a double click opens it on the map', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  const row = overview.getByRole('option', { name: /^Redirect handler/ })
  await row.click()
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await expect(overview).toBeVisible()
  await expect(sidebar.getByRole('heading', { name: 'Redirect handler', level: 2 })).toBeVisible()
  await row.dblclick()
  await expect(overview).toHaveCount(0)
  await expect(tab(page, 'Map')).toHaveAttribute('aria-selected', 'true')
  await expect(sidebar.getByRole('heading', { name: 'Redirect handler', level: 2 })).toBeVisible()
  await expect(page.locator('.react-flow__node-card[data-id="redirect-handler"]')).toHaveClass(/selected/)
  // The map is framed on the part: its card is on screen.
  const box = await page.locator('.react-flow__node-card[data-id="redirect-handler"]').boundingBox()
  const map = (await page.locator('.react-flow').boundingBox())!
  expect(box!.x).toBeGreaterThan(map.x)
  expect(box!.x + box!.width).toBeLessThan(map.x + map.width)
})

test('Enter on a row opens the map with that part selected', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await overview.getByRole('option', { name: /^Redirect handler/ }).focus()
  await page.keyboard.press('Enter')
  await expect(overview).toHaveCount(0)
  await expect(page.locator('.react-flow__node-card[data-id="redirect-handler"]')).toHaveClass(/selected/)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Redirect handler', level: 2 })).toBeVisible()
})

test('one filter narrows the three tabs, and each tab counts the rows it shows', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const count = async (name: RegExp) => Number(((await overview.getByRole('tab', { name }).innerText()) ?? '').match(/(\d+)\s*$/)?.[1])
  const connections = await count(/^Connections/)
  expect(connections).toBeGreaterThan(0)
  await page.keyboard.press('/')
  await page.keyboard.type('zzzz-nothing')
  expect(await count(/^Parts/)).toBe(0)
  expect(await count(/^Connections/)).toBe(0)
  expect(await count(/^Questions/)).toBe(0)
  await overview.getByRole('tab', { name: /^Connections/ }).click()
  await expect(overview.getByRole('searchbox')).toHaveValue('zzzz-nothing')
  await expect(overview.getByText('No connections match "zzzz-nothing".')).toBeVisible()
  await overview.getByRole('tab', { name: /^Questions/ }).click()
  await expect(overview.getByText('No questions match "zzzz-nothing".')).toBeVisible()
  await overview.getByRole('searchbox').fill('')
  expect(await count(/^Connections/)).toBe(connections)
})

test('1, 2 and 3 switch the tabs, and Escape clears the selection', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const selected = (name: RegExp) => expect(overview.getByRole('tab', { name })).toHaveAttribute('aria-selected', 'true')
  await overview.getByRole('option', { name: /^Redirect handler/ }).click()
  await page.keyboard.press('2')
  await selected(/^Connections/)
  await expect(overview.locator('[data-table="connections"]')).toBeVisible()
  await page.keyboard.press('3')
  await selected(/^Questions/)
  await expect(overview.locator('[data-table="questions"]')).toBeVisible()
  await page.keyboard.press('1')
  await selected(/^Parts/)
  const row = overview.getByRole('option', { name: /^Redirect handler/ })
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Escape')
  await expect(row).toHaveAttribute('aria-selected', 'false')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { level: 2, name: /Redirect handler/ })).toHaveCount(0)
  // A digit typed into the filter stays in the filter.
  await page.keyboard.press('/')
  await page.keyboard.type('2')
  await selected(/^Parts/)
  await expect(overview.getByRole('searchbox', { name: 'Filter parts' })).toHaveValue('2')
})

test('the swatch of a group has its hue, and its bar has the hue of the area on the map', async ({ page }) => {
  await open(page, EXAMPLES[0].file)
  const areas = await page
    .locator('.react-flow__node-group-area')
    .evaluateAll((els) =>
      els.map((el) => [el.getAttribute('data-id')!.replace('group:', ''), el.querySelector('[data-hue]')?.getAttribute('data-hue') ?? null] as const),
    )
  expect(areas.length).toBeGreaterThan(0)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const bars = await overview
    .locator('[data-head]')
    .evaluateAll((els) => els.map((el) => [el.getAttribute('data-head')!, el.parentElement!.getAttribute('data-hue')] as const))
  for (const [id, hue] of areas) expect(bars.find(([key]) => key === id)?.[1], `the bar of ${id}`).toBe(hue)
  const first = overview.locator('[data-head]').first().locator('xpath=..')
  const [swatch, token] = await first.evaluate((el) => {
    const swatchEl = el.querySelector('span[aria-hidden="true"]')!
    const probe = document.createElement('span')
    probe.style.backgroundColor = 'var(--group-line-1)'
    document.body.appendChild(probe)
    const expected = getComputedStyle(probe).backgroundColor
    probe.remove()
    return [getComputedStyle(swatchEl).backgroundColor, expected]
  })
  expect(swatch).toBe(token)
  // The bar itself is a neutral step: it takes no tint from the hue.
  const barColor = await first.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(barColor).not.toBe(token)
})

for (const [width, height] of [
  [1440, 900],
  [1024, 768],
] as const) {
  test(`no row is taller than 37px at ${width}px, whatever the summary says`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    for (const file of [WORST, EXAMPLES[1].file]) {
      await open(page, file)
      await tab(page, 'Overview').click()
      const heights = await page
        .getByTestId('overview')
        .locator('[data-row^="part:"]')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))
      expect(heights.length).toBeGreaterThan(5)
      expect(Math.max(...heights)).toBeLessThanOrEqual(37)
    }
  })
}

test('with 60 parts the tab bar, the column header and the group bar stay at the top, and no row shows above them', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row^="part:"]').first()).toBeVisible()
  await overview.evaluate((el) => el.scrollTo({ top: el.scrollHeight / 2 }))
  await expect.poll(() => overview.evaluate((el) => el.scrollTop)).toBeGreaterThan(300)
  const stack = await overview.evaluate((el) => {
    const top = el.getBoundingClientRect().top
    const at = (selector: string) => {
      const box = el.querySelector(selector)!.getBoundingClientRect()
      return { top: box.top - top, bottom: box.bottom - top }
    }
    // The bar that is stuck sits right under the column header.
    const bar = [...el.querySelectorAll('[data-head]')].map((h) => h.parentElement!.getBoundingClientRect()).find((b) => Math.abs(b.top - top - 72) <= 1)
    // Whatever is under each point of the stack is not a row.
    const x = el.getBoundingClientRect().left + 400
    const rowsUnder = [4, 20, 43, 50, 70, 80, 100].filter((y) => document.elementsFromPoint(x, top + y)[0]?.closest('[data-row]')).length
    return {
      tabs: at('[role="tablist"]'),
      header: at('[data-column-header]'),
      bar: bar ? { top: bar.top - top, bottom: bar.bottom - top } : undefined,
      rowsUnder,
    }
  })
  expect(stack.tabs.bottom).toBeLessThanOrEqual(46)
  expect(Math.abs(stack.header.top - 44)).toBeLessThanOrEqual(1)
  expect(Math.abs(stack.header.bottom - 72)).toBeLessThanOrEqual(1)
  expect(stack.bar).toBeDefined()
  expect(Math.abs(stack.bar!.top - 72)).toBeLessThanOrEqual(1)
  expect(Math.abs(stack.bar!.bottom - 104)).toBeLessThanOrEqual(1)
  expect(stack.rowsUnder).toBe(0)
})

test('a summary takes one line before it is cut, and the row tooltip adds its full text only once cut', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, WORST)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const m = await overview.locator('[data-part-summary]').evaluateAll((els) =>
    els.map((el) => ({
      id: el.closest('[data-row]')!.getAttribute('data-row')!,
      cut: el.scrollWidth > el.clientWidth,
      height: el.clientHeight,
      line: Number.parseFloat(getComputedStyle(el).lineHeight),
    })),
  )
  const cut = m.find((s) => s.cut)
  const whole = m.find((s) => !s.cut)
  expect(cut, 'a board with long summaries cuts one').toBeDefined()
  expect(whole, 'a short summary shows whole').toBeDefined()
  for (const s of m) expect(s.height, `${s.id} is one line`).toBeLessThanOrEqual(s.line + 0.5)
  const tooltip = async (id: string) => {
    const row = overview.locator(`[data-row="${id}"]`)
    await row.hover()
    const [title, label, summary] = await Promise.all([
      row.getAttribute('title'),
      row.locator('[data-part-title]').textContent(),
      row.locator('[data-part-summary]').textContent(),
    ])
    return { title: title ?? '', label: label!, summary: summary! }
  }
  // The row's own tooltip is the name with its counts; a cut summary adds its whole text under it.
  const long = await tooltip('part:long-nospace')
  expect(long.title).toBe(`${long.label} (0 in, 1 out)\n${long.summary}`)
  const short = await tooltip('part:minimal')
  expect(short.title).toBe(`${short.label} (0 in, 1 out)`)
})

test('back at the Overview, the scroll position returns and the row you left from has focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 600 })
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const row = overview.getByRole('option', { name: /^Domain and routing/ })
  await row.scrollIntoViewIfNeeded()
  await row.dblclick()
  await expect(overview).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(overview).toBeVisible()
  await expect(overview.getByRole('option', { name: /^Domain and routing/ })).toBeFocused()
  expect(await overview.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
  // The browser back button restores it too.
  await overview.getByRole('option', { name: /^Web form/ }).dblclick()
  await page.goBack()
  await expect(overview).toBeVisible()
  await expect(overview.getByRole('option', { name: /^Web form/ })).toBeFocused()
})

test('the filter narrows the parts, / focuses it, and J and K move between rows and select them', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  // The page loads on its own script, so it is in front once its content shows.
  await expect(overview).toBeVisible()
  const filter = overview.getByRole('searchbox', { name: 'Filter parts' })
  await page.keyboard.press('/')
  await expect(filter).toBeFocused()
  await filter.fill('cache')
  await expect(overview.getByRole('option', { name: /^Cache/ })).toBeVisible()
  await expect(overview.getByRole('option', { name: /^Web form/ })).toHaveCount(0)
  await filter.fill('nothing like this')
  await expect(overview.getByText('No parts match')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(filter).toHaveValue('')
  await page.keyboard.press('Escape')
  const first = overview.getByRole('option', { name: /^Web form/ })
  await first.focus()
  await page.keyboard.press('j')
  const second = overview.getByRole('option', { name: /^Visitor browser/ })
  await expect(second).toBeFocused()
  await expect(second).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Visitor browser', level: 2 })).toBeVisible()
  await page.keyboard.press('k')
  await expect(first).toBeFocused()
  await expect(first).toHaveAttribute('aria-selected', 'true')
})

test('C on a focused row opens the note field for that part on the map', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  await page
    .getByTestId('overview')
    .getByRole('option', { name: /^Link store/ })
    .focus()
  await page.keyboard.press('c')
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Link store', level: 2 })).toBeVisible()
  await expect(page.locator('[data-composer]')).toBeFocused()
})

test('a group bar collapses its rows', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const bar = overview.locator('[data-head="frontend"]')
  await expect(bar).toHaveAttribute('aria-expanded', 'true')
  await bar.click()
  await expect(bar).toHaveAttribute('aria-expanded', 'false')
  await expect(overview.getByRole('option', { name: /^Web form/ })).toHaveCount(0)
  await bar.click()
  await expect(overview.getByRole('option', { name: /^Web form/ })).toBeVisible()
})

test('Connections lists one row per connection, a click shows it in the sidebar, and Enter opens it on the map', async ({ page }) => {
  await open(page, SHORTENER)
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  await overview.getByRole('tab', { name: /^Connections/ }).click()
  const connection = overview.locator('[data-row^="conn:"]').first()
  const label = (await connection.locator(':scope > span').nth(2).textContent())!
  await connection.click()
  await expect(overview).toBeVisible()
  await expect(connection).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: label, level: 2 })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(overview).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: label, level: 2 })).toBeVisible()
})

test.describe('Open questions', () => {
  type Item = { id: string; kind: string; text: string; about?: string }
  const itemsOf = async (file: string) => (JSON.parse(await readFile(file, 'utf8')) as { items: Item[] }).items

  const questionsTab = async (page: Page) => {
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    await overview.getByRole('tab', { name: /^Questions/ }).click()
    return overview
  }

  test('each open item is one row with its text, and a click selects the part it is about', async ({ page }) => {
    const items = await itemsOf(SHORTENER)
    await open(page, SHORTENER)
    const overview = await questionsTab(page)
    const table = overview.locator('[data-table="questions"]')
    for (const item of items) await expect(table.getByText(item.text, { exact: true })).toBeVisible()
    await expect(table.locator('[data-row^="question:"]')).toHaveCount(items.length)
    const row = table.getByRole('option').filter({ hasText: 'How are short codes made' })
    await expect(row).toContainText('Short code generator')
    await row.click()
    await expect(overview).toBeVisible()
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Short code generator', level: 2 })).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(overview).toHaveCount(0)
    await expect(page.locator('.react-flow__node-card[data-id="code-generator"]')).toHaveClass(/selected/)
  })

  test('an item about a connection names its two ends and selects that connection, and a board-wide item selects nothing', async ({ page }) => {
    await open(page, EXAMPLES[0].file)
    const overview = await questionsTab(page)
    const table = overview.locator('[data-table="questions"]')
    const wide = table.getByRole('option').filter({ hasText: 'Claude Code changes often.' })
    await expect(wide).toBeVisible()
    await expect(wide).toHaveCSS('cursor', 'default')
    await wide.click()
    await expect(wide).toHaveAttribute('aria-selected', 'false')
    const line = table.getByRole('option').filter({ hasText: 'Context and memory files to Agent loop' }).first()
    await line.click()
    await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'compaction when nearly full', level: 2 })).toBeVisible()
  })

  test('every open item is listed, with no limit, and the tab count equals the rows', async ({ page }, testInfo) => {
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
    const overview = await questionsTab(page)
    await expect(overview.locator('[data-table="questions"] [data-row^="question:"]')).toHaveCount(8)
    await expect(overview.getByRole('tab', { name: 'Questions 8' })).toBeVisible()
    await expect(overview.getByRole('button', { name: /^Show all/ })).toHaveCount(0)
  })

  test('the filter narrows the rows by their text and by what they are about, and the Undecided chip is not on this tab', async ({ page }) => {
    await open(page, SHORTENER)
    const overview = await questionsTab(page)
    const rows = overview.locator('[data-row^="question:"]')
    const all = await rows.count()
    await overview.getByRole('searchbox', { name: 'Filter questions' }).fill('Short code generator')
    const some = await rows.count()
    expect(some).toBeGreaterThan(0)
    expect(some).toBeLessThan(all)
    await overview.getByRole('searchbox', { name: 'Filter questions' }).fill('zzzz')
    await expect(overview.getByText('No questions match "zzzz".')).toBeVisible()
  })

  test('a list that was scrolled comes back with focus on the row you left from', async ({ page }, testInfo) => {
    const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as { items: Item[] }
    board.items = Array.from({ length: 8 }, (_, i) => ({ id: `q-back-${i}`, kind: 'question', text: `Returning question ${i + 1}.`, about: 'web-form' }))
    const file = testInfo.outputPath('back.board.json')
    await writeFile(file, JSON.stringify(board))
    await open(page, file)
    const overview = await questionsTab(page)
    const sixth = overview.locator('[data-row="question:q-back-5"]')
    await sixth.focus()
    await page.keyboard.press('Enter')
    await expect(overview).toHaveCount(0)
    await page.keyboard.press('Escape')
    await page.keyboard.press('g')
    await page.keyboard.press('o')
    await expect(overview).toBeVisible()
    await expect(overview.getByRole('tab', { name: /^Questions/ })).toHaveAttribute('aria-selected', 'true')
    await expect(sixth).toBeFocused()
  })

  test('a board with no open items says so in the Questions tab', async ({ page }) => {
    await open(page, 'e2e/fixtures/sixteen-parts.board.json')
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(overview.getByRole('tab', { name: 'Questions' })).toBeVisible()
    await overview.getByRole('tab', { name: 'Questions' }).click()
    await expect(overview.getByText('No open questions.')).toBeVisible()
  })

  test('the Questions tab count is the number of open items', async ({ page }) => {
    const items = await itemsOf(SHORTENER)
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    await expect(page.getByTestId('overview').getByRole('tab', { name: `Questions ${items.length}` })).toBeVisible()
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
  const overview = page.getByTestId('overview')
  await expect(overview.locator('[data-row^="part:"]')).toHaveCount(9)
  await expect(overview.getByRole('tab', { name: /^Parts 9$/ })).toBeVisible()
  await overview.getByRole('searchbox', { name: 'Filter parts' }).fill('cache')
  await expect(overview.locator('[data-row^="part:"]')).toHaveCount(1)
  // The new part is in a group of its own, with the amber marker, and a click selects it in the sidebar.
  await overview.getByRole('searchbox', { name: 'Filter parts' }).fill('')
  const mine = overview.locator('[data-row^="part:"][data-yours]')
  await expect(mine).toHaveCount(1)
  await mine.click()
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { name: 'Rate limiter', level: 2 })).toBeVisible()
})

for (const file of [SHORTENER, ...EXAMPLES.map((e) => e.file)]) {
  test(`the Connections rows are the tab count: ${file}`, async ({ page }) => {
    await open(page, file)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    const connections = overview.getByRole('tab', { name: /^Connections/ })
    const total = Number.parseInt(((await connections.textContent()) ?? '').replace(/\D/g, ''), 10)
    await connections.click()
    await expect(overview.locator('[data-table="connections"] [data-row^="conn:"]')).toHaveCount(total)
  })
}

test('a link the user drew shows Your link in its kind column, with the amber marker', async ({ page }) => {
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
  await overview.getByRole('tab', { name: /^Connections/ }).click()
  const mine = overview.locator('[data-row^="conn:"][data-yours]')
  await expect(mine).toHaveCount(1)
  await expect(mine).toContainText('Your link')
})

test('undo does nothing on the Overview, and the sidebar holds the scope beside it', async ({ page }) => {
  await open(page, SHORTENER)
  await page.locator('.react-flow__node-card').first().click()
  const composer = page.locator('[data-composer]')
  await composer.fill('Stays after a hidden undo')
  await composer.press('ControlOrMeta+Enter')
  await tab(page, 'Overview').click()
  await page.keyboard.press('ControlOrMeta+z')
  await page.keyboard.press('ControlOrMeta+k')
  // The menu loads on demand: wait for it before reading what it lacks.
  await expect(page.getByRole('option', { name: /^Go to Map/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /^Undo/ })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('overview').getByRole('tablist', { name: 'Overview' })).toBeVisible()
  await expect(page.getByTestId('overview').getByRole('heading', { name: 'Scope' })).toHaveCount(0)
  await tab(page, 'Map').click()
  await expect(page.getByRole('toolbar', { name: 'Zoom' }).getByRole('button', { name: 'Undo' })).toBeEnabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText('Covers')).toBeVisible()
  // With nothing selected, the sidebar beside the Overview holds the scope and the page does not.
  await tab(page, 'Overview').click()
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByText('Covers')).toBeVisible()
  await expect(page.getByTestId('overview').getByRole('heading', { name: 'Scope' })).toHaveCount(0)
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
  await page.getByLabel('Board file').setInputFiles('e2e/fixtures/refund-approval.board.json')
  await expect(page.getByRole('heading', { name: /Refund approval/, level: 2 })).toBeVisible()
  await page.goBack()
  await expect(page.getByTestId('overview')).toHaveCount(0)
  await expect(tab(page, 'Map')).toHaveAttribute('aria-selected', 'true')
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
    await page.getByLabel('Board file').setInputFiles(path)
  }
  await open(page, SHORTENER)
  await revise(2)
  const banner = page.getByRole('status', { name: 'Revision update' })
  await expect(banner).toContainText('Revision 2: 1 changed part.')
  await tab(page, 'Overview').click()
  await expect(banner).toBeHidden()
  await expect(page.getByTestId('overview').getByRole('button', { name: /changed in revision 2/ })).toBeVisible()
  await revise(3)
  await expect(page.getByTestId('overview').getByRole('button', { name: /changed in revision 3/ })).toBeVisible()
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
  await page.getByRole('tab', { name: 'Overview' }).click()
  await page.getByRole('button', { name: 'Play A tour' }).click()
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
  [390, 844],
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

test('with sixty parts, Connections lists every row and its column header stays under the tab bar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  await tab(page, 'Overview').click()
  const overview = page.getByTestId('overview')
  const connections = overview.getByRole('tab', { name: /^Connections/ })
  const total = Number.parseInt(((await connections.textContent()) ?? '').replace(/\D/g, ''), 10)
  await connections.click()
  const rows = overview.locator('[data-table="connections"] [data-row^="conn:"]')
  await expect(rows).toHaveCount(total)
  await rows.last().scrollIntoViewIfNeeded()
  const [header, bar] = await Promise.all([overview.locator('[data-column-header]').boundingBox(), overview.getByRole('tablist').locator('..').boundingBox()])
  expect(Math.abs(header!.y - (bar!.y + bar!.height))).toBeLessThanOrEqual(1.5)
  const tallest = await rows.evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().height)))
  expect(tallest).toBeLessThanOrEqual(37)
})

test.describe('first open on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('a board whose whole is in the far view opens on the Overview, one that is not opens on the Map', async ({ page }) => {
    await page.goto('/')
    await page.getByLabel('Board file').setInputFiles('e2e/fixtures/sixty-parts.board.json')
    await expect(page.getByTestId('overview')).toBeVisible()
    await expect(tab(page, 'Overview')).toHaveAttribute('aria-selected', 'true')
    // The Map tab still shows the far view.
    await tab(page, 'Map').click()
    await expect(page.getByTestId('overview')).toHaveCount(0)
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  })

  test('a board that reads whole on the map opens on the Map', async ({ page }) => {
    await open(page, REFUND)
    await expect(tab(page, 'Map')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('overview')).toHaveCount(0)
  })
})

test.describe('the Overview page layout', () => {
  test('at 1440x900 the table spans the page: no rail, no Scope and no Details, and the sidebar is beside it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    await expect(overview.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(overview.locator('[data-section="scope"], [data-section="details"], [data-section="start"]')).toHaveCount(0)
    const [pageBox, columnHeader] = await Promise.all([overview.boundingBox(), overview.locator('[data-column-header]').boundingBox()])
    // The header of the table runs the page's width, with no capped column.
    expect(Math.abs(columnHeader!.width - pageBox!.width)).toBeLessThanOrEqual(1)
    expect(pageBox!.width).toBeGreaterThan(1000)
  })

  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
  ] as const) {
    test(`at ${width}x${height} the header, Needs you, the tabs and the table follow each other`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await openStates(page)
      if ((await page.getByTestId('overview').count()) === 0) await tab(page, 'Overview').click()
      const overview = page.getByTestId('overview')
      const top = async (sel: string) => (await overview.locator(sel).first().boundingBox())!.y
      const head = await top('header')
      const needs = await top('[data-section="needs"]')
      const tabs = await top('[role="tablist"]')
      const table = await top('[data-column-header]')
      expect(head).toBeLessThan(needs)
      expect(needs).toBeLessThan(tabs)
      expect(tabs).toBeLessThan(table)
    })
  }

  test('the dot of Needs you hangs in the gutter, is hidden from assistive technology, and is never clipped', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStates(page)
    if ((await page.getByTestId('overview').count()) === 0) await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    const dot = overview.locator('[data-section="needs"] h2 span[aria-hidden="true"]')
    await expect(dot).toHaveCount(1)
    const [pageBox, dotBox, headingBox, titleBox] = await Promise.all([
      overview.boundingBox(),
      dot.boundingBox(),
      overview.getByRole('heading', { name: 'Needs you' }).boundingBox(),
      overview.getByRole('heading', { level: 1 }).boundingBox(),
    ])
    expect(dotBox!.x).toBeGreaterThanOrEqual(pageBox!.x)
    expect(dotBox!.x + dotBox!.width).toBeLessThanOrEqual(headingBox!.x)
    expect(dotBox!.width).toBe(6)
    // The words stay on the column edge, with the title.
    expect(Math.abs(headingBox!.x - titleBox!.x)).toBeLessThanOrEqual(1)
    expect(headingBox!.x - pageBox!.x).toBeGreaterThanOrEqual(24)
    const [radius, color] = await dot.evaluate((el) => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = 'var(--attention)'
      document.body.appendChild(probe)
      const expected = getComputedStyle(probe).backgroundColor
      probe.remove()
      return [getComputedStyle(el).borderRadius, [getComputedStyle(el).backgroundColor, expected]] as const
    })
    expect(radius).toBe('50%')
    expect(color[0]).toBe(color[1])
  })

  test('the facts strip names the revision, the last send and what is undecided, and the undecided fact filters the parts', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    const facts = overview.locator('header')
    await expect(facts.getByText('Revision 1')).toBeVisible()
    await expect(facts.getByText('Not sent yet')).toBeVisible()
    const undecided = facts.getByRole('button', { name: /^\d+ undecided$/ })
    await expect(undecided).toBeVisible()
    await undecided.click()
    await expect(overview.getByRole('tab', { name: /^Parts/ })).toHaveAttribute('aria-selected', 'true')
    await expect(overview.getByRole('button', { name: /^Undecided/ })).toBeVisible()
    await expect(overview.locator('[data-row^="part:"]')).toHaveCount(6)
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
    test(`the goal is at most 68 characters wide and unclamped on ${example.name}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await open(page, example.file)
      await tab(page, 'Overview').click()
      const overview = page.getByTestId('overview')
      for (const [width, height] of [
        [1440, 900],
        [1024, 768],
      ] as const) {
        await page.setViewportSize({ width, height })
        await expect(overview.locator('header').getByRole('button', { name: 'Show more' }), `Show more at ${width}`).toHaveCount(0)
        const chars = await overview.locator('header p').evaluate((el) => {
          const style = getComputedStyle(el)
          const canvas = document.createElement('canvas')
          const ctx = canvas.getContext('2d')!
          ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
          const zeroWidth = ctx.measureText('0').width
          return el.getBoundingClientRect().width / zeroWidth
        })
        expect(chars, `width of the goal in characters at ${width}`).toBeLessThanOrEqual(68.5)
      }
    })
  }

  test('the column header aligns Lesson, Open and Yours with their figures, the longest names are whole and a summary stays on one line', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, EXAMPLES[0].file)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    const header = overview.locator('[data-column-header]')
    await expect(header.getByText('Part', { exact: true })).toBeVisible()
    await expect(header.getByText('What it does', { exact: true })).toBeVisible()
    await expect(header.getByText('Lesson', { exact: true })).toBeVisible()
    await expect(header.getByText('Open', { exact: true })).toBeVisible()
    await expect(header.getByText('Yours', { exact: true })).toBeVisible()

    // Lesson right edge, on Permission check (which has a lesson).
    const lessonHeader = (await header.getByText('Lesson', { exact: true }).boundingBox())!
    const permRow = overview.locator('[data-row="part:permission-check"]')
    const lessonSlot = (await permRow.locator('[data-slot="lesson"]').boundingBox())!
    expect(Math.abs(lessonHeader.x + lessonHeader.width - (lessonSlot.x + lessonSlot.width))).toBeLessThanOrEqual(1)

    // Open right edge, on a row with an open item.
    const openHeader = (await header.getByText('Open', { exact: true }).boundingBox())!
    const openSlot = (await overview.locator('[data-row^="part:"] [data-slot="open"]:not(:empty)').first().boundingBox())!
    expect(Math.abs(openHeader.x + openHeader.width - (openSlot.x + openSlot.width))).toBeLessThanOrEqual(1)

    // The name column holds every name whole, and the Agent loop summary shows whole on one line.
    for (const id of ['your-files', 'context-window']) {
      const cut = await overview.locator(`[data-row="part:${id}"] [data-part-title]`).evaluate((el) => el.scrollWidth > el.clientWidth)
      expect(cut, `${id} name cut short`).toBe(false)
    }
    const summary = await overview
      .locator('[data-row="part:agent-loop"] [data-part-summary]')
      .evaluate((el) => ({ cut: el.scrollWidth > el.clientWidth, lines: Math.round(el.clientHeight / Number.parseFloat(getComputedStyle(el).lineHeight)) }))
    expect(summary.cut, 'the Agent loop summary is whole').toBe(false)
    expect(summary.lines).toBe(1)
  })

  test('a clean board has zero raised blocks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, SHORTENER)
    await tab(page, 'Overview').click()
    await expect(page.getByTestId('overview').locator('[data-raised]')).toHaveCount(0)
  })

  test('Yours column aligns with its header on every-state, and Needs you is the one raised block with primary Send to agent', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStates(page)
    await tab(page, 'Overview').click()
    const overview = page.getByTestId('overview')
    await expect(overview.locator('[data-raised]')).toHaveCount(1)
    await expect(overview.locator('[data-section="needs"] [data-raised]')).toHaveCount(1)

    // Yours header aligns with Yours slot within 1 px.
    const header = overview.locator('[data-column-header]')
    const yoursHeader = (await header.getByText('Yours', { exact: true }).boundingBox())!
    const yoursSlot = (await overview.locator('[data-row="part:web-form"] [data-slot="notes"]').boundingBox())!
    expect(Math.abs(yoursHeader.x + yoursHeader.width - (yoursSlot.x + yoursSlot.width))).toBeLessThanOrEqual(1)

    // "Send to agent" in Needs you has primary fill (--accent) and opens Send popover.
    const sendBtn = overview.locator('[data-section="needs"]').getByRole('button', { name: 'Send to agent' })
    const [btnBg, accentColor] = await sendBtn.evaluate((el) => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = 'var(--accent)'
      document.body.appendChild(probe)
      const expected = getComputedStyle(probe).backgroundColor
      probe.remove()
      return [getComputedStyle(el).backgroundColor, expected]
    })
    expect(btnBg).toBe(accentColor)
    await sendBtn.click()
    await expect(page.getByRole('dialog', { name: 'Send to agent' })).toBeVisible()
  })
})
