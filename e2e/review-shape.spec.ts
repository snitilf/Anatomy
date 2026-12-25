/// <reference lib="dom" />
/**
 * The shape of the page of the notes.
 * Each item sits in one group only, its actions are always in view, the user's words sit beside the blue glyph of their
 * kind with the status on the answer's line, an action hands the focus on, and the panel's headings make an outline
 * with no skipped level.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { box, expectEdge, expectNear, fontsReady, textLeft } from './geometry.ts'
import { notesButton, settleMap, showNotes, showSidebar, writeStandInFile } from './helpers.ts'
import { everyState, fingerprintPart, RELINK_TEXT, seedFolder } from './states.ts'

const DECLINED = 'Note the agent declined'
const LONG_QUESTION = 'Does the loop stop after a failed tool call?'
/** Two lines in the panel at its default width, so a line box that runs past the right edge shows. */
const RELINK_ANSWER = 'Attach it to the store, where every short link and the address it points to now live.'

/**
 * The every-state board, with two overlaps the page must not show twice: the declined note's part changed after it
 * was written (so it is answered and maybe outdated), and the note whose part left the board has an answer too.
 * The answered question is a 44-character question, which fits on one line at the panel's default width.
 */
async function openNotes(page: Page, size = { width: 1440, height: 900 }) {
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
  // The sidebar is a panel beside the map, or a drawer over it in a narrow window.
  const sidebar = page.getByTestId('inspector')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await showSidebar(page)
  await showNotes(page)
  await expect(sidebar.getByRole('region', { name: 'New answers' })).toBeVisible()
  await fontsReady(page)
  return sidebar
}

const answers = (sidebar: Locator) => sidebar.getByRole('region', { name: 'New answers' })
const itemOf = (sidebar: Locator, words: string) =>
  answers(sidebar)
    .locator('li')
    .filter({ has: sidebar.page().getByText(words, { exact: true }) })

test('an item whose answer waits is listed once, under New answers, with its outdated or relinking line there', async ({ page }) => {
  const sidebar = await openNotes(page)
  // The declined note and its answer appear once in the whole panel, and the outdated line sits in its item.
  await expect(sidebar.getByText(DECLINED, { exact: true })).toHaveCount(1)
  await expect(sidebar.getByText('The agent declined it.', { exact: true })).toHaveCount(1)
  await expect(itemOf(sidebar, DECLINED)).toContainText(/ changed(:|\.)/)
  await expect(itemOf(sidebar, DECLINED).getByRole('button', { name: 'Still true' })).toBeVisible()
  // The same for the note whose part left the board: once, under New answers, with the way to attach it there.
  await expect(sidebar.getByText(RELINK_TEXT, { exact: true })).toHaveCount(1)
  await expect(itemOf(sidebar, RELINK_TEXT)).toContainText('was removed')
  await expect(itemOf(sidebar, RELINK_TEXT).getByRole('button', { name: 'Attach to' })).toBeVisible()
  // The other sections keep only what is theirs: the two notes that are not sent, the outdated one first.
  const unsent = sidebar.getByRole('region', { name: 'Not sent' }).locator('li')
  await expect(unsent).toHaveCount(2)
  await expect(unsent.first()).toContainText('Note on a part that changed')
  await expect(unsent.first().getByRole('button', { name: 'Still true' })).toBeVisible()
  await expect(unsent.last().getByRole('button', { name: 'Still true' })).toHaveCount(0)
  // And the bar counts each item once: four answers and two notes.
  await expect(notesButton(page)).toHaveAccessibleName('Notes 6 (4 new answers, 2 not sent)')
})

