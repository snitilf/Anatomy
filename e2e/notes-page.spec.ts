/// <reference lib="dom" />
/**
 * One place for the notes (D392): one button in the bar, one page in the panel with every item of the user on it exactly
 * once, in the order of what needs the user first, and Send at its foot.
 */
import type { Page } from '@playwright/test'
import { settleMap, standInFileText } from './helpers.ts'
import { everyState, fingerprintValue, RELINK_TEXT, seedFolder, SHORTENER } from './states.ts'
import { expect, test } from './test.ts'
import { readFile } from 'node:fs/promises'

const bar = (page: Page) => page.getByRole('banner')
const notesButton = (page: Page) => bar(page).getByRole('button', { name: /^Notes/ })
const panel = (page: Page) => page.getByTestId('inspector')
const sections = (page: Page) => panel(page).locator('section > div h3')
const names = async (page: Page) => (await sections(page).allTextContents()).map((s) => s.trim())
const send = (page: Page, count: number) => panel(page).getByRole('button', { name: `Send ${count} to agent`, exact: true })
const feedback = async (page: Page) => JSON.parse((await standInFileText(page, 'feedback.json')) ?? 'null') as { items: { id: string }[] } | null

const CIRCLE = { id: 'mark-loose001', kind: 'ellipse', createdAt: '2026-11-14T00:00:00.000Z', x: -900, y: -900, width: 40, height: 40 }
const settled = (id: string, text: string) => ({
  type: 'note',
  item: { id, kind: 'note', text, target: { type: 'board' }, targetFingerprint: 'x', createdAt: CIRCLE.createdAt, updatedAt: CIRCLE.createdAt },
  response: { respondsTo: 'feedback-older001', status: 'answered', text: 'Long ago.', changed: [] },
  archivedAt: CIRCLE.createdAt,
})

/** A board with an item in every state: three answers, three that are not sent, one that waits, a loose drawing, and two older ones. */
async function openEvery(page: Page, change: (board: Awaited<ReturnType<typeof everyState>>['board']) => object = () => ({})) {
  const { board, layer } = await everyState()
  const more = change(board)
  const kept = { ...(layer.notes[2] as object), id: 'note-kept00001', text: 'A question whose answer was kept' }
  const response = { respondsTo: 'feedback-state01', status: 'answered', text: 'Keep it so.', changed: [] }
  await seedFolder(page, JSON.stringify(board), {
    ...layer,
    ...more,
    notes: [...layer.notes, kept],
    marks: [CIRCLE],
    answers: [...layer.answers, { id: 'note-kept00001', response }],
    kept: ['note-kept00001'],
    archive: [settled('note-older0001', 'A note that was dismissed')],
    sent: { ...layer.sent, items: [...layer.sent.items, { id: 'note-kept00001', fingerprint: fingerprintValue(kept) }] },
  })
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)
}

test.use({ viewport: { width: 1440, height: 900 } })

