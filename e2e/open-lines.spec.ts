/// <reference lib="dom" />
/**
 * A normal board opens with its lines drawn. At 880x670 the map is a short, wide room, and a board of 13 parts fits it at
 * a zoom close to the far-view threshold; it must open as a map of cards and lines, not as blocks with the lines hidden.
 */
import { readFileSync } from 'node:fs'
import { expect, test } from './test.ts'
import { open, viewport } from './helpers.ts'
import { FAR_ENTER, FAR_EXIT } from '../src/canvas/far.ts'

const FILE = 'e2e/fixtures/thirteen-parts.board.json'
const raw = JSON.parse(readFileSync(FILE, 'utf8')) as { components: unknown[]; relationships: unknown[] }

test.use({ viewport: { width: 880, height: 670 } })

test('a board of 13 parts opens at 880x670 with every line drawn', async ({ page }) => {
  expect(raw.components).toHaveLength(13)
  await open(page, FILE)
  const zoom = Number.parseFloat(/scale\(([\d.]+)\)/.exec(await viewport(page))?.[1] ?? 'NaN')
  // The band that the fix is for. The cards alone fit at 0.464, a little above FAR_ENTER, and a box that holds the far-view
  // routes as well fits below it, so it would open in the far view.
  expect(zoom).toBeGreaterThanOrEqual(FAR_ENTER)
  expect(zoom).toBeLessThan(FAR_EXIT)
  await expect(page.locator('[data-detail]').first()).not.toHaveAttribute('data-detail', 'far')
  // A label with no room at this zoom may be left out, and the map says so, but no line is.
  await expect(page.getByTestId('hidden-detail')).not.toContainText(/line/i)
  await expect(page.locator('.react-flow__edge')).toHaveCount(raw.relationships.length)
})

test('no line of thirteen parts runs beside the border of Routing for long, and closed sits on or beside its line (D256)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, FILE)
  const board = raw as unknown as { components: { id: string; group?: string }[] }
  const inRouting = new Set(board.components.filter((c) => c.group === 'routing').map((c) => c.id))
  const foreign = (raw as unknown as { relationships: { id: string; from: string; to: string }[] }).relationships
    .filter((r) => !inRouting.has(r.from) && !inRouting.has(r.to))
    .map((r) => r.id)
  const found = await page.evaluate(
    async ({ ids, label }) => {
      const area = document.querySelector('.react-flow__node-group-area[data-id="group:routing"]')!.firstElementChild!.getBoundingClientRect()
      // A point of a line in map units, and the map unit in screen px.
      const sample = (id: string) => {
        const path = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${CSS.escape(id)}"] path.react-flow__edge-path`)!
        const m = path.getScreenCTM()!
        const out: { x: number; y: number }[] = []
        for (let l = 0; l <= path.getTotalLength(); l += 2) {
          const p = path.getPointAtLength(l)
          out.push({ x: p.x * m.a + m.e, y: p.y * m.d + m.f })
        }
        return { points: out, scale: m.a }
      }
      const runs: string[] = []
      for (const id of ids) {
        const { points, scale } = sample(id)
        // Points of this line within 8px outside a border, alongside it, 2px of the map each.
        const lane = (v: number, edge: number, outside: 1 | -1) => {
          const d = (outside === 1 ? v - edge : edge - v) / scale
          return d > 3 && d < 12
        }
        const count = (hit: (p: { x: number; y: number }) => boolean) => points.filter(hit).length * 2
        const inX = (p: { x: number }) => p.x > area.left && p.x < area.right
        const inY = (p: { y: number }) => p.y > area.top && p.y < area.bottom
        const along = [
          count((p) => inX(p) && lane(p.y, area.top, -1)),
          count((p) => inX(p) && lane(p.y, area.bottom, 1)),
          count((p) => inY(p) && lane(p.x, area.left, -1)),
          count((p) => inY(p) && lane(p.x, area.right, 1)),
        ]
        if (Math.max(...along) > 24) runs.push(`${id}: ${Math.max(...along)}px`)
      }
      const pill = document.querySelector<HTMLElement>(`[data-label][data-edge="${label}"]`)!
      const own = sample(label)
      const box = pill.querySelector('[data-cutout]')!.getBoundingClientRect()
      const onIt = own.points.some((p) => p.x > box.left && p.x < box.right && p.y > box.top && p.y < box.bottom)
      const reach = (p: { x: number; y: number }) => Math.hypot(Math.max(box.left - p.x, 0, p.x - box.right), Math.max(box.top - p.y, 0, p.y - box.bottom))
      const gap = Math.min(...own.points.map(reach)) / own.scale
      // A line may touch the edge of the pill, but not run under its words.
      const over = [...document.querySelectorAll('.react-flow__edge')]
        .map((e) => e.getAttribute('data-id')!)
        .filter((id) => id !== label)
        .filter((id) => sample(id).points.some((p) => p.x > box.left + 3 && p.x < box.right - 3 && p.y > box.top && p.y < box.bottom))
      const cards = [...document.querySelectorAll('.react-flow__node-card')].filter((c) => {
        const r = c.getBoundingClientRect()
        return r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top
      }).length
      return { runs, shown: !pill.hasAttribute('data-hidden'), text: pill.textContent, onIt, gap, over, cards }
    },
    { ids: foreign, label: 'assignment-to-billing' },
  )
  expect(found.runs).toEqual([])
  expect(found.shown).toBe(true)
  expect(found.text).toContain('closed')
  // On its line, in the cutout of the pill, or beside it: the line has room for the pill since the cards are shorter.
  expect(found.gap).toBeLessThanOrEqual(6)
  expect(found.over).toEqual([])
  expect(found.cards).toBe(0)
})