test('Keep, Dismiss, and Reply are in view on every answer with no hover, at once under reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const sidebar = await openNotes(page)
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
    const sidebar = await openNotes(page, size)
    const region = await box(answers(sidebar))
    // The words of the title are on the edge of the content, 24px in from the panel.
    const edge = await textLeft(sidebar.getByRole('heading', { level: 2, name: 'Notes', exact: true }))
    // In the drawer at mid width the word You or Agent stands above the words, which start on the content edge too.
    const wordsEdge = size.name === 'wide' ? edge + 60 : edge
    const items = answers(sidebar).locator('li')
    const count = await items.count()

    for (let i = 0; i < count; i++) {
      const item = items.nth(i)
      const row = item.locator('[data-thread]')
      const words = item.locator('p[id]')
      const wordsBox = await box(words)
      const where = `${size.name}, item ${i + 1}`
      // A thread has one column for who spoke: the word You at the left of the user's words (above them in the drawer),
      // and the word Agent under it.
      // The words of every message start on one edge, and the user's words have the whole width to the right edge.
      const you = item.locator('[data-from="you"]')
      const agent = item.locator('[data-from="agent"]')
      expectEdge(await textLeft(you), edge, `${where}: the word You`)
      expectEdge(await textLeft(agent), edge, `${where}: the word Agent`)
      expectNear(wordsBox.left, wordsEdge, `${where}: the words`)
      expectNear(wordsBox.right, region.right, `${where}: the words' right edge`)
      expect(await row.locator('svg').count(), `${where}: no glyph in the row`).toBe(0)
      // The status glyph, the answer, and the first action start on the words' edge.
      const textEdge = await textLeft(words)
      expectEdge((await box(item.locator('p svg[data-state]').first())).left, textEdge, `${where}: the status glyph`)
      const answer = item.getByText(/^(The agent \w+ it\.|Attach it to the store, .*)$/)
      expectEdge(await textLeft(answer), textEdge, `${where}: the answer`)
      // The box of the first button stands on the edge of the messages.
      expectEdge((await box(item.getByRole('button', { name: 'Keep' }))).left, textEdge, `${where}: the Keep button`)
      // The status word stands 8 under the answer.
      const status = answer.locator('xpath=following::p[1]').filter({ has: page.locator('svg[data-state]') })
      expectNear((await box(status)).top - (await box(answer)).bottom, 8, `${where}: the status under the answer`)
      const line = await Promise.all(['Keep', 'Dismiss', 'Reply'].map(async (name) => (await box(item.getByRole('button', { name }))).top))
      expect(new Set(line.map(Math.round)).size, `${where}: Keep, Dismiss and Reply on one line`).toBe(1)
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
      // Items are 24 apart, more than any space inside one.
      if (i > 0) expectNear((await box(item)).top - (await box(items.nth(i - 1))).bottom, 24, `${where}: the gap to the item before`)
    }

    // The answer to the note whose part left takes two lines, and they end inside the panel too.
    expect((await box(itemOf(sidebar, RELINK_TEXT).getByText(RELINK_ANSWER))).height, 'the long answer takes two lines').toBeGreaterThan(30)

    // A 44-character question stays on one line.
    const question = itemOf(sidebar, LONG_QUESTION).getByText(LONG_QUESTION, { exact: true })
    expect((await box(question)).height, 'the question takes one line').toBeLessThanOrEqual(21)

    // A note that is not sent keeps the same two edges: its words and its state line one lead in from the panel's edge.
    const outdated = sidebar.getByRole('region', { name: 'Not sent' })
    expectEdge(await textLeft(outdated.getByText('Note on a part that changed', { exact: true })), wordsEdge, `${size.name}: the outdated note's words`)
    expectEdge(
      (
        await box(
          outdated
            .locator('p', { hasText: / changed(:|\.)/ })
            .locator('svg')
            .first(),
        )
      ).left,
      wordsEdge,
      `${size.name}: the outdated note's state line`,
    )
  })
}

