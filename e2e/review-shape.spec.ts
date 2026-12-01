/// <reference lib="dom" />
/**
 * The shape of the Review tab.
 * Each item sits in one group only, its actions are always in view, the user's words sit beside the sky glyph of their
 * kind with the status on the answer's line, an action hands the focus on, and the panel's headings make an outline
 * with no skipped level.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { box, expectEdge, expectNear, fontsReady, textLeft } from './geometry.ts'
import { openedView, quiet, settleMap, showSidebar, writeStandInFile } from './helpers.ts'
import { everyState, RELINK_TEXT, seedFolder } from './states.ts'

const DECLINED = 'Note the agent declined'
const LONG_QUESTION = 'Does the loop stop after a failed tool call?'
/** Two lines in the panel at its default width, so a line box that runs past the right edge shows. */
const RELINK_ANSWER = 'Attach it to the store, where every short link and the address it points to now live.'

/**
 * The every-state board, with two overlaps the review must not show twice: the declined note's part changed after it
 * was written (so it is answered and possibly outdated), and the note whose part left the board has an answer too.
 * The answered question is a 44-character question, which fits on one line at the panel's default width.
 */
async function openReview(page: Page, size = { width: 1440, height: 900 }) {
  await page.setViewportSize(size)
  const { text, layer } = await everyState()
  const notes = (layer.notes as Record<string, unknown>[]).map((n) => {
    if (n.text === DECLINED) return { ...n, targetFingerprint: 'stale' }
    if (n.text === 'Question the agent answered') return { ...n, text: LONG_QUESTION }
    return n
  })
  const relink = notes.find((n) => n.text === RELINK_TEXT)!
  const answers = [...layer.answers, { id: relink.id, response: { respondsTo: 'feedback-state01', status: 'answered', text: RELINK_ANSWER, changed: [] } }]
  await seedFolder(page, text, { ...layer, notes, answers })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  // The sidebar is a panel beside the map, or a sheet over it on a phone, raised to half from its header.
  const sidebar = page.getByTestId('inspector')
  if (size.width < 760) {
    // A phone may open on the Overview page; the sheet is on the map.
    const mapTab = page.getByRole('tab', { name: 'Map' })
    await expect(mapTab).toBeVisible()
    await openedView(page)
    if ((await mapTab.getAttribute('aria-selected')) !== 'true') await mapTab.click()
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await sidebar.getByRole('button', { name: /Show details$/ }).press('Enter')
    await expect(page.locator('[data-stop="1"]')).toBeVisible()
  } else {
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await showSidebar(page)
  }
  await sidebar.getByRole('tab', { name: /^Review/ }).click()
  await expect(sidebar.getByRole('region', { name: 'Answers' })).toBeVisible()
  await fontsReady(page)
  return sidebar
}

const answers = (sidebar: Locator) => sidebar.getByRole('region', { name: 'Answers' })
const itemOf = (sidebar: Locator, words: string) =>
  answers(sidebar)
    .locator('li')
    .filter({ has: sidebar.page().getByText(words, { exact: true }) })

test('an item whose answer waits is listed once, under Answers, with its outdated or relinking line there', async ({ page }) => {
  const sidebar = await openReview(page)
  // The declined note and its answer appear once in the whole panel, and the outdated line sits in its Answers item.
  await expect(sidebar.getByText(DECLINED, { exact: true })).toHaveCount(1)
  await expect(sidebar.getByText('The agent declined it.', { exact: true })).toHaveCount(1)
  await expect(itemOf(sidebar, DECLINED)).toContainText('changed after you wrote this')
  await expect(itemOf(sidebar, DECLINED).getByRole('button', { name: 'Still true' })).toBeVisible()
  // The same for the note whose part left the board: once, under Answers, with the way to attach it there.
  await expect(sidebar.getByText(RELINK_TEXT, { exact: true })).toHaveCount(1)
  await expect(itemOf(sidebar, RELINK_TEXT)).toContainText('was removed')
  await expect(itemOf(sidebar, RELINK_TEXT).getByRole('button', { name: 'Attach to' })).toBeVisible()
  // The other groups keep only what is theirs: the outdated note with no answer, and the broken link.
  await expect(sidebar.getByRole('region', { name: 'Possibly outdated' }).locator('li')).toHaveCount(1)
  await expect(sidebar.getByRole('region', { name: 'Needs relinking' }).locator('li')).toHaveCount(1)
  // And the Review tab counts each decision once: four answers, one outdated note, one broken link.
  await expect(sidebar.getByRole('tab', { name: /^Review/ })).toHaveAccessibleName(/Review 6/)
})

