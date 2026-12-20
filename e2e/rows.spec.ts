/// <reference lib="dom" />
/**
 * The one row (src/app/rows.module.css), held in the browser on every real list of the app.
 * One table of lists, one loop: the fill of the pointed row and of no other, no animation on it, chosen stronger than hover,
 * the whole row is the target and rows touch, and the height is 44 / 64 (content) or 32 (menu, picker, commands).
 * A last test holds that a list that scrolls under a still pointer lights no row.
 */
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { nextFrame, open, openKept, pointAt, showSidebar, tagRows } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const FORTY = 'e2e/fixtures/forty-parts.board.json'

interface Kind {
  name: string
  /** Opens the list and returns what holds its rows. */
  setup: (page: Page) => Promise<Locator>
  /** `content`: 44 or 64 high. `nav`: 32 high. */
  size: 'content' | 'nav'
  /** The list has a chosen row of its own once it is open. */
  chosen?: boolean
  /** Rows to point at (the first ones; the loop is the same for each). */
  limit?: number
}

const overview = (page: Page) => page.getByTestId('overview')
const inspector = (page: Page) => page.getByTestId('inspector')

async function openRefund(page: Page) {
  await open(page, REFUND)
  await showSidebar(page)
}

async function toOverview(page: Page) {
  await openRefund(page)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(overview(page)).toBeVisible()
}

const KINDS: Kind[] = [
  {
    name: 'side panel parts',
    size: 'content',
    setup: async (page) => {
      await openRefund(page)
      return inspector(page)
        .locator('section, [data-group]')
        .filter({ has: page.getByRole('heading', { name: /^Parts/ }) })
        .first()
    },
  },
  {
    name: 'walkthroughs in the panel',
    size: 'content',
    setup: async (page) => {
      await openRefund(page)
      return inspector(page)
        .getByRole('list')
        .filter({ has: page.getByRole('button', { name: /^Walkthrough / }) })
        .first()
    },
  },
  {
    name: 'connections of a part',
    size: 'content',
    setup: async (page) => {
      await openRefund(page)
      await page.locator('.react-flow__node-card').first().click()
      return inspector(page)
        .locator('section, [data-group]')
        .filter({ has: page.getByRole('heading', { name: /^Connections/ }) })
        .first()
    },
  },
  {
    name: 'Review',
    size: 'content',
    setup: async (page) => {
      const { text, layer } = await everyState()
      await seedFolder(page, text, layer)
      await page.goto('/')
      await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
      await showSidebar(page)
      await inspector(page)
        .getByRole('tab', { name: /^Review/ })
        .click()
      return inspector(page)
    },
  },
  {
    name: 'Overview parts',
    size: 'content',
    setup: async (page) => {
      await toOverview(page)
      return overview(page).locator('[data-table]').first()
    },
  },
  {
    name: 'rail of the Overview',
    size: 'nav',
    chosen: true,
    setup: async (page) => {
      await toOverview(page)
      return overview(page).getByRole('navigation', { name: 'Overview' }).first()
    },
  },
  {
    name: 'title menu',
    size: 'nav',
    setup: async (page) => {
      await openRefund(page)
      await page.getByRole('banner').locator('button[aria-haspopup="dialog"]').first().click()
      const menu = page.getByRole('dialog', { name: 'Open' })
      await expect(menu).toBeVisible()
      return menu
    },
  },
  {
    name: 'picker',
    size: 'nav',
    chosen: true,
    setup: async (page) => {
      const { text, layer } = await everyState()
      await seedFolder(page, text, layer)
      await page.goto('/')
      await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
      await showSidebar(page)
      await inspector(page)
        .getByRole('tab', { name: /^Review/ })
        .click()
      await inspector(page)
        .getByRole('button', { name: /^Attach to/ })
        .first()
        .click()
      const list = page.locator('[cmdk-root]')
      await expect(list).toBeVisible()
      return list
    },
  },
  {
    name: 'search results',
    size: 'nav',
    chosen: true,
    setup: async (page) => {
      await openRefund(page)
      await page.keyboard.press('ControlOrMeta+k')
      const menu = page.getByRole('dialog', { name: 'Command menu' })
      await expect(menu).toBeVisible()
      return menu
    },
  },
]

