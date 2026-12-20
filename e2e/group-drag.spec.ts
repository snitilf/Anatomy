/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Page, TestInfo } from '@playwright/test'
import { grabbable, nextFrame, openStandInFolder, open, settleMap, storedLayer } from './helpers.ts'

interface Board {
  groups: { id: string }[]
  components: { id: string; group?: string }[]
  relationships: { from: string; to: string }[]
  items: unknown[]
  scenarios: unknown[]
}

const SIXTEEN = 'e2e/fixtures/sixteen-parts.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'

/** The refund board cut down to this many parts, with only the groups and lines that remain. */
async function partsBoard(testInfo: TestInfo, count: number): Promise<string> {
  const board = JSON.parse(await readFile('e2e/fixtures/refund-approval.board.json', 'utf8')) as Board
  board.components = board.components.slice(0, count)
  const kept = new Set(board.components.map((c) => c.id))
  const groups = new Set(board.components.map((c) => c.group))
  board.groups = board.groups.filter((g) => groups.has(g.id))
  board.relationships = board.relationships.filter((r) => kept.has(r.from) && kept.has(r.to))
  board.items = []
  board.scenarios = []
  const file = testInfo.outputPath(`${count}-parts.board.json`)
  await writeFile(file, JSON.stringify(board))
  return file
}

interface Box {
  id: string
  left: number
  top: number
  right: number
  bottom: number
}

const boxes = (page: Page, selector: string): Promise<Box[]> =>
  page.evaluate(
    (selector) =>
      [...document.querySelectorAll<HTMLElement>(selector)].map((n) => {
        const r = n.getBoundingClientRect()
        return { id: n.dataset.id ?? '', left: r.left, top: r.top, right: r.right, bottom: r.bottom }
      }),
    selector,
  )

const cardBoxes = (page: Page) => boxes(page, '.react-flow__node-card')
const areaBoxes = (page: Page) => boxes(page, '.react-flow__node-group-area')

function overlaps(list: readonly Box[]): string[] {
  const out: string[] = []
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i]!
      const b = list[j]!
      if (a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1) out.push(`${a.id}+${b.id}`)
    }
  return out
}

/** The members of each group, from the board file, the largest group first. */
async function groupsOf(file: string): Promise<{ id: string; members: string[] }[]> {
  const board = JSON.parse(await readFile(file, 'utf8')) as Board
  return board.groups
    .map((g) => ({ id: g.id, members: board.components.filter((c) => c.group === g.id).map((c) => c.id) }))
    .filter((g) => g.members.length > 0)
    .sort((a, b) => b.members.length - a.members.length)
}

/** Where to press to take this group: its name in the near view, an empty spot of its block in the far view. */
async function handle(page: Page, group: string, how: 'name' | 'block' = 'name'): Promise<{ x: number; y: number }> {
  const spot = await page.evaluate(
    ([group, how]) => {
      if (how === 'name') {
        const name = document.querySelector<HTMLElement>(`[data-group-name="${group}"]`)
        if (!name) return null
        const r = name.getBoundingClientRect()
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
      }
      const node = document.querySelector<HTMLElement>(`.react-flow__node-group-area[data-id="group:${group}"]`)
      const area = node?.querySelector<HTMLElement>('[class*="area"]')
      if (!node || !area) return null
      const r = area.getBoundingClientRect()
      for (let fy = 0.1; fy < 1; fy += 0.1)
        for (let fx = 0.1; fx < 1; fx += 0.1) {
          const x = r.left + r.width * fx
          const y = r.top + r.height * fy
          const hit = document.elementFromPoint(x, y)
          if (hit && area.contains(hit) && !hit.closest('button, .react-flow__node-card')) return { x, y }
        }
      return null
    },
    [group, how] as const,
  )
  if (!spot) throw new Error(`no handle for ${group}`)
  return spot
}

async function slowDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 20) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps)
    await nextFrame(page)
  }
}

const delta = (before: Box[], after: Box[], id: string) => {
  const a = before.find((b) => b.id === id)!
  const b = after.find((x) => x.id === id)!
  return { x: b.left - a.left, y: b.top - a.top }
}

const same = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) < 1.5 && Math.abs(a.y - b.y) < 1.5

/** Every part of the group moved by one amount, and the rest of the map stood still (or all moved with the camera). */
function expectGroupMoved(before: Box[], after: Box[], members: readonly string[]) {
  const first = delta(before, after, members[0]!)
  for (const id of members) expect(same(delta(before, after, id), first), `${id} moved with its group`).toBe(true)
  const rest = before.map((b) => b.id).filter((id) => !members.includes(id))
  if (rest.length > 0) {
    const still = delta(before, after, rest[0]!)
    for (const id of rest) expect(same(delta(before, after, id), still), `${id} stayed where it was`).toBe(true)
  }
  return first
}

const tidyLayout = async (page: Page) => {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Tidy layout')
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  await settleMap(page)
}