test('Keep, Dismiss, and Reply are in view on every answer with no hover, at once under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sidebar = await openReview(page)
  await page.mouse.move(4, 4)
  const items = answers(sidebar).locator('li')
  const count = await items.count()
  expect(count).toBe(4)
  for (let i = 0; i < count; i++) {
    for (const name of ['Keep', 'Dismiss', 'Reply']) {
      const action = items.nth(i).getByRole('button', { name })
      await expect(action).toBeVisible()
      expect(await action.evaluate((el) => getComputedStyle(el.parentElement!).opacity), `${name} on item ${i + 1}`).toBe('1')
      expect(await action.evaluate((el) => getComputedStyle(el).opacity), `${name} on item ${i + 1}`).toBe('1')
    }
  }
})

for (const size of [
  { name: 'wide', width: 1440, height: 900 },
  { name: 'one-column', width: 1024, height: 768 },
] as const) {
  test(`the answers keep one rhythm and two edges at ${size.name}`, async ({ page }) => {
    const sidebar = await openReview(page, size)
    const region = await box(answers(sidebar))
    const items = answers(sidebar).locator('li')
    const count = await items.count()

    for (let i = 0; i < count; i++) {
      const item = items.nth(i)
      const row = item.locator('[data-review-item]')
      const words = row.locator('span[id]')
      const wordsBox = await box(words)
      const where = `${size.name}, item ${i + 1}`
      // The sky glyph of the item's kind sits in the row's glyph slot on edge A, and the user's words start one lead in,
      // with the whole width to the right edge: no status column at their right.
      const kind = await box(row.locator('svg'))
      expectEdge(kind.left + kind.width / 2, region.left + 6, `${where}: the kind glyph's center`)
      const [glyphColor, yours] = await row.locator('svg').evaluate((el) => {
        const probe = document.createElement('span')
        probe.style.color = 'var(--yours)'
        el.parentElement!.append(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return [getComputedStyle(el).color, color]
      })
      expect(glyphColor, `${where}: the kind glyph is in the user's color`).toBe(yours)
      expectEdge(await textLeft(words), region.left + 20, `${where}: the words`)
      expectNear(wordsBox.right, region.right, `${where}: the words' right edge`)
      // The status glyph sits on edge A under the kind glyph; the status word, the answer, and the first action start
      // one lead in, on the words' edge.
      expectEdge((await box(item.locator('p svg[data-state]').first())).left, region.left, `${where}: the status glyph`)
      const status = item.getByText(/^(Answered|Adopted|Declined)$/)
      expectEdge(await textLeft(status), region.left + 20, `${where}: the status word`)
      const answer = item.getByText(/^(The agent \w+ it\.|Attach it to the store, .*)$/)
      expectEdge(await textLeft(answer), region.left + 20, `${where}: the answer`)
      expectEdge(await textLeft(item.getByRole('button', { name: 'Keep' })), region.left + 20, `${where}: Keep`)
      // The answer is the words the decision rests on, so it reads at the body size.
      expect(await answer.evaluate((el) => [getComputedStyle(el).fontSize, getComputedStyle(el).lineHeight]), `${where}: the answer's size`).toEqual([
        '13px',
        '20px',
      ])
      // No line of the card runs past the right edge of the panel.
      const lines = await item.locator('p').evaluateAll((ps) =>
        ps.map((p) => ({
          text: (p.textContent ?? '').slice(0, 40),
          right: p.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(p).paddingRight),
        })),
      )
      for (const line of lines) expect(line.right, `${where}: "${line.text}" ends inside the panel (${region.right})`).toBeLessThanOrEqual(region.right + 1)
      // Items are 16 apart.
      if (i > 0) expectNear((await box(item)).top - (await box(items.nth(i - 1))).bottom, 16, `${where}: the gap to the item before`)
    }

    // The answer to the note whose part left takes two lines, and they end inside the panel too.
    expect((await box(itemOf(sidebar, RELINK_TEXT).getByText(RELINK_ANSWER))).height, 'the long answer takes two lines').toBeGreaterThan(30)

    // A 44-character question stays on one line.
    const question = itemOf(sidebar, LONG_QUESTION).getByText(LONG_QUESTION, { exact: true })
    expect((await box(question)).height, 'the question takes one line').toBeLessThanOrEqual(21)

    // A note in Possibly outdated keeps the same two edges: its words and its state line one lead in from the panel's edge.
    const outdated = sidebar.getByRole('region', { name: 'Possibly outdated' })
    const edge = (await box(outdated)).left
    expectEdge(await textLeft(outdated.getByText('Note on a part that changed', { exact: true })), edge + 20, `${size.name}: the outdated note's words`)
    expectEdge(await textLeft(outdated.getByText(/changed after you wrote this/)), edge + 20, `${size.name}: the outdated note's state line`)

    // A broken link in Needs relinking has the same two edges: the sky glyph of its kind on A, its words one lead in.
    const relinking = sidebar.getByRole('region', { name: 'Needs relinking' })
    const linkRow = relinking.getByRole('button', { name: /^Broken link/ })
    await expect(linkRow.locator('svg'), `${size.name}: the broken link's kind glyph`).toHaveCount(1)
    const linkGlyph = await box(linkRow.locator('svg'))
    const linkEdge = (await box(relinking)).left
    expectEdge(linkGlyph.left + linkGlyph.width / 2, linkEdge + 6, `${size.name}: the broken link's kind glyph`)
    expectEdge(await textLeft(linkRow.getByText(/^Broken link: /)), linkEdge + 20, `${size.name}: the broken link's words`)
    expectEdge(await textLeft(relinking.getByText(/was removed/).last()), linkEdge + 20, `${size.name}: the broken link's state line`)
  })
}

