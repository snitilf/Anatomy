/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { cardTransform, nextFrame, open, openStandInFolder, settleMap, storedLayer } from './helpers.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const CLAUDE = 'src/examples/claude-code-harness.board.json'
const LLM = 'src/examples/how-an-llm-works.board.json'
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'
/** One lane of the board, in board pixels. */
const LANE = 16

const card = (page: Page, id: string) => page.locator(`.react-flow__node-card[data-id="${id}"]`)
const partIds = (page: Page) => page.locator('.react-flow__node-card').evaluateAll((all) => all.map((n) => (n as HTMLElement).dataset.id ?? ''))
const saved = async (page: Page) => JSON.stringify((await storedLayer(page))?.positions ?? {})
/** Where a card is on the board, from its transform. */
async function placeOf(page: Page, id: string) {
  const [x = Number.NaN, y = Number.NaN] = [...(await cardTransform(page, id)).matchAll(/-?[\d.]+/g)].map((m) => Number(m[0]))
  return { x, y }
}
const focusedId = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.react-flow__node, .react-flow__edge')?.dataset.id ?? '')
const said = (page: Page) => page.locator('[role="status"]', { hasText: /^(Moving|Dropped|Put back)/ })

/** Where every part is, so a test can tell that none has moved. */
async function everyPlace(page: Page) {
  const out: Record<string, string> = {}
  for (const id of await partIds(page)) out[id] = await cardTransform(page, id)
  return out
}

/** A part with another part to its right, and the one to its left, so an arrow key has somewhere to go. */
async function withNeighbor(page: Page) {
  return page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((n) => ({ id: n.dataset.id ?? '', r: n.getBoundingClientRect() }))
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const seen = all.filter(({ r }) => r.left >= map.left && r.right <= map.right && r.top >= map.top && r.bottom <= map.bottom)
    for (const a of seen) for (const b of seen) if (a !== b && b.r.left > a.r.right && Math.abs(b.r.top - a.r.top) < 40) return { from: a.id, to: b.id }
    return undefined
  })
}

test.describe('the arrow keys on a part', () => {
  test('move focus to the nearest part that way, and never move a part or save anything', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const pair = await withNeighbor(page)
    expect(pair, 'two parts side by side').toBeDefined()
    await card(page, pair!.from).focus()
    const before = await everyPlace(page)
    const stored = await saved(page)
    await page.keyboard.press('ArrowRight')
    expect(await focusedId(page)).toBe(pair!.to)
    await page.keyboard.press('ArrowLeft')
    expect(await focusedId(page)).toBe(pair!.from)
    for (const key of [
      'ArrowDown',
      'ArrowUp',
      'Shift+ArrowRight',
      'Shift+ArrowLeft',
      'Shift+ArrowDown',
      'Shift+ArrowUp',
      'ArrowRight',
      'ArrowRight',
      'ArrowRight',
    ]) {
      await page.keyboard.press(key)
      await nextFrame(page)
    }
    await settleMap(page)
    expect(await everyPlace(page)).toEqual(before)
    expect(await saved(page)).toBe(stored)
  })

  test('do nothing on the edge of the map, on a line, or on the map with nothing focused', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const before = await everyPlace(page)
    const view = await page.locator('.react-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform)
    await page.locator('.react-flow').focus()
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) await page.keyboard.press(key)
    const line = page.locator('.react-flow__edge[tabindex="0"]').first()
    await line.focus()
    const lineId = await focusedId(page)
    for (const key of ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) await page.keyboard.press(key)
    expect(await focusedId(page)).toBe(lineId)
    await settleMap(page)
    expect(await everyPlace(page)).toEqual(before)
    expect(await page.locator('.react-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform)).toBe(view)
  })
})

