/// <reference lib="dom" />
import { readFileSync, readdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, settleMap } from './helpers.ts'

/** A board that is not valid opens on its problems and not on a map. */
const NOT_A_MAP = ['many-errors.board.json']

const boards = [
  ...readdirSync('src/examples')
    .filter((f) => f.endsWith('.board.json'))
    .map((f) => `src/examples/${f}`),
  ...readdirSync('e2e/fixtures')
    .filter((f) => f.endsWith('.board.json') && !NOT_A_MAP.includes(f))
    .map((f) => `e2e/fixtures/${f}`),
]

const sizes = [
  { width: 1440, height: 900 },
  { width: 1211, height: 800 },
]
/** A small window puts every board that fits there in the far view. */
const SMALL = { width: 640, height: 480 }

interface Raw {
  groups: { id: string }[]
  components: { id: string; group?: string; source: { kind: string } }[]
  relationships: { id: string; from: string; to: string; label: string; source: { kind: string } }[]
}

/** What the board says, as the test needs it: which lines are planned, and the words a pair or a bundle may carry. */
function read(file: string) {
  const board = JSON.parse(readFileSync(file, 'utf8')) as Raw
  const plannedParts = new Set(board.components.filter((c) => c.source.kind === 'agent-proposal').map((c) => c.id))
  const planned = board.relationships.filter((r) => r.source.kind === 'agent-proposal' || plannedParts.has(r.from) || plannedParts.has(r.to)).map((r) => r.id)
  const words = (ids: string[]) => {
    const names = ids.map((id) => board.relationships.find((r) => r.id === id)!.label)
    return [...names, ...(ids.length > 1 ? names.map((n) => n + ' +' + (ids.length - 1)) : [])]
  }
  const pairs = new Map<string, string[]>()
  for (const r of board.relationships) {
    const key = [r.from, r.to].sort().join('|')
    pairs.set(key, [...(pairs.get(key) ?? []), r.id])
  }
  const end = (id: string) => {
    const group = board.components.find((c) => c.id === id)?.group
    return group !== undefined && board.groups.some((g) => g.id === group) ? 'group:' + group : id
  }
  const bundles = new Map<string, string[]>()
  for (const r of board.relationships) {
    const [a, b] = [end(r.from), end(r.to)].sort() as [string, string]
    if (a === b) continue
    bundles.set(a + '|' + b, [...(bundles.get(a + '|' + b) ?? []), r.id])
  }
  return {
    planned,
    byId: Object.fromEntries(board.relationships.map((r) => [r.id, r.label])),
    pairs: [...pairs.entries()].map(([key, ids]) => ({ ends: key, ids, words: words(ids) })),
    bundles: [...bundles.entries()].map(([id, ids]) => ({ id, ids, words: words(ids), planned: ids.every((i) => planned.includes(i)) })),
  }
}

/** A count or a bare number is never a label. */
const COUNT = /\b\d+ (links?|connections?)\b|^\s*\d+\s*$/

/** Zooms out until the map is in the far view. Returns false when the camera stops first: a small board has no far view in a big window. */
const zoomOutToFar = async (page: Page) => {
  const map = page.locator('[data-detail]')
  const out = page.getByRole('button', { name: 'Zoom out' })
  for (let i = 0; i < 12 && (await map.getAttribute('data-detail')) !== 'far' && (await out.isEnabled()); i++) {
    await out.click()
    await settleMap(page)
  }
  await settleMap(page)
  return (await map.getAttribute('data-detail')) === 'far'
}

/** Boards that are always large enough to have a far view at the sizes of this spec. */
const HAS_FAR = ['e2e/fixtures/sixty-parts.board.json']

const zoomToNear = async (page: Page) => {
  await page.keyboard.press('Shift+Digit0')
  await settleMap(page)
  await expect(page.locator('[data-far]')).toHaveCount(0)
}