test('the Review headings make an outline with no skipped level, and a count is not part of a heading name', async ({ page }) => {
  const sidebar = await openReview(page)
  const levels = await sidebar.evaluate((el) => [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1])))
  expect(levels[0], 'the panel starts with an h2').toBe(2)
  for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!, `heading ${i + 1} after heading ${i}`).toBeLessThanOrEqual(1)
  await expect(sidebar.getByRole('heading', { level: 2, name: 'Review', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('heading', { level: 3, name: 'Possibly outdated', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('heading', { level: 3, name: 'Answers', exact: true })).toBeVisible()
  // The count is still shown beside the name.
  await expect(sidebar.getByRole('region', { name: 'Answers' }).getByRole('button', { name: /^Answers/ })).toContainText('4')
})

test('J moves to the next answer, and Keep is one Tab from it', async ({ page }) => {
  const sidebar = await openReview(page)
  const rows = answers(sidebar).locator('[data-review-item]')
  await page.keyboard.press('j')
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press('j')
  const row = rows.nth(1)
  await expect(row).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(answers(sidebar).locator('li').nth(1).getByRole('button', { name: 'Keep' })).toBeFocused()
})

/*
 * The focus after an action in an Answers card: every decision hands the focus on. An action that changes the
 * card leaves the focus in it, and one that removes the card hands it to the card before or after.
 */

test("Still true from the keyboard leaves the focus on the card's Keep", async ({ page }) => {
  const sidebar = await openReview(page)
  const card = itemOf(sidebar, DECLINED)
  await card.getByRole('button', { name: 'Still true' }).focus()
  await page.keyboard.press('Enter')
  await expect(card.getByRole('button', { name: 'Still true' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Keep' })).toBeFocused()
})

test('Edit opens the field on the edges of the panel, and Escape, Cancel, and Save each give the focus back to the card', async ({ page }) => {
  const sidebar = await openReview(page)
  const region = await box(answers(sidebar))
  const card = itemOf(sidebar, DECLINED)
  const keep = card.getByRole('button', { name: 'Keep' })
  for (const close of ['Escape', 'Cancel', 'Save'] as const) {
    await card.getByRole('button', { name: 'Edit', exact: true }).click()
    const field = sidebar.getByRole('textbox', { name: 'Edit note' })
    await expect(field).toBeFocused()
    const edges = await box(field)
    expectEdge(edges.left, region.left, `before ${close}: the field's left`)
    expectEdge(edges.right, region.right, `before ${close}: the field's right`)
    // Edit does nothing while its field is open, so it is gone until the field closes; Still true stays.
    await expect(card.getByRole('button', { name: 'Edit', exact: true }), `before ${close}: Edit`).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'Still true' }), `before ${close}: Still true`).toBeVisible()
    // While the words are in the field, Keep is described by nothing, or by something that is on the page.
    const described = await keep.getAttribute('aria-describedby')
    if (described !== null) await expect(page.locator(`[id="${described}"]`), `before ${close}: Keep's description`).toHaveCount(1)

    if (close === 'Escape') await page.keyboard.press('Escape')
    else if (close === 'Cancel') await sidebar.getByRole('button', { name: 'Cancel' }).click()
    else {
      await field.fill(`${DECLINED}, said again`)
      await sidebar.getByRole('button', { name: 'Save' }).click()
    }
    const after = close === 'Save' ? itemOf(sidebar, `${DECLINED}, said again`) : card
    await expect(after.locator('[data-review-item]'), `after ${close}`).toBeFocused()
  }
})

test('on a phone, Edit in a card opens the field in view, and the sheet stays at its stop', async ({ page }) => {
  const sidebar = await openReview(page, { width: 390, height: 844 })
  await quiet(sidebar)
  const sheet = await box(sidebar)
  // The user scrolls the card's Edit into view in the sheet, and taps it.
  const edit = itemOf(sidebar, DECLINED).getByRole('button', { name: 'Edit', exact: true })
  await edit.evaluate((el) => {
    const scroller = el.closest('[data-scroll]')!
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 120
  })
  const at = await box(edit)
  await page.mouse.click(at.left + at.width / 2, at.top + at.height / 2)
  const field = sidebar.getByRole('textbox', { name: 'Edit note' })
  await expect(field).toBeFocused()
  await quiet(sidebar)
  expect((await box(sidebar)).top, 'the sheet stays at half').toBeCloseTo(sheet.top, 0)
  const edges = await box(field)
  expect(edges.top, 'the field is below the top of the sheet').toBeGreaterThan(sheet.top)
  expect(edges.bottom, 'the field is above the bottom of the screen').toBeLessThanOrEqual(844)
})

test("Attach to on a note whose part left keeps the focus on the card's Keep", async ({ page }) => {
  const sidebar = await openReview(page)
  const card = itemOf(sidebar, RELINK_TEXT)
  await card.getByRole('button', { name: 'Attach to' }).focus()
  await page.keyboard.press('Enter')
  // The list loads on demand: type once its search field has focus.
  await expect(page.getByRole('combobox', { name: 'Attach to' })).toBeFocused()
  await page.keyboard.type('Link store')
  await page.keyboard.press('Enter')
  await expect(card.getByRole('button', { name: 'Attach to' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Keep' })).toBeFocused()
})

test('Delete on a note whose part left hands the focus to the card before it', async ({ page }) => {
  const sidebar = await openReview(page)
  await itemOf(sidebar, RELINK_TEXT).getByRole('button', { name: 'Delete' }).focus()
  await page.keyboard.press('Enter')
  await expect(itemOf(sidebar, RELINK_TEXT)).toHaveCount(0)
  await expect(itemOf(sidebar, DECLINED).locator('[data-review-item]')).toBeFocused()
})

/*
 * A revision that removes a part the user linked to, after the agent answered the link, and that changes and adds
 * parts, so the Review shows the answered broken link and what changed.
 */
const WARMS = 'Warms'
const linkCard = (sidebar: Locator) =>
  answers(sidebar)
    .locator('li')
    .filter({ has: sidebar.page().locator('[data-review-item="link-state02"]') })
async function openRevisedReview(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { board, text, layer } = await everyState()
  const link = { id: 'link-state02', from: 'link-cache', to: 'redirect-handler', label: WARMS, createdAt: '2026-11-14T00:00:00.000Z' }
  const answered = { id: link.id, response: { respondsTo: 'feedback-state01', status: 'answered', text: 'The cache is out of this revision.', changed: [] } }
  await seedFolder(page, text, { ...layer, links: [...layer.links, link], answers: [...layer.answers, answered] })
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)

  type Steps = { highlight: string[] }[]
  const next = structuredClone(board) as typeof board & {
    relationships: { id: string; from: string; to: string }[]
    items: { about?: string }[]
    scenarios: { steps: Steps }[]
  }
  next.revision = board.revision + 1
  // The cache leaves, with its one connection and everything that named either.
  const gone = new Set(['link-cache', ...next.relationships.filter((r) => r.from === 'link-cache' || r.to === 'link-cache').map((r) => r.id)])
  next.items = next.items.filter((i) => i.about === undefined || !gone.has(i.about))
  next.scenarios = next.scenarios.map((sc) => ({ ...sc, steps: sc.steps.map((st) => ({ ...st, highlight: st.highlight.filter((h) => !gone.has(h)) })) }))
  next.components = [
    ...next.components
      .filter((c) => c.id !== 'link-cache')
      .map((c) => (c.id === 'create-endpoint' ? { ...c, summary: `${c.summary} It also checks the rate.` } : c)),
    { ...board.components.find((c) => c.id === 'code-generator')!, id: 'rate-limiter', label: 'Rate limiter' },
  ]
  next.relationships = next.relationships.filter((r) => !gone.has(r.id))
  await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))

  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  await sidebar.getByRole('tab', { name: /^Review/ }).click()
  await expect(sidebar.getByRole('region', { name: `Changed in revision ${next.revision}` })).toBeVisible({ timeout: 15_000 })
  await expect(answers(sidebar)).toBeVisible()
  await fontsReady(page)
  return sidebar
}

test('an answered link whose part left in this revision names that part, in its words and in its state line', async ({ page }) => {
  const sidebar = await openRevisedReview(page)
  const card = linkCard(sidebar)
  await expect(card.locator('[data-review-item]')).toHaveText(`${WARMS}: Cache (not decided) to Redirect handler`)
  await expect(card).toContainText('Cache (not decided) was removed.')
  await expect(card).not.toContainText('link-cache')
})

test('a broken link reads the same in Needs relinking as in Answers: its label, a colon, and its two parts on one line', async ({ page }) => {
  // The words of the answered link fit one line at the width this check was written for, 360 px. The default sidebar is narrower.
  await page.addInitScript(() => window.localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: 360 })))
  const sidebar = await openRevisedReview(page)
  const answered = linkCard(sidebar).locator('[data-review-item]')
  await expect(answered).toHaveText(/^Warms: .+ to .+$/)
  const listed = sidebar.getByRole('region', { name: 'Needs relinking' }).getByRole('button', { name: /^Broken link/ })
  await expect(listed).toHaveText(/^Broken link: .+ to .+$/)
  // One line of words in each, the same height as the other.
  expect((await box(listed.locator('[class*="rowTitle"]'))).height).toBe((await box(answered.locator('[class*="rowTitle"]'))).height)
})