test.describe('move mode', () => {
  test('M picks a part up, the arrows move it by a lane and Shift by four, Enter drops it with one undo step', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    const home = await placeOf(page, id)
    const stored = await saved(page)
    await card(page, id).focus()
    await page.keyboard.press('m')
    await expect(said(page)).toHaveText(/^Moving .+\. Arrow keys move it, Enter drops it, Escape puts it back\.$/)
    await expect(card(page, id)).toHaveClass(/held/)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowDown')
    await expect.poll(() => placeOf(page, id)).toEqual({ x: home.x + 2 * LANE, y: home.y + 4 * LANE })
    // The part is in hand: nothing is saved yet, and the focus stays on it.
    expect(await saved(page)).toBe(stored)
    expect(await focusedId(page)).toBe(id)
    await page.keyboard.press('Enter')
    await expect(said(page)).toHaveText('Dropped.')
    await expect(card(page, id)).not.toHaveClass(/held/)
    await settleMap(page)
    const dropped = await placeOf(page, id)
    await expect.poll(async () => JSON.stringify((await storedLayer(page))?.positions[id])).toBe(JSON.stringify(dropped))
    // It lands where it covers no other part.
    const overlaps = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((n) => [n.dataset.id, n.getBoundingClientRect()] as const)
      return boxes.flatMap(([a, ra], i) =>
        boxes.slice(i + 1).flatMap(([b, rb]) => (ra.left < rb.right && ra.right > rb.left && ra.top < rb.bottom && ra.bottom > rb.top ? [`${a}+${b}`] : [])),
      )
    })
    expect(overlaps).toEqual([])
    // One undo step puts it back.
    await page.keyboard.press('ControlOrMeta+z')
    await expect.poll(() => placeOf(page, id)).toEqual(home)
  })

  test('M drops it too, and Enter or M with no move saves nothing', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    const home = await placeOf(page, id)
    await card(page, id).focus()
    await page.keyboard.press('m')
    await page.keyboard.press('Enter')
    await expect(said(page)).toHaveText('Dropped.')
    expect(await saved(page)).toBe('{}')
    await page.keyboard.press('m')
    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('m')
    await expect(said(page)).toHaveText('Dropped.')
    await settleMap(page)
    expect((await placeOf(page, id)).x).not.toBe(home.x)
  })

  test('Escape puts a selected part back and keeps it selected, and the next Escape clears the selection', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    const home = await placeOf(page, id)
    await card(page, id).focus()
    await page.keyboard.press('Enter')
    await expect(card(page, id)).toHaveClass(/selected/)
    await page.keyboard.press('m')
    await page.keyboard.press('Shift+ArrowRight')
    await expect.poll(() => placeOf(page, id)).toEqual({ x: home.x + 4 * LANE, y: home.y })
    await page.keyboard.press('Escape')
    await expect(said(page)).toHaveText('Put back.')
    await expect.poll(() => placeOf(page, id)).toEqual(home)
    await expect(card(page, id)).toHaveClass(/selected/)
    await page.keyboard.press('Escape')
    await expect(card(page, id)).not.toHaveClass(/selected/)
  })

  test('Escape puts the part back, saves nothing, and leaves focus on it', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    const home = await cardTransform(page, id)
    const stored = await saved(page)
    await card(page, id).focus()
    await page.keyboard.press('m')
    for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowRight')
    expect(await cardTransform(page, id)).not.toBe(home)
    await page.keyboard.press('Escape')
    await expect(said(page)).toHaveText('Put back.')
    await expect.poll(() => cardTransform(page, id)).toBe(home)
    expect(await focusedId(page)).toBe(id)
    await settleMap(page)
    expect(await saved(page)).toBe(stored)
    // The arrows move focus again, and not the part.
    await page.keyboard.press('ArrowRight')
    await settleMap(page)
    expect(await cardTransform(page, id)).toBe(home)
  })

  test('focus that leaves the part, and a click, put it back', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    const home = await cardTransform(page, id)
    await card(page, id).focus()
    await page.keyboard.press('m')
    await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Tab')
    await expect(said(page)).toHaveText('Put back.')
    await expect.poll(() => cardTransform(page, id)).toBe(home)
    await card(page, id).focus()
    await page.keyboard.press('m')
    await page.keyboard.press('Shift+ArrowRight')
    const box = (await page.locator('.react-flow__pane').boundingBox())!
    await page.mouse.click(box.x + 4, box.y + box.height - 4)
    await expect(said(page)).toHaveText('Put back.')
    await expect.poll(() => cardTransform(page, id)).toBe(home)
    expect(await saved(page)).toBe('{}')
  })

  test('the view follows a part that leaves the screen', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    await card(page, id).focus()
    await page.keyboard.press('m')
    for (let i = 0; i < 60; i++) await page.keyboard.press('Shift+ArrowRight')
    await settleMap(page)
    const inside = await page.evaluate((cardId) => {
      const r = document.querySelector(`.react-flow__node-card[data-id="${cardId}"]`)!.getBoundingClientRect()
      const m = document.querySelector('.react-flow')!.getBoundingClientRect()
      return r.left < m.right && r.right > m.left && r.top < m.bottom && r.bottom > m.top
    }, id)
    expect(inside, 'the part in hand is on the screen').toBe(true)
    await page.keyboard.press('Escape')
  })

  test('a part moves and drops at once with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    await card(page, id).focus()
    await page.keyboard.press('m')
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Enter')
    await expect(said(page)).toHaveText('Dropped.')
    await expect(page.locator('.react-flow__node.pushed')).toHaveCount(0)
    await expect.poll(async () => JSON.stringify((await storedLayer(page))?.positions[id])).not.toBe(undefined)
  })

  test.describe('at 200 percent browser zoom', () => {
    test.use({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 })
    test('the keys move a part, and Escape puts it back', async ({ page }) => {
      await openStandInFolder(page, REFUND)
      // A part is not focusable in the far view. Go to 100 percent, where it is.
      await page.keyboard.press('Shift+Digit0')
      await settleMap(page)
      const id = (await partIds(page))[0]!
      const home = await placeOf(page, id)
      await card(page, id).focus()
      await page.keyboard.press('m')
      await page.keyboard.press('Shift+ArrowRight')
      await expect.poll(() => placeOf(page, id)).toEqual({ x: home.x + 4 * LANE, y: home.y })
      await page.keyboard.press('Escape')
      await expect.poll(() => placeOf(page, id)).toEqual(home)
      await card(page, id).focus()
      await page.keyboard.press('m')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await expect(said(page)).toHaveText('Dropped.')
      await expect.poll(async () => (await storedLayer(page))?.positions[id]).toBeDefined()
    })
  })
})

