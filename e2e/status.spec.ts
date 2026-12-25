import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { notesButton, sendButton, settleMap, showNotes } from './helpers.ts'
import type { Locator, Page } from '@playwright/test'
import { everyState, fingerprintPart, seedFolder } from './states.ts'

async function openStates(page: Page) {
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)
}

const glyphOf = (scope: Locator) => scope.locator('svg[data-state]').first()

test('an item shows the same glyph on the map, on the page of its part and in Send', async ({ page }) => {
  await openStates(page)
  // Sent: the card on the map says it in its description, with no mark on the card. Then the note on the page of its part, and what Send says once it is done.
  const card = page.locator('.react-flow__node-card[data-id="visitor-browser"]')
  await expect(card).toHaveAttribute('aria-description', /from you, sent/)
  await expect(card.locator('svg[data-state]')).toHaveCount(0)
  await card.click()
  const sidebar = page.getByTestId('inspector')
  await expect(glyphOf(sidebar.getByRole('region', { name: 'Notes' }))).toHaveAttribute('data-state', 'sent')
  await showNotes(page)
  await sendButton(page).click()
  await expect(glyphOf(sidebar.getByRole('status'))).toHaveAttribute('data-state', 'sent')
})

test('a drawing with no words says what to do, and the notes, Send and Overview numbers agree', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const AT = '2026-11-14T00:00:00.000Z'
  const text = await readFile('e2e/fixtures/refund-approval.board.json', 'utf8')
  const board = JSON.parse(text) as Parameters<typeof fingerprintPart>[0]
  const part = board.components[0]!.id
  const own: Record<string, unknown> = {
    format: 'anatomy-layer',
    schemaVersion: 3,
    boardId: board.id,
    positions: {},
    sizes: {},
    archive: [],
    answers: [],
  }
  own.notes = [
    {
      id: 'note-left0001',
      kind: 'note',
      text: 'A note on a part',
      target: { type: 'component', id: part },
      targetFingerprint: fingerprintPart(board, part),
      createdAt: AT,
      updatedAt: AT,
    },
  ]
  own.marks = [
    { id: 'mark-oval0001', kind: 'ellipse', x: -4000, y: -4000, width: 12000, height: 12000, createdAt: AT },
    {
      id: 'mark-pen00001',
      kind: 'stroke',
      points: [
        { x: -9000, y: -9000 },
        { x: -8900, y: -8950 },
      ],
      createdAt: AT,
    },
  ]
  await seedFolder(page, text, own)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)

  const sidebar = page.getByRole('complementary')
  const overview = () => page.getByTestId('overview')
  const unsent = sidebar.getByRole('region', { name: 'Not sent' }).getByRole('listitem')
  await expect(notesButton(page)).toHaveAccessibleName('Notes 2 (2 not sent)')
  await showNotes(page)
  await expect(unsent).toHaveCount(2)
  await expect(sendButton(page)).toHaveText('Send 2 to agent')
  await expect(sidebar.getByRole('button', { name: 'Leaves out 1 not finished' })).toBeVisible()
  await sidebar.getByRole('region', { name: 'Not finished' }).getByRole('button', { name: 'Add a note to send' }).click()
  await expect(sidebar.locator('dl > div', { has: page.getByText('Status', { exact: true }) })).toContainText('Add a note to send')

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(overview()).toContainText('2 notes of yours not sent')
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()

  // A note on the stroke gives it a meaning, so it is sent: all three numbers read 3.
  await sidebar.getByRole('textbox', { name: 'Note' }).fill('A sketch of a cache')
  await sidebar.getByRole('textbox', { name: 'Note' }).blur()
  await expect(notesButton(page)).toHaveAccessibleName('Notes 3 (3 not sent)')
  await showNotes(page)
  await expect(unsent).toHaveCount(3)
  await expect(unsent.filter({ hasText: 'A sketch of a cache' })).toHaveCount(1)
  await expect(sendButton(page)).toHaveText('Send 3 to agent')
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  // The number leads to the notes it counts.
  await overview().getByRole('button', { name: '3 notes of yours not sent' }).click()
  await expect(unsent).toHaveCount(3)
  await expect(sendButton(page)).toHaveText('Send 3 to agent')
})