test('a broken link spotlights the part still on the board, and never fades the lines', async ({ page }) => {
  const sidebar = await openRevisedReview(page)
  // What the spotlight writes into the page: the rules of the row under the pointer.
  const spotlight = () => page.evaluate(() => [...document.head.querySelectorAll('style')].map((el) => el.textContent ?? '').join('\n'))
  await sidebar
    .getByRole('region', { name: 'Needs relinking' })
    .getByRole('button', { name: /^Broken link/ })
    .hover()
  expect(await spotlight()).toContain('data-id="web-form"')
  expect(await spotlight(), 'no line steps back').not.toContain('g[data-ends]:not(')
  await linkCard(sidebar).locator('[data-review-item]').hover()
  expect(await spotlight()).toContain('data-id="redirect-handler"')
  expect(await spotlight(), 'no line steps back').not.toContain('g[data-ends]:not(')
})

test("Attach to on an answered link whose part left keeps the focus on the card's Keep", async ({ page }) => {
  const sidebar = await openRevisedReview(page)
  const card = linkCard(sidebar)
  await card.getByRole('button', { name: 'Attach to' }).focus()
  await page.keyboard.press('Enter')
  // The list loads on demand: type once its search field has focus.
  await expect(page.getByRole('combobox', { name: 'Attach to' })).toBeFocused()
  await page.keyboard.type('Link store')
  await page.keyboard.press('Enter')
  await expect(card.getByRole('button', { name: 'Attach to' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Keep' })).toBeFocused()
})

test('Delete on an answered link whose part left hands the focus to the card before it', async ({ page }) => {
  const sidebar = await openRevisedReview(page)
  await linkCard(sidebar).getByRole('button', { name: 'Delete' }).focus()
  await page.keyboard.press('Enter')
  await expect(linkCard(sidebar)).toHaveCount(0)
  await expect(itemOf(sidebar, DECLINED).locator('[data-review-item]')).toBeFocused()
})

test('the headings of what changed are h4s named by their words alone, each over a list', async ({ page }) => {
  const sidebar = await openRevisedReview(page)
  const levels = await sidebar.evaluate((el) => [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1])))
  expect(levels[0], 'the panel starts with an h2').toBe(2)
  expect(levels, 'the outline has h4s').toContain(4)
  for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!, `heading ${i + 1} after heading ${i}`).toBeLessThanOrEqual(1)
  const changes = sidebar.getByRole('region', { name: /^Changed in revision/ })
  // Added: the new part. Changed: the part whose words changed. Removed: the part and its one connection.
  for (const [name, count] of [
    ['Added', 1],
    ['Changed', 1],
    ['Removed', 2],
  ] as const) {
    const heading = changes.getByRole('heading', { level: 4, name, exact: true })
    await expect(heading, name).toBeVisible()
    // The count is shown beside the words, and the list under the heading keeps its list role for screen readers.
    await expect(heading, `${name}: its count`).toHaveText(`${name}${count}`)
    await expect(heading.locator('xpath=following-sibling::ul[1]'), `${name}: the list under it`).toHaveAttribute('role', 'list')
  }
})
