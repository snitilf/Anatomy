import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { settleMap } from './helpers.ts'
import type { Locator, Page } from '@playwright/test'
import { everyState, fingerprintPart, NOTE_STATES, RELINK_TEXT, seedFolder } from './states.ts'

async function openStates(page: Page) {
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)
}

const glyphOf = (scope: Locator) => scope.locator('svg[data-state]').first()

test('an item shows the same glyph on the map, in the sidebar, in Send, and on the Overview', async ({ page }) => {
  await openStates(page)
  const sidebar = page.getByRole('complementary')
  const showAll = sidebar.getByRole('button', { name: /^Show all/ })
  if (await showAll.count()) await showAll.click()

  // Sent: the part's badge on the map, the Yours row, the line in Send about items sent before, and the Overview part row.
  const badge = page.locator('.react-flow__node-card[data-id="visitor-browser"]').getByRole('img', { name: /from you/ })
  await expect(glyphOf(badge)).toHaveAttribute('data-state', 'sent')
  await expect(glyphOf(sidebar.getByRole('button', { name: /Note that was sent/ }))).toHaveAttribute('data-state', 'sent')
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

  // Not sent: the same on the map, in the sidebar, and on the Overview in the part row and in Needs you.
  await expect(glyphOf(overview.locator('[data-row="part:web-form"]'))).toHaveAttribute('data-state', 'unsent')
  await expect(glyphOf(overview.getByRole('listitem').filter({ hasText: /not sent/ }))).toHaveAttribute('data-state', 'unsent')
})

for (const { part, state, text } of NOTE_STATES) {
  test(`a note that is ${state} has one glyph on its part's badge, its sidebar row, and its Overview row`, async ({ page }) => {
    await openStates(page)
    const sidebar = page.getByRole('complementary')
    const showAll = sidebar.getByRole('button', { name: /^Show all/ })
    if (await showAll.count()) await showAll.click()
    const badge = page.locator(`.react-flow__node-card[data-id="${part}"]`).getByRole('img', { name: /from you/ })
    await expect(glyphOf(badge)).toHaveAttribute('data-state', state)
    await expect(glyphOf(sidebar.getByRole('button', { name: new RegExp(text) }))).toHaveAttribute('data-state', state)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    const label = page.getByTestId('overview').locator(`[data-row="part:${part}"]`)
    await expect(glyphOf(label)).toHaveAttribute('data-state', state)
  })
}

test('a note whose part was removed, and a broken link, show the relink glyph in the sidebar and on the Overview', async ({ page }) => {
  await openStates(page)
  const sidebar = page.getByRole('complementary')
  const showAll = sidebar.getByRole('button', { name: /^Show all/ })
  if (await showAll.count()) await showAll.click()
  await expect(glyphOf(sidebar.getByRole('button', { name: new RegExp(RELINK_TEXT) }))).toHaveAttribute('data-state', 'relinking')
  await expect(glyphOf(sidebar.getByRole('button', { name: /Broken link/ }))).toHaveAttribute('data-state', 'relinking')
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
    schemaVersion: 2,
    boardId: board.id,
    positions: {},
    sizes: {},
    links: [],
    proposals: [],
    reconnects: [],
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
    { id: 'mark-rect0001', kind: 'rect', x: -4000, y: -4000, width: 12000, height: 12000, createdAt: AT },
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
  await page.getByRole('button', { name: 'Open folder' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)

  const sidebar = page.getByRole('complementary')
  const send = page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })
  const overview = () => page.getByTestId('overview')
  await expect(sidebar.getByRole('button', { name: 'Yours 2' })).toBeVisible()
  await expect(send).toHaveAccessibleName('Send to agent, 2 new')

  const row = sidebar.getByRole('button', { name: /Drawing/ })
  await expect(row).toContainText('Left out')
  const glyph = row.locator('svg[data-state="skipped"]')
  await expect(glyph).toHaveCount(1)
  const colors = await glyph.evaluate((el) => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--fg-3)'
    document.body.append(probe)
    const want = getComputedStyle(probe).color
    probe.remove()
    return { got: getComputedStyle(el).color, want }
  })
  expect(colors.got).toBe(colors.want)
  await glyph.hover()
  await expect(page.getByRole('tooltip')).toHaveText('It has no note and touches nothing.')

  await send.click()
  const popover = page.getByRole('dialog', { name: 'Send to agent' })
  await expect(popover).toContainText('1 item left out. It has no note and touches nothing.')
  await popover.getByRole('button', { name: 'Show' }).click()
  await expect(sidebar.locator('dl > div', { has: page.getByText('Status', { exact: true }) })).toContainText('Left out')

  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(overview()).toContainText('2 items not sent')
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()

  // A note on the stroke gives it a meaning, so it is sent: all three numbers read 3.
  await sidebar.getByRole('textbox', { name: 'Note' }).fill('A sketch of a cache')
  await sidebar.getByRole('textbox', { name: 'Note' }).blur()
  await expect(send).toHaveAccessibleName('Send to agent, 3 new')
  await sidebar
    .getByRole('button', { name: /^Board|Back/ })
    .first()
    .click()
  await expect(sidebar.getByRole('button', { name: 'Yours 3' })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: /A sketch of a cache/ }).locator('svg[data-state="unsent"]')).toHaveCount(1)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(overview()).toContainText('3 items not sent')
})