test.describe('Move part is in the shortcuts', () => {
  test('the shortcut sheet lists it with the key M', async ({ page }) => {
    await open(page, REFUND)
    await card(page, (await partIds(page))[0]!).focus()
    await page.keyboard.press('?')
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByText('Move part')).toBeVisible()
  })
})

interface Board {
  groups: { id: string }[]
  components: { id: string; group?: string }[]
  relationships: { id: string; from: string; to: string }[]
}

/** Where Tab stops on the map. */
const STOPS = '.react-flow__node-card, .react-flow__edge, [data-group-name]'

/** The name of a box, the part or the line that has focus, as group:id, part:id or line:id, or nothing. */
const stopOf = (page: Page) =>
  page.evaluate((stops) => {
    const el = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(stops)
    if (el?.dataset.groupName) return `group:${el.dataset.groupName}`
    return el ? `${el.matches('.react-flow__edge') ? 'line' : 'part'}:${el.dataset.id}` : ''
  }, STOPS)

/**
 * Every stop of the map that Tab reaches from where focus is, until focus leaves the parts and the lines.
 * It presses `presses` times and reads where focus was after each press in one go, at the key up of the press,
 * so a slow machine pays for the presses and not for a round trip after each. Every stop is still checked by the caller.
 * The press is a real key down and key up of the browser, with no text.
 */
async function tabStops(page: Page, key: 'Tab' | 'Shift+Tab', presses: number) {
  await page.evaluate((stops) => {
    const w = window as unknown as { __stops?: string[]; __recording?: boolean }
    w.__stops = []
    if (w.__recording) return
    w.__recording = true
    document.addEventListener(
      'keyup',
      (event) => {
        // The key up of Shift comes after the key up of Tab and is not a press of its own.
        if (event.key !== 'Tab') return
        const el = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(stops)
        if (el?.dataset.groupName) w.__stops?.push(`group:${el.dataset.groupName}`)
        else w.__stops?.push(el ? `${el.matches('.react-flow__edge') ? 'line' : 'part'}:${el.dataset.id}` : '')
      },
      true,
    )
  }, STOPS)
  // The keys go straight to the browser: a press through `page.keyboard` also takes a snapshot of the page for the trace,
  // which on a board of sixty parts costs more than the Tab itself, and is most of a slow machine's time.
  const cdp = await page.context().newCDPSession(page)
  const press = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: key === 'Shift+Tab' ? 8 : 0 }
  // The browser takes the events of one session in the order they were sent, so the presses go out together, and the wait is once.
  const sent: Promise<unknown>[] = []
  for (let i = 0; i < presses; i++) {
    sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...press }))
    sent.push(cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...press }))
  }
  await Promise.all(sent)
  await cdp.detach()
  const seen = await page.evaluate(() => (window as unknown as { __stops: string[] }).__stops)
  const left = seen.indexOf('')
  return left < 0 ? seen : seen.slice(0, left)
}