test.describe('a group is dragged by its name', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('all its parts move by one amount, and a drop on another group lands free, in one undo step', async ({ page }) => {
    await open(page, SIXTEEN)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    const [mine, other] = await groupsOf(SIXTEEN)
    expect(other).toBeDefined()
    const before = await cardBoxes(page)
    const from = await handle(page, mine!.id)
    // Let go in the middle of the other group, which is no free place.
    const target = before.filter((b) => other!.members.includes(b.id))
    const to = {
      x: (Math.min(...target.map((b) => b.left)) + Math.max(...target.map((b) => b.right))) / 2,
      y: (Math.min(...target.map((b) => b.top)) + Math.max(...target.map((b) => b.bottom))) / 2,
    }
    await slowDrag(page, from, to)
    // While held, the whole group follows the pointer.
    const held = await cardBoxes(page)
    expectGroupMoved(before, held, mine!.members)
    await page.mouse.up()
    await settleMap(page)

    const after = await cardBoxes(page)
    expect(overlaps(after)).toEqual([])
    expect(overlaps(await areaBoxes(page))).toEqual([])
    const moved = expectGroupMoved(before, after, mine!.members)
    expect(Math.abs(moved.x) + Math.abs(moved.y)).toBeGreaterThan(20)
    // The layout of the group is kept.
    const a = before.find((b) => b.id === mine!.members[0])!
    for (const id of mine!.members) {
      const p = before.find((b) => b.id === id)!
      const q = after.find((b) => b.id === id)!
      const q0 = after.find((b) => b.id === mine!.members[0])!
      expect(Math.abs(q.left - q0.left - (p.left - a.left))).toBeLessThan(1.5)
      expect(Math.abs(q.top - q0.top - (p.top - a.top))).toBeLessThan(1.5)
    }

    await page.keyboard.press('ControlOrMeta+z')
    await settleMap(page)
    const undone = await cardBoxes(page)
    for (const b of before) expect(same(delta(before, undone, b.id), { x: 0, y: 0 }), `${b.id} is back`).toBe(true)

    await page.keyboard.press('ControlOrMeta+Shift+z')
    await settleMap(page)
    const redone = await cardBoxes(page)
    for (const b of after) expect(same(delta(after, redone, b.id), { x: 0, y: 0 }), `${b.id} is moved again`).toBe(true)
  })

  test('Escape puts the group back, and a part too, and moving on moves nothing', async ({ page }) => {
    await open(page, SIXTEEN)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    const [mine] = await groupsOf(SIXTEEN)
    const before = await cardBoxes(page)
    const from = await handle(page, mine!.id)
    await slowDrag(page, from, { x: from.x + 160, y: from.y + 90 }, 8)
    expect(same(expectGroupMoved(before, await cardBoxes(page), mine!.members), { x: 0, y: 0 })).toBe(false)
    await page.keyboard.press('Escape')
    await nextFrame(page)
    await page.mouse.move(from.x + 220, from.y + 120)
    await nextFrame(page)
    await page.mouse.up()
    await settleMap(page)
    for (const b of before) expect(same(delta(before, await cardBoxes(page), b.id), { x: 0, y: 0 }), `${b.id} stayed`).toBe(true)

    const spot = await grabbable(page)
    await slowDrag(page, spot, { x: spot.x + 120, y: spot.y + 70 }, 8)
    await page.keyboard.press('Escape')
    await nextFrame(page)
    await page.mouse.up()
    await settleMap(page)
    for (const b of before) expect(same(delta(before, await cardBoxes(page), b.id), { x: 0, y: 0 }), `${b.id} stayed`).toBe(true)
  })

  test('a press that moves under 5 px is no drag, and a fast drag, click, drag works', async ({ page }) => {
    await open(page, SIXTEEN)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    const [mine] = await groupsOf(SIXTEEN)
    const before = await cardBoxes(page)
    const from = await handle(page, mine!.id)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 3, from.y + 2, { steps: 3 })
    await page.mouse.up()
    await settleMap(page)
    for (const b of before) expect(same(delta(before, await cardBoxes(page), b.id), { x: 0, y: 0 }), `${b.id} stayed`).toBe(true)

    // A fast drag, an at once click on a card, and another drag of the group.
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x - 60, from.y + 160, { steps: 4 })
    await page.mouse.up()
    const spot = await grabbable(page)
    await page.mouse.click(spot.x, spot.y)
    const middle = await cardBoxes(page)
    const again = await handle(page, mine!.id)
    await page.mouse.move(again.x, again.y)
    await page.mouse.down()
    await page.mouse.move(again.x + 80, again.y - 60, { steps: 4 })
    await page.mouse.up()
    await settleMap(page)
    const end = await cardBoxes(page)
    expect(overlaps(end)).toEqual([])
    expect(middle.length).toBe(end.length)
    const moved = delta(middle, end, mine!.members[0]!)
    expect(Math.abs(moved.x) + Math.abs(moved.y)).toBeGreaterThan(10)
  })

  test('Tidy layout after a group drag puts the groups back where a fresh open puts them', async ({ page }) => {
    await open(page, SIXTEEN)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    const [mine] = await groupsOf(SIXTEEN)
    const rel = async () => {
      const list = await cardBoxes(page)
      const o = list[0]!
      return list.map((b) => ({ id: b.id, x: Math.round(b.left - o.left), y: Math.round(b.top - o.top) }))
    }
    const fresh = await rel()
    const from = await handle(page, mine!.id)
    await slowDrag(page, from, { x: from.x + 90, y: from.y + 140 })
    await page.mouse.up()
    await settleMap(page)
    expect(await rel()).not.toEqual(fresh)
    await tidyLayout(page)
    const tidy = await rel()
    for (const f of fresh) {
      const t = tidy.find((x) => x.id === f.id)!
      expect(Math.abs(t.x - f.x)).toBeLessThan(2)
      expect(Math.abs(t.y - f.y)).toBeLessThan(2)
    }
  })

  test('no motion under reduced motion: the group is at its place the frame after the drop', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(page, SIXTEEN)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    const [mine, other] = await groupsOf(SIXTEEN)
    const before = await cardBoxes(page)
    const target = before.find((b) => other!.members.includes(b.id))!
    const from = await handle(page, mine!.id)
    await slowDrag(page, from, { x: target.left + 40, y: target.top + 30 })
    await page.mouse.up()
    await nextFrame(page)
    await nextFrame(page)
    const soon = await cardBoxes(page)
    await settleMap(page)
    const late = await cardBoxes(page)
    for (const b of late) expect(same(delta(soon, late, b.id), { x: 0, y: 0 }), `${b.id} did not glide`).toBe(true)
  })

  test('a part dropped on another glides to a free place', async ({ page }) => {
    await open(page, SIXTEEN)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    const spot = await grabbable(page)
    const before = await cardBoxes(page)
    const me = before.find((b) => b.id === spot.id)!
    const other = before.find((b) => b.id !== spot.id && b.left > 40 && b.top > 80 && b.bottom < 760)!
    await slowDrag(page, spot, { x: other.left + 30 + (spot.x - me.left), y: other.top + 20 + (spot.y - me.top) })
    await page.mouse.up()
    await nextFrame(page)
    await expect(page.locator(`.react-flow__node-card[data-id="${spot.id}"]`)).toHaveClass(/pushed/)
    await settleMap(page)
    expect(overlaps(await cardBoxes(page))).toEqual([])
    expect(overlaps(await areaBoxes(page))).toEqual([])
  })
})

