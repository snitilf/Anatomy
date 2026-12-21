import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { settleMap, showReview } from './helpers.ts'
import type { Locator, Page } from '@playwright/test'
import { STATE_WORD } from '../src/status/state.ts'
import { everyState, fingerprintPart, NOTE_STATES, RELINK_TEXT, seedFolder } from './states.ts'

async function openStates(page: Page) {
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)
}

const glyphOf = (scope: Locator) => scope.locator('svg[data-state]').first()

test('an item shows the same glyph on the map, in Send, and on the Overview', async ({ page }) => {
  await openStates(page)
  // Sent: the card on the map says it in its description, with no mark on the card. Then the line in Send about items sent before, and the Overview part row.
  const card = page.locator('.react-flow__node-card[data-id="visitor-browser"]')
  await expect(card).toHaveAttribute('aria-description', /from you, sent/)
  await expect(card.locator('svg[data-state]')).toHaveCount(0)
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Send to agent/ })
    .click()
  const popover = page.getByRole('dialog', { name: 'Send to agent' })
  await expect(glyphOf(popover.getByText(/sent before that has no answer yet/))).toHaveAttribute('data-state', 'sent')
  await page.keyboard.press('Escape')
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  const overview = page.getByTestId('overview')
  await expect(glyphOf(overview.locator('[data-row="part:visitor-browser"]'))).toHaveAttribute('data-state', 'sent')

  // Not sent: the same on the map and on the Overview in the part row and in Needs you.
  await expect(glyphOf(overview.locator('[data-row="part:web-form"]'))).toHaveAttribute('data-state', 'unsent')
  await expect(glyphOf(overview.getByRole('listitem').filter({ hasText: /not sent/ }))).toHaveAttribute('data-state', 'unsent')
})

for (const { part, state } of NOTE_STATES) {
  test(`a note that is ${state} is in its part's description on the map and has one glyph on its Overview row`, async ({ page }) => {
    await openStates(page)
    const card = page.locator(`.react-flow__node-card[data-id="${part}"]`)
    await expect(card).toHaveAttribute('aria-description', new RegExp(`from you, ${STATE_WORD[state].toLowerCase()}`))
    await expect(card.locator('svg[data-state]')).toHaveCount(0)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    const label = page.getByTestId('overview').locator(`[data-row="part:${part}"]`)
    await expect(glyphOf(label)).toHaveAttribute('data-state', state)
  })
}

test('a note whose part was removed shows the relink glyph in Review and on the Overview', async ({ page }) => {
  await openStates(page)
  await showReview(page)
  const card = page.getByRole('complementary').locator('li').filter({ hasText: RELINK_TEXT })
  await expect(card.locator('svg[data-state="relinking"]')).toHaveCount(1)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  const needs = page.getByTestId('overview').getByRole('region', { name: 'Needs you' }).or(page.getByTestId('overview').locator('[data-section="needs"]'))
  await expect(needs.locator('svg[data-state="relinking"]')).toHaveCount(1)
  await expect(needs.locator('svg[data-state="outdated"]')).toHaveCount(1)
  await expect(needs.locator('svg[data-state="answered"]')).toHaveCount(1)
})

test('a mark that Send leaves out reads Left out, and the sidebar, Send and Overview numbers agree', async ({ page }) => {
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
  const send = page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })
  const overview = () => page.getByTestId('overview')
  const waiting = sidebar.getByRole('region', { name: 'Waiting for you' })
  await expect(waiting.getByRole('listitem')).toHaveCount(2)
  await expect(send).toHaveAccessibleName('Send to agent, 2 new')

  await send.click()
  const popover = page.getByRole('dialog', { name: 'Send to agent' })
  await expect(popover).toContainText('1 item left out. It has no note and touches nothing.')
  await popover.getByRole('button', { name: 'Show' }).click()
  await expect(sidebar.locator('dl > div', { has: page.getByText('Status', { exact: true }) })).toContainText('Left out')

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(overview()).toContainText('2 not sent')
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()

  // A note on the stroke gives it a meaning, so it is sent: all three numbers read 3.
  await sidebar.getByRole('textbox', { name: 'Note' }).fill('A sketch of a cache')
  await sidebar.getByRole('textbox', { name: 'Note' }).blur()
  await expect(send).toHaveAccessibleName('Send to agent, 3 new')
  await sidebar.getByRole('button', { name: 'Back to board' }).click()
  await expect(waiting.getByRole('listitem')).toHaveCount(3)
  await expect(waiting.getByRole('button', { name: /A sketch of a cache/ })).toContainText('Not sent')
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(overview()).toContainText('3 not sent')
})
