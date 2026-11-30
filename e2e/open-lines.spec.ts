/// <reference lib="dom" />
/**
 * A normal board opens with its lines drawn. At 1024x768 the map is a short, wide room, and a board of 13 parts fits it at
 * a zoom close to the far-view threshold; it must open as a map of cards and lines, not as blocks with the lines hidden.
 */
import { readFileSync } from 'node:fs'
import { expect, test } from './test.ts'
import { open, openStandInFolder, settleMap, viewport, writeStandInFile } from './helpers.ts'

/** The zoom below which the map shows the far view and hides its lines (`FAR_ENTER` in `src/canvas/far.ts`). */
const FAR_ENTER = 0.45
const FILE = 'e2e/fixtures/thirteen-parts.board.json'
const raw = JSON.parse(readFileSync(FILE, 'utf8')) as { components: unknown[]; relationships: unknown[] }

test.use({ viewport: { width: 1024, height: 768 } })

test('a board of 13 parts opens at 1024x768 with every line drawn', async ({ page }) => {
  expect(raw.components).toHaveLength(13)
  await open(page, FILE)
  const zoom = Number.parseFloat(/scale\(([\d.]+)\)/.exec(await viewport(page))?.[1] ?? 'NaN')
  expect(zoom).toBeGreaterThanOrEqual(FAR_ENTER)
  await expect(page.locator('[data-detail]').first()).not.toHaveAttribute('data-detail', 'far')
  await expect(page.getByTestId('hidden-detail')).toBeHidden()
  await expect(page.locator('.react-flow__edge')).toHaveCount(raw.relationships.length)
})

test('a revision banner over the map keeps the lines drawn', async ({ page }) => {
  const board = await openStandInFolder(page, FILE)
  const next = structuredClone(board)
  next.revision += 1
  next.components[0]!.summary = `${next.components[0]!.summary} Changed in this revision.`
  await writeStandInFile(page, 'board.json', JSON.stringify(next, null, 2))
  await expect(page.getByRole('status', { name: 'Revision update' })).toContainText(`Revision ${next.revision}:`, { timeout: 15_000 })
  await settleMap(page)
  const zoom = Number.parseFloat(/scale\(([\d.]+)\)/.exec(await viewport(page))?.[1] ?? 'NaN')
  expect(zoom).toBeGreaterThanOrEqual(FAR_ENTER)
  await expect(page.getByTestId('hidden-detail')).toBeHidden()
})