interface Seen {
  i: number
  fill: string
  height: number
  top: number
  bottom: number
  left: number
  right: number
  chosen: boolean
  duration: string
  animated: boolean
  list: number
}

/** What each tagged row looks like now: the fill is the background of its `::before`. */
const seen = (scope: Locator): Promise<Seen[]> =>
  scope.evaluate((root) => {
    const lists = new Map<Element, number>()
    return [...root.querySelectorAll<HTMLElement>('[data-t-row]')].map((el) => {
      const before = getComputedStyle(el, '::before')
      const box = el.getBoundingClientRect()
      const list = el.closest('ul, [cmdk-group], [cmdk-list], nav') ?? root
      if (!lists.has(list)) lists.set(list, lists.size)
      return {
        i: Number(el.getAttribute('data-t-row')),
        fill: before.backgroundColor,
        height: box.height,
        top: box.top,
        bottom: box.bottom,
        left: box.left,
        right: box.right,
        chosen: el.matches("[aria-current]:not([aria-current='false']), [data-picked='true'], [data-selected='true']"),
        duration: before.transitionDuration,
        animated: document.getAnimations().some((a) => {
          const target = (a.effect as KeyframeEffect | null)?.target
          return target === el
        }),
        list: lists.get(list)!,
      }
    })
  })

const clear = (fill: string) => /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*0\s*\)$/.test(fill) || fill === 'transparent'

/** How far a fill is from the ground under it, summed over the three channels, so two fills of different hue can be compared. */
function strength(fill: string, ground: [number, number, number]): number {
  const m = /rgba?\(([^)]+)\)/.exec(fill)
  if (!m) return 0
  const [r = 0, g = 0, b = 0, a = 1] = m[1]!
    .split(/[ ,/]+/)
    .filter(Boolean)
    .map(Number)
  const over = [r, g, b].map((c, k) => c * a + ground[k]! * (1 - a))
  return over.reduce((sum, c, k) => sum + Math.abs(c - ground[k]!), 0)
}

/** The color under a row: the first ancestor with a ground of its own. */
const groundOf = (row: Locator): Promise<[number, number, number]> =>
  row.evaluate((el) => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(node).backgroundColor)
      const parts =
        m?.[1]
          ?.split(/[ ,/]+/)
          .filter(Boolean)
          .map(Number) ?? []
      if (parts.length >= 3 && (parts[3] ?? 1) > 0.9) return [parts[0]!, parts[1]!, parts[2]!] as [number, number, number]
    }
    return [0, 0, 0] as [number, number, number]
  })

