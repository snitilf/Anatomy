/// <reference lib="dom" />
/**
 * A normal board opens with its lines drawn. At 1024x768 the map is a short, wide room, and a board of 13 parts fits it at
 * a zoom close to the far-view threshold; it must open as a map of cards and lines, not as blocks with the lines hidden.
 */
import { readFileSync } from 'node:fs'
import { expect, test } from './test.ts'
import { open, viewport } from './helpers.ts'
import { FAR_ENTER, FAR_EXIT } from '../src/canvas/far.ts'

const FILE = 'e2e/fixtures/thirteen-parts.board.json'
const raw = JSON.parse(readFileSync(FILE, 'utf8')) as { components: unknown[]; relationships: unknown[] }

test.use({ viewport: { width: 1024, height: 768 } })

test('a board of 13 parts opens at 1024x768 with every line drawn', async ({ page }) => {
  expect(raw.components).toHaveLength(13)
  await open(page, FILE)
  const zoom = Number.parseFloat(/scale\(([\d.]+)\)/.exec(await viewport(page))?.[1] ?? 'NaN')
  // The band that the fix is for. The cards alone fit at 0.467, and the cards with the far-view routes at 0.441, which was
  // below FAR_ENTER, so the box with the routes opened in the far view.
  expect(zoom).toBeGreaterThanOrEqual(FAR_ENTER)
  expect(zoom).toBeLessThan(FAR_EXIT)
  await expect(page.locator('[data-detail]').first()).not.toHaveAttribute('data-detail', 'far')
  // A label with no room at this zoom may be left out, and the map says so, but no line is.
  await expect(page.getByTestId('hidden-detail')).not.toContainText(/line/i)
  await expect(page.locator('.react-flow__edge')).toHaveCount(raw.relationships.length)
})