for (const file of boards) {
  const board = read(file)
  for (const size of [...sizes, SMALL]) {
    test.describe(`${file} at ${size.width}x${size.height}`, () => {
      test.use({ viewport: size })

      test('near: the dashed lines are exactly the planned ones, and each drawn label follows the rule', async ({ page }) => {
        await open(page, file)
        await zoomToNear(page)
        const lines = await page.evaluate(() =>
          [...document.querySelectorAll<SVGPathElement>('g[data-edge] > path.react-flow__edge-path')].map((p) => ({
            id: p.closest('g[data-edge]')!.getAttribute('data-edge')!,
            dashed: getComputedStyle(p).strokeDasharray !== 'none',
          })),
        )
        expect(lines.length).toBe(Object.keys(board.byId).length)
        for (const l of lines) expect(l.dashed, `${l.id} is dashed exactly when it is planned`).toBe(board.planned.includes(l.id))
        const labels = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('[data-label]:not([data-hidden])')].map((l) => ({
            ends: (l.getAttribute('data-ends') ?? '').split(' ').sort().join('|'),
            text: (l.textContent ?? '').trim(),
          })),
        )
        for (const l of labels) {
          const pair = board.pairs.find((p) => p.ends === l.ends)
          expect(pair?.words, `the label "${l.text}"`).toContain(l.text)
          expect(l.text).not.toMatch(COUNT)
        }
        // A pair shares one label: no two drawn labels sit on the same two parts.
        expect(new Set(labels.map((l) => l.ends)).size).toBe(labels.length)
      })

      test('far: a bundle is dashed when all it holds is planned, and its words follow the rule', async ({ page }) => {
        await open(page, file)
        const far = await zoomOutToFar(page)
        if (HAS_FAR.includes(file)) expect(far, 'the far view of a large board').toBe(true)
        if (!far) return
        const bundles = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('[data-unit]')].map((u) => ({
            id: u.getAttribute('data-unit')!,
            dashed: getComputedStyle(u.querySelector('path[data-bundle]')!).strokeDasharray !== 'none',
            text: (u.querySelector('button[data-bundle]')?.textContent ?? '').trim(),
          })),
        )
        expect(bundles.length).toBe(board.bundles.length)
        for (const b of bundles) {
          const known = board.bundles.find((x) => x.id === b.id)!
          expect(b.dashed, `${b.id} is dashed exactly when every connection in it is planned`).toBe(known.planned)
          if (b.text !== '') {
            expect(known.words, `the words of ${b.id}`).toContain(b.text)
            expect(b.text).not.toMatch(COUNT)
          }
        }
      })
    })
  }
}

test.describe('a pair of lines that shares a label', () => {
  test.use({ viewport: sizes[0]! })
  for (const file of ['e2e/fixtures/refund-approval.board.json', 'e2e/fixtures/url-shortener.board.json']) {
    test(`${file}: the line with no label tells its own name when the pointer is on it`, async ({ page }) => {
      const board = read(file)
      await open(page, file)
      await zoomToNear(page)
      const quiet = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-label][data-hidden]')].map((l) => l.getAttribute('data-edge')!))
      const own = quiet.find((id) => board.pairs.some((p) => p.ids.length > 1 && p.ids.includes(id)))
      expect(own, 'the board has a pair that shares a label').toBeDefined()
      // A point on the line that no other line lies over.
      const at = await page.evaluate((id) => {
        const path = document.querySelector<SVGPathElement>(`g[data-edge="${id}"] > path.react-flow__edge-interaction`)!
        const m = path.getScreenCTM()!
        const length = path.getTotalLength()
        for (let i = 0; i < 40; i++) {
          const p = path.getPointAtLength(length * (0.5 + (i % 2 ? 1 : -1) * Math.floor((i + 1) / 2) * 0.012))
          const x = p.x * m.a + p.y * m.c + m.e
          const y = p.x * m.b + p.y * m.d + m.f
          if (document.elementFromPoint(x, y)?.closest('g[data-edge]')?.getAttribute('data-edge') === id) return { x, y }
        }
        return undefined
      }, own!)
      expect(at, 'a point of the line the pointer can reach').toBeDefined()
      const pill = page.locator(`[data-label][data-edge="${own}"]`)
      await expect(pill).toHaveCSS('opacity', '0')
      await page.mouse.move(at!.x, at!.y)
      await expect(pill).toHaveCSS('opacity', '1')
      await expect(pill).toHaveText(board.byId[own!]!)
    })
  }
})