test('the headings of the notes make an outline with no skipped level, and a count is not part of a heading name', async ({ page }) => {
  const sidebar = await openNotes(page)
  const levels = await sidebar.evaluate((el) => [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1])))
  expect(levels[0], 'the panel starts with an h2').toBe(2)
  for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!, `heading ${i + 1} after heading ${i}`).toBeLessThanOrEqual(1)
  await expect(sidebar.getByRole('heading', { level: 2, name: 'Notes', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('heading', { level: 3, name: 'Not sent', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('heading', { level: 3, name: 'New answers', exact: true })).toBeVisible()
  // The group shows how many answers wait.
  await expect(sidebar.getByRole('region', { name: 'New answers' }).getByRole('button', { name: /^New answers/ })).toContainText('4')
})

test('J moves to the next answer, and Keep is one Tab from it', async ({ page }) => {
  const sidebar = await openNotes(page)
  const rows = answers(sidebar).locator('[data-thread]')
  await page.keyboard.press('j')
  await expect(rows.first()).toBeFocused()
  await page.keyboard.press('j')
  const row = rows.nth(1)
  await expect(row).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(answers(sidebar).locator('li').nth(1).getByRole('button', { name: 'Keep' })).toBeFocused()
})

/*
 * The focus after an action in a card of the answers: every decision hands the focus on. An action that changes the
 * card leaves the focus in it, and one that removes the card hands it to the card before or after.
 */

test("Still true from the keyboard leaves the focus on the card's Keep", async ({ page }) => {
  const sidebar = await openNotes(page)
  const card = itemOf(sidebar, DECLINED)
  await card.getByRole('button', { name: 'Still true' }).focus()
  await page.keyboard.press('Enter')
  await expect(card.getByRole('button', { name: 'Still true' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Keep' })).toBeFocused()
})

test('Edit opens the field on the edges of the panel, and Escape, Cancel, and Save each give the focus back to the card', async ({ page }) => {
  const sidebar = await openNotes(page)
  const region = await box(answers(sidebar))
  const edge = await textLeft(sidebar.getByRole('heading', { level: 2, name: 'Notes', exact: true }))
  const card = itemOf(sidebar, DECLINED)
  const keep = card.getByRole('button', { name: 'Keep' })
  for (const close of ['Escape', 'Cancel', 'Save'] as const) {
    await card.getByRole('button', { name: 'Edit', exact: true }).click()
    const field = sidebar.getByRole('textbox', { name: 'Edit note' })
    await expect(field).toBeFocused()
    const edges = await box(field)
    expectEdge(edges.left, edge, `before ${close}: the field's left`)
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
    await expect(after.locator('[data-thread]'), `after ${close}`).toBeFocused()
  }
})

test("Attach to on a note whose part left keeps the focus on the card's Keep", async ({ page }) => {
  const sidebar = await openNotes(page)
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
  const sidebar = await openNotes(page)
  await itemOf(sidebar, RELINK_TEXT).getByRole('button', { name: 'Delete' }).focus()
  await page.keyboard.press('Enter')
  await expect(itemOf(sidebar, RELINK_TEXT)).toHaveCount(0)
  await expect(itemOf(sidebar, DECLINED).locator('[data-thread]')).toBeFocused()
})

/*
 * A revision that removes a part the user wrote on, after the agent answered the note, and that changes and adds
 * parts, so the page shows the answered note with no part and what changed.
 */
const GONE = 'Should this stay warm?'
const goneCard = (sidebar: Locator) =>
  answers(sidebar)
    .locator('li')
    .filter({ has: sidebar.page().locator('[data-thread="note-gone0001"]') })
async function openRevised(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { board, text, layer } = await everyState()
  const AT = '2026-11-14T00:00:00.000Z'
  const note = {
    id: 'note-gone0001',
    kind: 'note',
    text: GONE,
    target: { type: 'component', id: 'link-cache' },
    targetFingerprint: fingerprintPart(board, 'link-cache'),
    createdAt: AT,
    updatedAt: AT,
  }
  const answered = { id: note.id, response: { respondsTo: 'feedback-state01', status: 'answered', text: 'The cache is out of this revision.', changed: [] } }
  await seedFolder(page, text, { ...layer, notes: [...layer.notes, note], answers: [...layer.answers, answered] })
  await page.goto('/')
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
  await showNotes(page)
  await expect(sidebar.getByRole('region', { name: 'Changes' })).toBeVisible({ timeout: 15_000 })
  await expect(answers(sidebar)).toBeVisible()
  await fontsReady(page)
  return sidebar
}

test('an answered note whose part left in this revision names that part in its state line', async ({ page }) => {
  const sidebar = await openRevised(page)
  const card = goneCard(sidebar)
  await expect(card).toContainText(GONE)
  await expect(card).toContainText('Cache (not decided) was removed.')
  await expect(card).not.toContainText('link-cache')
})

test("Attach to on an answered note whose part left in this revision keeps the focus on the card's Keep", async ({ page }) => {
  const sidebar = await openRevised(page)
  const card = goneCard(sidebar)
  await card.getByRole('button', { name: 'Attach to' }).focus()
  await page.keyboard.press('Enter')
  // The list loads on demand: type once its search field has focus.
  await expect(page.getByRole('combobox', { name: 'Attach to' })).toBeFocused()
  await page.keyboard.type('Link store')
  await page.keyboard.press('Enter')
  await expect(card.getByRole('button', { name: 'Attach to' })).toHaveCount(0)
  await expect(card.getByRole('button', { name: 'Keep' })).toBeFocused()
})

test('Delete on an answered note whose part left in this revision hands the focus to the card before it', async ({ page }) => {
  const sidebar = await openRevised(page)
  await goneCard(sidebar).getByRole('button', { name: 'Delete' }).focus()
  await page.keyboard.press('Enter')
  await expect(goneCard(sidebar)).toHaveCount(0)
  await expect(itemOf(sidebar, DECLINED).locator('[data-thread]')).toBeFocused()
})

test('the headings of what changed are h4s named by their words alone, each over a list', async ({ page }) => {
  const sidebar = await openRevised(page)
  const levels = await sidebar.evaluate((el) => [...el.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((h) => Number(h.tagName[1])))
  expect(levels[0], 'the panel starts with an h2').toBe(2)
  expect(levels, 'the outline has h4s').toContain(4)
  for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!, `heading ${i + 1} after heading ${i}`).toBeLessThanOrEqual(1)
  const changes = sidebar.getByRole('region', { name: 'Changes' })
  // New: the added part. Changed: the part whose words changed. Removed: the part and its one connection.
  for (const [name, count] of [
    ['New', 1],
    ['Changed', 1],
    ['Removed', 2],
  ] as const) {
    const heading = changes.getByRole('heading', { level: 4, name, exact: true })
    await expect(heading, name).toBeVisible()
    // The count is shown beside the words, and the list under the heading keeps its list role for screen readers.
    // The bead before the words holds its own copy of the word, which is not shown here, so the text ends in the word and the count.
    await expect(heading, `${name}: its count`).toHaveText(new RegExp(`${name}${count}$`))
    await expect(heading.locator('xpath=following-sibling::*[1]/descendant-or-self::ul'), `${name}: the list under it`).toHaveAttribute('role', 'list')
  }
})

test('the user words wrap as late as the agent words do, at 1211 wide', async ({ page }) => {
  const sidebar = await openNotes(page, { width: 1211, height: 800 })
  const words = answers(sidebar).locator('p[id]')
  for (let i = 0; i < (await words.count()); i++) {
    const wrap = await words.nth(i).evaluate((p) => {
      const text = p.firstChild!
      const right = p.getBoundingClientRect().right
      // The lines of the paragraph, each as the right edge of its last word and the width of the first word after it.
      const lines: { right: number; next: number }[] = []
      const range = document.createRange()
      const parts = [...(text.textContent ?? '').matchAll(/\S+/g)]
      let top = -1
      for (const part of parts) {
        range.setStart(text, part.index)
        range.setEnd(text, part.index + part[0].length)
        const rect = range.getBoundingClientRect()
        if (top >= 0 && Math.abs(rect.top - top) > 4 && lines.length > 0) lines[lines.length - 1]!.next = rect.width
        if (Math.abs(rect.top - top) > 4) lines.push({ right: rect.right, next: 0 })
        else lines[lines.length - 1]!.right = rect.right
        top = rect.top
      }
      return { style: getComputedStyle(p).textWrapStyle, early: lines.slice(0, -1).filter((l) => l.right + 4 + l.next <= right).length }
    })
    expect(wrap.style, `words ${i + 1}: no balancing of the lines`).toBe('auto')
    expect(wrap.early, `words ${i + 1}: lines that broke before the right edge`).toBe(0)
  }
})

for (const press of ['the name of a thread', 'the words of the user'] as const) {
  test(`a press on ${press} shows the part on the map`, async ({ page }) => {
    const sidebar = await openNotes(page)
    const item = itemOf(sidebar, DECLINED)
    const selected = page.locator('[data-card][data-selected]')
    await expect(selected).toHaveCount(0)
    await (press === 'the name of a thread' ? item.locator('[data-thread]') : item.getByText(DECLINED, { exact: true })).click()
    await expect(selected).toHaveCount(1)
    // The panel stays on the notes, as a press on the words did before.
    await expect(sidebar.getByRole('heading', { level: 2, name: 'Notes', exact: true })).toBeVisible()
  })
}