/** The order that the brief gives, worked out from what is drawn: groups in reading order, each with its name before its rows of parts within 24 px, ungrouped parts in their own place. */
async function readingOrderOf(page: Page, board: Board) {
  const boxes = await page.evaluate(() => {
    const at = (n: HTMLElement) => [...n.style.transform.matchAll(/-?[\d.]+/g)].map((m) => Number(m[0]))
    const read = (sel: string) =>
      Object.fromEntries([...document.querySelectorAll<HTMLElement>(sel)].map((n) => [n.dataset.id ?? '', { x: at(n)[0] ?? 0, y: at(n)[1] ?? 0 }]))
    return { parts: read('.react-flow__node-card'), areas: read('.react-flow__node-group-area') }
  })
  type P = { id: string; x: number; y: number }
  const rows = (items: P[]) => {
    const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x)
    const out: P[][] = []
    for (const item of sorted) {
      const row = out.at(-1)
      if (row && item.y - row[0]!.y <= 24) row.push(item)
      else out.push([item])
    }
    return out.flatMap((row) => row.sort((a, b) => a.x - b.x))
  }
  const units: P[] = [
    ...board.groups.filter((g) => boxes.areas[`group:${g.id}`]).map((g) => ({ id: `group:${g.id}`, ...boxes.areas[`group:${g.id}`]! })),
    ...board.components.filter((c) => !c.group || !boxes.areas[`group:${c.group}`]).map((c) => ({ id: c.id, ...boxes.parts[c.id]! })),
  ]
  const parts = rows(units).flatMap((u) =>
    u.id.startsWith('group:')
      ? rows(board.components.filter((c) => `group:${c.group}` === u.id).map((c) => ({ id: c.id, ...boxes.parts[c.id]! }))).map((p) => p.id)
      : [u.id],
  )
  const index = new Map(parts.map((id, i) => [id, i]))
  const first = (r: Board['relationships'][number]) => Math.min(index.get(r.from) ?? 1e9, index.get(r.to) ?? 1e9)
  const lines = board.relationships
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) => first(a.r) - first(b.r) || Math.max(index.get(a.r.from)!, index.get(a.r.to)!) - Math.max(index.get(b.r.from)!, index.get(b.r.to)!) || a.i - b.i,
    )
    .map((x) => x.r.id)
  const groupOf = new Map(board.components.map((c) => [c.id, c.group]))
  const named = parts.flatMap((id, i) => {
    const group = groupOf.get(id)
    return group !== undefined && group !== groupOf.get(parts[i - 1] ?? '') ? [`group:${group}`, `part:${id}`] : [`part:${id}`]
  })
  return [...named, ...lines.map((id) => `line:${id}`)]
}

test.describe('Tab on the map', () => {
  for (const [name, file, near] of [
    ['claude-code-harness', CLAUDE, false],
    ['how-an-llm-works', LLM, false],
    ['the sixty-parts board at a near zoom', SIXTY, true],
  ] as const) {
    test(`${name}: the parts in reading order, then the lines, and Shift+Tab goes back`, async ({ page }) => {
      await open(page, file)
      const board = JSON.parse(await readFile(file, 'utf8')) as Board
      if (near) {
        await page.keyboard.press('Shift+Digit0')
        await settleMap(page)
      }
      await expect(page.locator('.react-flow')).not.toHaveAttribute('data-far', /.*/)
      const want = await readingOrderOf(page, board)
      // Tab into the map from the page lands on the first part, whatever the order of the page is. The name of its box
      // comes just before it, and Shift+Tab reaches it on the way back.
      const entry = want.findIndex((stop) => !stop.startsWith('group:'))
      const forward: string[] = []
      for (let i = 0; i < 80 && forward.length === 0; i++) {
        await page.keyboard.press('Tab')
        const at = await stopOf(page)
        if (at !== '') forward.push(at)
      }
      // One press for each stop that is left, and one that leaves the map.
      forward.push(...(await tabStops(page, 'Tab', want.length - entry)))
      expect(forward).toEqual(want.slice(entry))
      // Past the last line, Tab leaves the parts and the lines, for the controls of the map.
      expect(await focusedId(page)).toBe('')
      // Shift+Tab from the controls comes back in at the last line, and goes the same way back.
      await page.keyboard.press('Shift+Tab')
      expect(await focusedId(page)).toBe(want.at(-1)!.slice(want.at(-1)!.indexOf(':') + 1))
      const back = await tabStops(page, 'Shift+Tab', want.length)
      expect([want.at(-1), ...back]).toEqual([...want].reverse())
      // Before the first stop, Shift+Tab leaves the map as well.
      expect(await focusedId(page)).toBe('')
    })
  }

  test('with the focus on the map itself, Tab goes to the first part, and the ring stays visible', async ({ page }) => {
    await open(page, REFUND)
    await page.locator('.react-flow').focus()
    await page.keyboard.press('Tab')
    const first = page.locator('.react-flow__node-card:focus')
    await expect(first).toHaveCount(1)
    const ring = await first.locator('[data-card]').evaluate((el) => {
      const style = getComputedStyle(el)
      return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) }
    })
    expect(ring.style).not.toBe('none')
    expect(ring.width).toBeGreaterThan(0)
  })
})

