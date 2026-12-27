/// <reference lib="dom" />
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile as writeDiskFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from './test.ts'
import { cards, drawCircle, notesButton, sendButton, settleMap, showNotes, standInFileText, writeStandInFile, standInFolder } from './helpers.ts'
import type { Page } from '@playwright/test'

// The key src/workspace/testFolder.ts reads: a stand-in repository folder kept in localStorage.
const KEY = 'anatomy:test-folder'
const PROMPT =
  'Answer every open item in .anatomy/feedback.json. List them with `node .anatomy/anatomy.mjs feedback`, change the board with `node .anatomy/anatomy.mjs apply`, and check it with `node .anatomy/anatomy.mjs validate`. The rules are in .anatomy/README.md.'

interface FeedbackFile {
  id: string
  baseRevision: number
  items: { id: string; type: string; text?: string; about?: { id: string }; encloses?: { id: string }[] }[]
  withdrawn: string[]
}

/** Copies the stand-in folder to disk and runs the `anatomy.mjs` that the app wrote there, as an agent would. */
async function runTool(page: Page, args: string[]): Promise<{ code: number; stdout: string }> {
  const files = await page.evaluate((key) => (JSON.parse(localStorage.getItem(key) ?? '{}') as { files: Record<string, { text: string }> }).files, KEY)
  const dir = await mkdtemp(join(tmpdir(), 'anatomy-e2e-'))
  try {
    await mkdir(join(dir, '.anatomy', 'guide'), { recursive: true })
    for (const [name, file] of Object.entries(files)) await writeDiskFile(join(dir, '.anatomy', name), file.text)
    try {
      return { code: 0, stdout: (await promisify(execFile)(process.execPath, ['.anatomy/anatomy.mjs', ...args], { cwd: dir })).stdout }
    } catch (error) {
      const failed = error as { code: number; stdout: string }
      return { code: failed.code, stdout: failed.stdout }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const feedback = async (page: Page) => JSON.parse((await standInFileText(page, 'feedback.json')) ?? 'null') as FeedbackFile

async function addNote(page: Page, kind: 'Note' | 'Question', text: string) {
  const panel = page.getByRole('complementary')
  // The kind and Add show while the field has focus.
  await panel.getByRole('textbox', { name: /^Add a (note|question)$/ }).click()
  await panel.getByRole('radio', { name: kind }).check()
  await panel.getByRole('textbox', { name: kind === 'Note' ? 'Add a note' : 'Add a question' }).fill(text)
  await panel.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(panel.getByText(text).first()).toBeVisible()
}

test('send to the agent, get answers in the next revision, dismiss, restore, and nothing is dropped on a second send', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const boardText = await readFile('e2e/fixtures/url-shortener.board.json', 'utf8')
  await standInFolder(page, boardText, 'shortener')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)
  await expect(notesButton(page)).toHaveAccessibleName('Notes')

  const panelTop = async () => (await page.getByRole('complementary').locator('[data-scroll]').boundingBox())!.y
  const scrollTopBefore = await panelTop()

  // A question about the board.
  await addNote(page, 'Question', 'Where are the short codes kept?')

  // A circle around two cards.
  const map = (await page.locator('.react-flow').boundingBox())!
  const shown = (await cards(page)).filter(
    (c) => c.x > map.x + 10 && c.x + c.width < map.x + map.width - 20 && c.y > map.y + 10 && c.y + c.height < map.y + map.height - 120,
  )
  const [a, b] = shown
  if (!a || !b) throw new Error('the board needs two cards in view')
  await drawCircle(
    page,
    { x: Math.min(a.x, b.x) - 16, y: Math.min(a.y, b.y) - 16 },
    { x: Math.max(a.x + a.width, b.x + b.width) + 16, y: Math.max(a.y + a.height, b.y + b.height) + 16 },
  )
  await expect(page.locator('[data-mark]')).toHaveCount(1)
  await page.keyboard.press('Escape')

  // A note on a connection, which asks for its end to move to another part.
  // Moving the end of a connection must leave its old end with another connection, or the board would end with a part joined to nothing.
  const all = (JSON.parse(boardText) as { relationships: { id: string; from: string; to: string }[] }).relationships
  const movable = all.filter((r) => all.filter((x) => x.from === r.to || x.to === r.to).length > 1).map((r) => r.id)
  const line = await page.evaluate((movable) => {
    const map = document.querySelector('.react-flow')?.getBoundingClientRect()
    const label = [...document.querySelectorAll<HTMLElement>('[data-label][data-edge]:not([data-hidden])')].find((l) => {
      const r = l.getBoundingClientRect()
      return (
        movable.includes(l.dataset.edge ?? '') &&
        map &&
        r.left > map.left + 20 &&
        r.right < map.right - 20 &&
        r.top > map.top + 20 &&
        r.bottom < map.bottom - 120
      )
    })
    return label ? { id: label.dataset.edge ?? '', ends: (label.dataset.ends ?? '').split(' ') } : undefined
  }, movable)
  if (!line) throw new Error('no connection label in view')
  await page.locator(`[data-label][data-edge="${line.id}"]`).click()
  const other = (await cards(page)).find((c) => !line.ends.includes(c.id))
  if (!other) throw new Error('no free card')
  await addNote(page, 'Note', 'Point this connection at another part.')
  await page.keyboard.press('Escape')

  // The button counts what is new, and the page of the notes lists it, over Send.
  await expect(notesButton(page)).toHaveAccessibleName('Notes 3 (3 not sent)')
  await page.keyboard.press('ControlOrMeta+Enter')
  const side = page.getByRole('complementary')
  const said = side.getByRole('status')
  await expect(side.getByRole('region', { name: 'Not sent' }).getByRole('listitem')).toHaveText([
    /Where are the short codes kept\?/,
    /Point this connection at another part\./,
    /Circle/,
  ])
  await side.getByRole('button', { name: 'Send 3 to agent' }).click()
  await expect(said.getByText('Sent 3 items')).toBeVisible()
  await expect(said.getByText('Prompt copied. Paste it to your agent.')).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT)
  const first = await feedback(page)
  expect(first.items.map((i) => i.type).sort()).toEqual(['note', 'question', 'shape'])
  const move = first.items.find((i) => i.type === 'note')!
  expect(move.about?.id).toBe(line.id)
  expect(first.items.find((i) => i.type === 'shape')?.encloses?.map((x) => x.id)).toEqual(expect.arrayContaining([a.id, b.id]))
  expect(await standInFileText(page, 'README.md')).toContain('`feedback-format`')
  // The topic the README points to for feedback is a file next to it, and the script prints the same text.
  const topic = (await standInFileText(page, 'guide/feedback-format.md')) ?? ''
  expect(topic).toContain('### The responses block')
  expect(await runTool(page, ['topic', 'feedback-format'])).toEqual({ code: 0, stdout: topic.slice(topic.indexOf('\n\n') + 2) })
  // The script the README names is there too, and it checks the board the agent is about to revise.
  expect(await standInFileText(page, 'anatomy.mjs')).toMatch(/^\/\/ Written by Anatomy/)
  // The test board has connections with no explanation and a long title, so the tool adds two warning lines.
  expect(await runTool(page, ['validate'])).toEqual({
    code: 0,
    stdout: expect.stringMatching(/^\.anatomy\/board\.json: valid, revision 1, 2 warnings\nrelationships: [^\n]*\ntitle: [^\n]*\n$/),
  })
  await page.keyboard.press('Escape')
  // Until the agent writes its revision, there is nothing to do, and the page says what waits.
  await expect(notesButton(page)).toHaveAccessibleName('Notes')

  // A second send before the agent answers carries the first items again.
  await addNote(page, 'Note', 'The redirect should be cached.')
  await showNotes(page)
  await expect(side.getByRole('region', { name: 'Waiting for agent' }).getByRole('listitem')).toHaveCount(3)
  // What is new and what goes again add up to what the page says it sent.
  await expect(side.getByRole('button', { name: 'Send 1 to agent', exact: true })).toBeVisible()
  await expect(side.getByText('Also sends 3 again, not answered yet.')).toBeVisible()
  await sendButton(page).click()
  await expect(said.getByText('Sent 4 items')).toBeVisible()
  const second = await feedback(page)
  expect(second.id).not.toBe(first.id)
  expect(second.items.map((i) => i.id).sort()).toEqual(
    [...first.items.map((i) => i.id), second.items.find((i) => i.text === 'The redirect should be cached.')!.id].sort(),
  )
  await page.keyboard.press('Escape')

  // The agent writes revision 2: it moves the connection, answers the question, and declines the circle.
  const shape = first.items.find((i) => i.type === 'shape')!
  const question = first.items.find((i) => i.type === 'question')!
  const next = JSON.parse(boardText) as { revision: number; relationships: { id: string; to: string }[]; responses?: unknown }
  next.revision = 2
  next.relationships = next.relationships.map((r) => (r.id === line.id ? { ...r, to: other.id } : r))
  next.responses = {
    respondsTo: second.id,
    items: [
      { feedbackId: move.id, status: 'adopted', text: 'The call goes there now.', changed: [line.id] },
      { feedbackId: question.id, status: 'answered', text: 'In the link store.', changed: [] },
      { feedbackId: shape.id, status: 'declined', text: 'They are separate on purpose.', changed: [] },
    ],
  }
  await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
  // The agent left the second note unanswered, and the script says so before the user would notice.
  const checked = await runTool(page, ['validate'])
  expect(checked.code).toBe(0)
  // The one warning about the answers, then the one about connections with no explanation, which the test board has.
  expect(checked.stdout).toMatch(
    /^\.anatomy\/board\.json: valid, revision 2, 3 warnings\nresponses\.items: Feedback item "[a-z0-9-]+" has no answer\.\nrelationships: \d+ connections have no explanation: .*\ntitle: .*\n$/,
  )

  // The poll picks it up, and the agent's line now has the new end.
  await expect(page.getByRole('status', { name: 'Revision update' })).toContainText('3 new answers, 1 change', { timeout: 15_000 })
  await expect(page.locator(`[data-label][data-edge="${line.id}"]`)).toHaveAttribute('data-ends', `${line.ends[0]} ${other.id}`)

  // Nothing in the panel moved when the answers came.
  await expect(notesButton(page)).toBeEnabled()
  expect(await panelTop()).toBe(scrollTopBefore)

  // The notes show each answer.
  await showNotes(page)
  const review = page.getByRole('complementary')
  const answers = review.getByRole('region', { name: 'New answers' })
  await expect(answers.getByText('In the link store.')).toBeVisible()
  await expect(answers.getByText('They are separate on purpose.')).toBeVisible()
  // What left the map is with them, last, with nothing to decide: what the agent took over, and the circle it declined.
  const adopted = answers.getByRole('listitem').filter({ hasText: 'The call goes there now.' })
  await expect(answers.getByRole('listitem')).toContainText(['In the link store.', 'The call goes there now.', 'They are separate on purpose.'])
  await expect(adopted.getByRole('button', { name: 'Keep' })).toHaveCount(0)
  await expect(adopted.getByText('Done', { exact: true })).toBeVisible()
  // The head of an adopted item is no button, and it is as high as the head of an open answer and starts where its item starts.
  const [item, head, open] = await Promise.all([
    adopted.boundingBox(),
    adopted.locator('p').first().boundingBox(),
    answers.locator('[data-thread]').first().boundingBox(),
  ])
  expect(head!.height).toBe(open!.height)
  expect(head!.y).toBe(item!.y)

  // Dismiss the answered question: it waits with the older ones.
  await answers.getByRole('listitem').filter({ hasText: 'In the link store.' }).getByRole('button', { name: 'Dismiss' }).click()
  await review.getByRole('button', { name: /^Older/ }).click()
  const archived = review.getByRole('listitem').filter({ hasText: 'In the link store.' })
  // Delete removes it for good, and the toast's Undo brings it back.
  await archived.getByRole('button', { name: 'Delete' }).click()
  await expect(archived).toHaveCount(0)
  await page.locator('[data-sonner-toast]').filter({ hasText: 'Question deleted' }).getByRole('button', { name: 'Undo', exact: true }).click()
  // The group stays open: the panel remembers it.
  await expect(archived).toHaveCount(1)

  // The declined circle left the map with its answer, and comes back from there.
  await expect(page.locator('[data-mark]')).toHaveCount(0)
  await answers.getByRole('listitem').filter({ hasText: 'They are separate on purpose.' }).getByRole('button', { name: 'Restore circle' }).click()
  await expect(page.locator('[data-mark]')).toHaveCount(1)

  // Undo takes the restore back, and redo brings it again.
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('[data-mark]')).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(page.locator('[data-mark]')).toHaveCount(1)

  // Nothing new since the last send. The note with no answer stays sent, not new.
  await showNotes(page)
  await expect(side.getByText(/^Waiting for \d+ answers?\.$/)).toBeVisible()
  await expect(side.getByText('Paste the prompt to your agent if you have not yet.')).toBeVisible()
  await expect(side.getByText('Nothing new to send.')).toHaveCount(0)
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await side.getByRole('button', { name: 'Copy prompt' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(PROMPT)

  // Send again writes the file once more with every item that has no answer.
  const before = await feedback(page)
  await side.getByRole('button', { name: 'Send again' }).click()
  await expect(said.getByText(/^Sent \d+ items?$/)).toBeVisible()
  const again = await feedback(page)
  expect(again.id).not.toBe(before.id)
  expect(again.items.length).toBeGreaterThan(0)
})