for (const kind of KINDS) {
  test(`rows of ${kind.name}: one fill, no animation, whole target, one height`, async ({ page }) => {
    const scope = await kind.setup(page)
    await expect(scope).toBeVisible()
    // The pointer starts away from every row, so nothing is lit before it moves.
    await page.mouse.move(2, 2)
    await expect.poll(() => tagRows(scope)).toBeGreaterThan(0)
    const rows = page.locator('[data-t-row]')
    const count = await rows.count()
    const resting = await seen(scope)

    // Height: 44 or 64 for a content row, 32 for a row of a menu, a picker or the commands.
    for (const row of resting) {
      if (kind.size === 'content') expect([44, 64], `row ${row.i} is ${row.height} high`).toContainEqual(Math.round(row.height))
      else expect(Math.round(row.height), `row ${row.i} is ${row.height} high`).toBe(32)
      expect(row.duration, `row ${row.i} has a transition`).toMatch(/^0s(, 0s)*$/)
    }

    // Rows of one list touch: no dead gap to the next row.
    for (const [index, row] of resting.entries()) {
      const next = resting[index + 1]
      if (next && next.list === row.list && next.top >= row.bottom - 0.5) expect(next.top - row.bottom, `gap under row ${row.i}`).toBeLessThanOrEqual(1)
    }

    // The whole row is the target: the four corners, just inside, and the middle all hit the row (or what is in it).
    for (let i = 0; i < Math.min(count, 4); i++) {
      const row = rows.nth(i)
      await row.scrollIntoViewIfNeeded()
      const hit = await row.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const points = [
          [box.left + 2, box.top + 3],
          [box.right - 2, box.top + 3],
          [box.left + 2, box.bottom - 3],
          [box.right - 2, box.bottom - 3],
          [box.left + box.width / 2, box.top + box.height / 2],
        ] as const
        return points.map(([x, y]) => {
          const top = document.elementFromPoint(x, y)
          return top !== null && (el.contains(top) || top.contains(el))
        })
      })
      expect(hit, `row ${i} is a target in all its corners`).toEqual([true, true, true, true, true])
    }

    // Pointing: exactly one fill, on the pointed row, and it comes with no animation.
    const pointed = Math.min(count, kind.limit ?? 3)
    for (let i = 0; i < pointed; i++) {
      const row = rows.nth(i)
      await pointAt(page, row)
      const here = Number(await row.getAttribute('data-t-row'))
      // The next frame already holds the final fill: nothing travels toward it.
      await nextFrame(page)
      const first = await seen(scope)
      await nextFrame(page)
      await nextFrame(page)
      const later = await seen(scope)
      expect(
        first.map((r) => r.fill),
        `the fill of row ${here} is final on the first frame`,
      ).toEqual(later.map((r) => r.fill))
      expect(
        later.some((r) => r.animated),
        'a row has a running animation',
      ).toBe(false)
      const lit = later.filter((r) => !clear(r.fill) && !r.chosen)
      const target = later.find((r) => r.i === here)!
      if (!target.chosen) {
        expect(
          lit.map((r) => r.i),
          `only row ${here} is lit`,
        ).toEqual([here])
      }
      // The fill goes at once when the pointer leaves.
      await page.mouse.move(2, 2)
      await nextFrame(page)
      const gone = await seen(scope)
      expect(
        gone.filter((r) => !clear(r.fill) && !r.chosen),
        'a fill stays after the pointer left',
      ).toEqual([])
    }

    // Chosen is stronger than hover, and chosen with hover looks like chosen.
    if (kind.chosen === true) {
      const chosen = (await seen(scope)).filter((r) => r.chosen)
      expect(chosen.length, 'the list has a chosen row').toBeGreaterThan(0)
      const row = page.locator(`[data-t-row="${chosen[0]!.i}"]`)
      const ground = await groundOf(row)
      const own = chosen[0]!.fill
      const other = (await seen(scope)).find((r) => !r.chosen)
      if (other) {
        const rowOther = page.locator(`[data-t-row="${other.i}"]`)
        await pointAt(page, rowOther)
        await nextFrame(page)
        const hover = (await seen(scope)).find((r) => r.i === other.i)!.fill
        expect(strength(own, ground), 'chosen is stronger than hover').toBeGreaterThan(strength(hover, ground))
      }
      await pointAt(page, row)
      await nextFrame(page)
      await nextFrame(page)
      expect((await seen(scope)).find((r) => r.i === chosen[0]!.i)!.fill, 'chosen with the pointer on it looks like chosen').toBe(own)
    }
  })
}

test('a list that scrolls under a still pointer lights no row, and the pointer moving lights one', async ({ page }) => {
  await open(page, FORTY)
  await showSidebar(page)
  const panel = inspector(page)
  await expect.poll(() => tagRows(panel)).toBeGreaterThan(10)
  const rows = page.locator('[data-t-row]')
  await pointAt(page, rows.nth(2))
  const lit = async () => (await seen(panel)).filter((r) => !clear(r.fill) && !r.chosen).length
  await expect.poll(lit).toBe(1)
  const box = (await rows.nth(2).boundingBox())!
  await page.mouse.wheel(0, 240)
  await nextFrame(page)
  await nextFrame(page)
  await expect(page.locator(':root')).toHaveAttribute('data-scrolled-under', '')
  expect(await lit(), 'a row is lit while the list scrolls under a still pointer').toBe(0)
  // A real movement brings the hover back, on the row that is now under the pointer.
  await page.mouse.move(box.x + box.width / 2 + 3, box.y + box.height / 2 + 2, { steps: 2 })
  await expect.poll(lit).toBe(1)
})

test('the board of a test has walkthroughs to point at', async ({ page }) => {
  // Guards the table above: a board without a scenario would make the list of walkthroughs an empty loop.
  await openKept(page, await readFile(REFUND, 'utf8'))
  await showSidebar(page)
  await expect(
    inspector(page)
      .getByRole('button', { name: /^Walkthrough / })
      .first(),
  ).toBeVisible()
})