test('the bar has one button for the notes, with a count of what the user can act on', async ({ page }) => {
  await openEvery(page)
  await expect(bar(page).getByRole('button', { name: /Review|Send to agent/ })).toHaveCount(0)
  await expect(notesButton(page)).toHaveAccessibleName('Notes 6 (3 new answers, 3 not sent)')
  await expect(notesButton(page)).toHaveAttribute('aria-pressed', 'false')
  await notesButton(page).click()
  await expect(panel(page).getByRole('heading', { level: 2, name: 'Notes', exact: true })).toBeVisible()
  await expect(notesButton(page)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await notesButton(page).click()
  await expect(notesButton(page)).toHaveAttribute('aria-pressed', 'false')
})

test('every item stands on the page once, what needs the user first and what is settled closed', async ({ page }) => {
  await openEvery(page)
  await notesButton(page).click()
  await expect(send(page, 3)).toBeVisible()
  await expect.poll(() => names(page)).toEqual(['New answers3', 'Not sent3', 'Not finished1', 'Waiting for agent1', 'Older2'])
  const older = panel(page).getByRole('button', { name: /^Older/ })
  await expect(older).toHaveAttribute('aria-expanded', 'false')
  await older.click()
  for (const words of [
    'Note that has not been sent',
    'Note that was sent',
    'Question the agent answered',
    'Note the agent adopted',
    'Note the agent declined',
    'Note on a part that changed',
    RELINK_TEXT,
    'A question whose answer was kept',
    'A note that was dismissed',
  ])
    await expect(panel(page).getByText(words, { exact: true }), words).toHaveCount(1)
  // The page of the board has no second list of them.
  await panel(page).getByRole('button', { name: 'Close notes' }).click()
  await expect(panel(page).getByRole('region', { name: 'Walkthroughs' })).toBeVisible()
  await expect(panel(page).getByText('Note that has not been sent')).toHaveCount(0)
  await expect(panel(page).getByText('Note that was sent')).toHaveCount(0)
})

test('with no notes at all the page says what to do, and has no section and no Send', async ({ page }) => {
  await seedFolder(page, await readFile(SHORTENER, 'utf8'), null)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(notesButton(page)).toHaveAccessibleName('Notes')
  await notesButton(page).click()
  await expect(panel(page).getByText('No notes yet. Write one on the board or on a part, then send it from here.')).toBeVisible()
  await expect.poll(() => names(page)).toEqual([])
  await expect(panel(page).getByRole('button', { name: /^Send/ })).toHaveCount(0)
})

test('Mod+Enter and Enter send, the page says so, and what went waits for the agent', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await openEvery(page)
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(send(page, 3)).toBeFocused()
  await expect(panel(page).getByText('Also sends 1 again, not answered yet.')).toBeVisible()
  // The two numbers beside each other, 3 new and 1 again, add up to what the page says it sent.
  const numberIn = async (words: RegExp) => Number(/\d+/.exec(await panel(page).getByText(words).innerText())![0])
  const total = (await numberIn(/^Send \d+ to agent$/)) + (await numberIn(/^Also sends \d+ again/))
  await page.keyboard.press('Enter')
  await expect(panel(page).getByText(`Sent ${total} items`)).toBeVisible()
  await expect(panel(page).getByRole('status').filter({ hasText: 'Prompt copied. Paste it to your agent.' })).toBeFocused()
  expect((await feedback(page))?.items).toHaveLength(4)
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Answer every open item in .anatomy/feedback.json')
  await expect.poll(() => names(page)).toEqual(['New answers3', 'Not finished1', 'Waiting for agent4', 'Older2'])
  await expect(notesButton(page)).toHaveAccessibleName('Notes 3 (3 new answers)')
  // The words on the drawing that was left out, then it goes too.
  await panel(page).getByRole('region', { name: 'Not finished' }).getByRole('button', { name: 'Add a note to send' }).click()
  await panel(page).getByRole('textbox', { name: 'Note' }).fill('What is this corner for?')
  await panel(page).getByRole('button', { name: /^Save/ }).click()
  await expect(notesButton(page)).toHaveAccessibleName('Notes 4 (3 new answers, 1 not sent)')
  // Escape closes the page, and the focus is on the button that opened it.
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(send(page, 1)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(panel(page).getByRole('heading', { level: 2, name: 'Notes', exact: true })).toHaveCount(0)
  await expect(notesButton(page)).toBeFocused()
})

test('at 200% zoom Send stands under what it says, so every line stays whole', async ({ page }) => {
  await openEvery(page)
  await page.setViewportSize({ width: 720, height: 450 })
  await notesButton(page).click()
  await expect(send(page, 3)).toBeInViewport({ ratio: 1 })
  for (const words of ['Copies a prompt for your agent.', 'Also sends 1 again, not answered yet.', 'Leaves out 1 not finished']) {
    const line = panel(page).getByText(words, { exact: true })
    const lines = () =>
      line.evaluate((el) => {
        const range = document.createRange()
        range.selectNodeContents(el)
        return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size
      })
    await expect.poll(lines, words).toBe(1)
    const box = (await line.boundingBox())!
    expect(box.y + box.height, words).toBeLessThanOrEqual((await send(page, 3).boundingBox())!.y)
  }
})

test('a prompt that the browser could not copy is shown, so it can be copied by hand', async ({ page }) => {
  await openEvery(page)
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) }, configurable: true })
    document.execCommand = () => false
  })
  await page.keyboard.press('ControlOrMeta+Enter')
  await send(page, 3).click()
  await expect(panel(page).getByText('Copy this prompt for your agent.')).toBeVisible()
  await expect(panel(page).getByLabel('Prompt', { exact: true })).toContainText('Answer every open item')
})

test('the search finds the page by its name and by both old ones', async ({ page }) => {
  await openEvery(page)
  for (const words of ['notes', 'review', 'send to agent']) {
    await page.keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    await menu.getByRole('combobox').fill(words)
    await menu.getByRole('option', { name: /^Go to Notes/ }).click()
    await expect(send(page, 3)).toBeVisible()
    await panel(page).getByRole('button', { name: 'Close notes' }).click()
  }
})