test.describe('a press that moves one pixel', () => {
  test.use({ viewport: { width: 1000, height: 700 } })

  const selected = (page: Page) => page.locator('[data-card][data-selected]')

  test('on a part is a click: it selects the part and opens the drawer, and nothing moves or is saved', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const id = (await partIds(page))[0]!
    const spot = await page.evaluate((cardId) => {
      const r = document.querySelector(`.react-flow__node-card[data-id="${cardId}"]`)!.getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    }, id)
    const before = await everyPlace(page)
    const stored = await saved(page)
    await expect(page.locator('aside[data-drawer]')).toBeHidden()
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 1, spot.y)
    await page.mouse.up()
    await expect(selected(page)).toHaveCount(1)
    await expect(card(page, id).locator('[data-card][data-selected]')).toHaveCount(1)
    await expect(page.locator('aside[data-drawer]')).toBeVisible()
    await settleMap(page)
    expect(await everyPlace(page)).toEqual(before)
    expect(await saved(page)).toBe(stored)
  })

  test('on the name of a group is a click: nothing moves or is saved', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const before = await everyPlace(page)
    const stored = await saved(page)
    const areas = await page.locator('.react-flow__node-group-area').evaluateAll((all) => all.map((n) => (n as HTMLElement).style.transform))
    const name = page.locator('[data-group-name]').first()
    const r = (await name.boundingBox())!
    await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2)
    await page.mouse.down()
    await page.mouse.move(r.x + r.width / 2 + 1, r.y + r.height / 2)
    await page.mouse.up()
    await settleMap(page)
    expect(await everyPlace(page)).toEqual(before)
    expect(await page.locator('.react-flow__node-group-area').evaluateAll((all) => all.map((n) => (n as HTMLElement).style.transform))).toEqual(areas)
    expect(await saved(page)).toBe(stored)
  })

  test('one pixel outside a part is a click on the box under it, and selects no part', async ({ page }) => {
    await openStandInFolder(page, REFUND)
    const spot = await page.evaluate(() => {
      const map = document.querySelector('.react-flow')!.getBoundingClientRect()
      for (const n of document.querySelectorAll<HTMLElement>('.react-flow__node-card')) {
        const r = n.getBoundingClientRect()
        // A point one pixel off an edge, level with the middle, on bare map: no card, no line, no label there (the area of its group is under it).
        for (const [x, y] of [
          [r.left - 1, r.top + r.height / 2],
          [r.right + 1, r.top + r.height / 2],
          [r.left + r.width / 2, r.top - 1],
          [r.left + r.width / 2, r.bottom + 1],
        ] as const) {
          if (x < map.left + 4 || x > map.right - 4 || y < map.top + 4 || y > map.bottom - 4) continue
          const hit = document.elementFromPoint(x, y)
          const node = hit?.closest('.react-flow__node')
          const bare = !node || node.matches('.react-flow__node-group-area')
          if (hit && bare && !hit.closest('.react-flow__edge, button, [data-group-name]')) return { x, y }
        }
      }
      return undefined
    })
    expect(spot, 'a bare point one pixel off a card').toBeDefined()
    await page.mouse.click(spot!.x, spot!.y)
    await expect(selected(page)).toHaveCount(0)
    await expect(page.locator('.react-flow__node-group-area > [data-chosen]')).toHaveCount(1)
  })
})