test.describe('on boards of 1, 6 and 60 parts', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  for (const count of [1, 6]) {
    test(`${count} part${count === 1 ? '' : 's'}: the group moves whole and lands free`, async ({ page }, info) => {
      const file = await partsBoard(info, count)
      await open(page, file)
      const [mine] = await groupsOf(file)
      const before = await cardBoxes(page)
      const from = await handle(page, mine!.id)
      await slowDrag(page, from, { x: from.x + 70, y: from.y + 50 })
      await page.mouse.up()
      await settleMap(page)
      const after = await cardBoxes(page)
      expectGroupMoved(before, after, mine!.members)
      expect(overlaps(after)).toEqual([])
      expect(overlaps(await areaBoxes(page))).toEqual([])
    })
  }

  test('60 parts: a block of the far view is dragged and its parts follow', async ({ page }) => {
    await open(page, SIXTY)
    const [mine] = await groupsOf(SIXTY)
    const before = await boxes(page, '.react-flow__node-group-area')
    const from = await handle(page, mine!.id, 'block')
    await slowDrag(page, from, { x: from.x + 90, y: from.y + 60 })
    await page.mouse.up()
    await settleMap(page)
    const after = await areaBoxes(page)
    const a = delta(before, after, `group:${mine!.id}`)
    expect(Math.abs(a.x) + Math.abs(a.y)).toBeGreaterThan(10)
    expect(overlaps(after)).toEqual([])
  })
})

test('the stored layer holds the positions of the group and nothing else changed', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openStandInFolder(page, SIXTEEN)
  await page.getByRole('button', { name: 'Dismiss' }).first().click()
  const [mine] = await groupsOf(SIXTEEN)
  const was = await storedLayer(page)
  const from = await handle(page, mine!.id)
  await slowDrag(page, from, { x: from.x + 100, y: from.y + 110 })
  await page.mouse.up()
  await settleMap(page)
  await expect.poll(async () => Object.keys((await storedLayer(page))?.positions ?? {}).sort()).toEqual([...mine!.members].sort())
  const now = await storedLayer(page)
  const rest = (layer: typeof now) => {
    const { positions: _positions, ...others } = (layer ?? {}) as Record<string, unknown>
    return others
  }
  if (was) expect(rest(now)).toEqual(rest(was))
})