/** What is off the edges and the gaps of the page of the notes. Boxes and texts are read in one pass, of what is in view or not. */
const offTheLines = (page: Page) =>
  panel(page).evaluate((el) => {
    const off: string[] = []
    const wrong = (what: string, is: number, should: readonly number[]) => {
      if (!should.some((n) => Math.abs(is - n) <= 0.75)) off.push(`${what}: ${Math.round(is * 10) / 10} and not ${should.join(' or ')}`)
    }
    /** Where the first words of an element start. */
    const words = (node: Node) => {
      const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
      const range = document.createRange()
      for (let at = node.nodeType === Node.TEXT_NODE ? node : text.nextNode(); at; at = text.nextNode()) {
        range.selectNodeContents(at)
        const [first] = range.getClientRects()
        if (first && first.width > 1) return first.left
      }
      return Number.NaN
    }
    const edge = words(el.querySelector('h2')!) + 60
    for (const glyph of el.querySelectorAll('svg[data-state]'))
      wrong(`from the symbol to "${glyph.parentElement!.textContent}"`, words(glyph.nextSibling!) - glyph.getBoundingClientRect().right, [4])

    const acts = /^(Keep$|Still true|Attach to|Delete|Restore|Add a note)/
    for (const item of el.querySelectorAll('section:not([aria-label="Changes"]) li')) {
      const speaker = item.querySelector('[data-from]')
      const lines = [...item.querySelectorAll('p, button:not([aria-label^="Edit"], [aria-label^="Delete"]), div > span:not([data-from])')]
        .filter((e) => e.getBoundingClientRect().width > 1 && !e.parentElement!.closest('button, p'))
        .map((e) => ({ e, box: e.getBoundingClientRect(), says: e.textContent.slice(0, 30), act: acts.test(e.textContent) }))
        .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left)
        // Things beside each other are one line, and the first of them stands on the edge.
        .filter((line, i, all) => i === 0 || line.box.top >= all[i - 1]!.box.bottom - 8)
      lines.forEach(({ e, box, says, act }, i) => {
        // A button with a box stands on the edge with it, and the name of the item stands over the word You.
        const boxed = act && !getComputedStyle(e).borderTopColor.endsWith(', 0)')
        const name = speaker && e.compareDocumentPosition(speaker) & Node.DOCUMENT_POSITION_FOLLOWING
        if (!name) wrong(`the left edge of "${says}"`, boxed ? box.left : (e.querySelector('svg')?.getBoundingClientRect().left ?? words(e)), [edge])
        // The word You is higher than the small line it may stand beside, and belongs to it.
        const above = lines[i - 1]
        const said = speaker!.getBoundingClientRect()
        const bottom = above && (above.box.top < said.bottom && said.top < above.box.bottom ? Math.max(above.box.bottom, said.bottom) : above.box.bottom)
        if (bottom !== undefined) wrong(`from "${above!.says}" to "${says}"`, box.top - bottom, act ? [8] : [4, 8, 12])
      })
    }
    const changes = el.querySelector('section[aria-label="Changes"]')!
    for (const line of changes.querySelectorAll('p, li, [aria-expanded="false"]'))
      wrong(`the left edge of the change "${line.textContent}"`, words(line), [
        words([...changes.querySelector('h4')!.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)!),
      ])
    return off
  })

test('every kind of item has one gap after a symbol, one step between lines, and one left edge', async ({ page }) => {
  await openEvery(page, (board) => {
    const reviewed = structuredClone(board)
    for (const c of board.components) c.summary += ' Changed.'
    const items = [{ feedbackId: 'note-state03', status: 'adopted', text: 'The agent adopted it.', changed: board.components.slice(0, 2).map((c) => c.id) }]
    Object.assign(board, { title: 'Another title', responses: { respondsTo: 'feedback-state01', items } })
    return { reviewed }
  })
  await panel(page).getByRole('textbox', { name: 'Add a note' }).fill('Half a thought')
  await panel(page).getByRole('textbox', { name: 'Add a note' }).blur()
  await notesButton(page).click()
  await panel(page)
    .getByRole('button', { name: /^Older/ })
    .click()
  await expect(panel(page).getByText('A note that was dismissed')).toBeVisible()
  await expect(panel(page).getByRole('region', { name: 'Not finished' }).getByText('Half a thought')).toBeVisible()
  await expect(panel(page).getByText('Title, goal or scope changed.')).toBeVisible()
  expect(await offTheLines(page)).toEqual([])
})
