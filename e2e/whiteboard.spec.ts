/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { cards, dragLine, settleMap } from './helpers.ts'

// The key src/workspace/testFolder.ts reads: a stand-in repository folder kept in localStorage.
const KEY = 'anatomy:test-folder'

interface StoredLayer {
  schemaVersion: number
  marks: { kind: string; note?: string }[]
  notes: { text: string }[]
  reconnects: unknown[]
}

const storedLayer = (page: Page) =>
  page.evaluate((key) => {
    const files = (JSON.parse(localStorage.getItem(key) ?? '{}') as { files: Record<string, { text: string }> }).files
    return files['layer.json'] ? (JSON.parse(files['layer.json'].text) as StoredLayer) : undefined
  }, KEY)

async function openFolder(page: Page, file: string) {
  const board = await readFile(file, 'utf8')
  await page.addInitScript(
    ([key, text]) => {
      if (localStorage.getItem(key) === null)
        localStorage.setItem(key, JSON.stringify({ name: 'repo', files: { 'board.json': { text, lastModified: 1 } }, remembered: false }))
    },
    [KEY, board] as const,
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  // A board the reader left on the Overview opens there. These tests are about the map, so they go there.
  // The map decides at its first fit, and the Overview page loads on its own script, a moment after the view is chosen,
  // so the tab in front says which way it went before the page's content is there.
  const mapTab = page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' })
  const overview = page.getByTestId('overview')
  const card = page.locator('.react-flow__node-card').first()
  const fitted = () => page.evaluate(() => document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '')
  const mapInFront = async () => (await mapTab.getAttribute('aria-current')) === 'page'
  await expect
    .poll(() => mapInFront().then((map) => (map ? fitted().then((t) => t !== '' && t !== 'translate(0px, 0px) scale(1)') : overview.isVisible())))
    .toBe(true)
  if (!(await mapInFront())) await mapTab.click()
  await expect(card).toBeVisible()
  await settleMap(page)
}

const boxOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).first().boundingBox()
  if (!box) throw new Error(`nothing at ${selector}`)
  return box
}

/** A point in the middle of a connection's drawn line, on screen, for a connection that does not touch `away`. */
const onConnection = (page: Page, away: string) =>
  page.evaluate((card) => {
    const map = document.querySelector('.react-flow')?.getBoundingClientRect()
    const path = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge-relationship path.react-flow__edge-path')].find((p) => {
      if (p.closest('[data-ends]')?.getAttribute('data-ends')?.split(' ').includes(card)) return false
      const at = p.getPointAtLength(p.getTotalLength() / 2)
      const m = p.getScreenCTM()
      const x = m ? at.x * m.a + m.e : -1
      return map !== undefined && x > map.left + 20 && x < map.right - 20
    })
    if (!path) throw new Error('no connection')
    const at = path.getPointAtLength(path.getTotalLength() / 2)
    const m = path.getScreenCTM()
    if (!m) throw new Error('no transform')
    return { x: at.x * m.a + m.e, y: at.y * m.d + m.f, id: path.closest<SVGElement>('.react-flow__edge')?.dataset.id ?? '' }
  }, away)

test('the whiteboard: draw, circle, re-point, undo, and everything comes back after a reload', async ({ page }) => {
  // Wide enough that the refund board opens fitted whole, with every card in the open.
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFolder(page, 'e2e/fixtures/refund-approval.board.json')
  const map = await boxOf(page, '.react-flow')
  const toolbar = page.getByRole('toolbar', { name: 'Whiteboard tools' })
  await expect(toolbar).toBeVisible()

  // A pen stroke. The pen stays in hand afterwards.
  await page.keyboard.press('p')
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  const start = { x: map.x + 80, y: map.y + map.height - 120 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let i = 1; i <= 30; i++) await page.mouse.move(start.x + i * 5, start.y + Math.sin(i / 4) * 20)
  await page.mouse.up()
  await expect(page.locator('[data-mark]')).toHaveCount(1)
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  const firstStroke = await page.locator('[data-mark]').first().getAttribute('data-mark')

  // The stroke is selected, like every other mark, so the sidebar shows it with its note field. The pen stays in hand.
  const sidebar = page.getByRole('complementary')
  await expect(sidebar.getByRole('heading', { name: 'Drawing' })).toBeVisible()
  await expect(sidebar.getByRole('textbox', { name: 'Note', exact: true })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  // A second stroke that starts on the first one is a new mark, and it is the selected one.
  await page.mouse.move(start.x + 50, start.y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(start.x + 50 + i * 5, start.y + 60 + i * 5)
  await page.mouse.up()
  await expect(page.locator('[data-mark]')).toHaveCount(2)
  await expect(page.locator('[data-mark][data-selected]')).toHaveCount(1)
  expect(await page.locator('[data-mark][data-selected]').getAttribute('data-mark')).not.toBe(firstStroke)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('[data-mark]')).toHaveCount(1)

  // A circle around two cards. The tool goes back to Select after one use.
  await toolbar.getByRole('button', { name: 'Circle' }).click()
  const shown = (await cards(page)).filter((x) => x.x > map.x && x.x + x.width < map.x + map.width - 20)
  const [a, b, c] = shown
  if (!a || !b || !c) throw new Error('the board needs three cards in view')
  const left = Math.min(a.x, b.x) - 16
  const top = Math.min(a.y, b.y) - 16
  await dragLine(page, { x: left, y: top }, { x: Math.max(a.x + a.width, b.x + b.width) + 16, y: Math.max(a.y + a.height, b.y + b.height) + 16 })
  await expect(page.locator('[data-mark]')).toHaveCount(2)
  await expect(toolbar.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('complementary').getByText('Around')).toBeVisible()

  const line = await onConnection(page, c.id)

  // Re-point a connection end onto another part, then undo it.
  await page.locator(`[data-label][data-edge="${line.id}"]`).click()
  const to = await boxOf(page, '[data-end="to"] circle')
  const ends = (await page.locator(`[data-label][data-edge="${line.id}"]`).getAttribute('data-ends'))?.split(' ') ?? []
  const other = (await cards(page)).find((x) => !ends.includes(x.id) && x.x + x.width < map.x + map.width - 20)
  if (!other) throw new Error('no free card')
  await dragLine(page, { x: to.x + to.width / 2, y: to.y + to.height / 2 }, { x: other.x + other.width / 2, y: other.y + other.height / 2 }, 16)
  await expect(page.locator(`[data-label][data-edge="${line.id}"][data-edited]`)).toBeVisible()
  await expect.poll(async () => (await storedLayer(page))?.reconnects.length).toBe(1)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator(`[data-label][data-edge="${line.id}"][data-edited]`)).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(page.locator(`[data-label][data-edge="${line.id}"][data-edited]`)).toBeVisible()

  // Everything is saved to the folder and comes back after a reload.
  await expect
    .poll(async () => {
      const layer = await storedLayer(page)
      return (
        layer && [
          layer.marks
            .map((m) => m.kind)
            .sort()
            .join(','),
          layer.reconnects.length,
        ]
      )
    })
    .toEqual(['ellipse,stroke', 1])
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
  await page.reload()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(page.locator('[data-mark]')).toHaveCount(2)
  // The moved connection is drawn where the user put it, over its dimmed original.
  await expect(page.locator(`[data-label][data-edge="${line.id}"][data-edited]`)).toHaveCount(1)
  await expect(page.locator(`.react-flow__edge[data-id="${line.id}"] path[class*="ghost"]`)).toHaveCount(1)
})

test('a mark is selected, moved, and deleted, and undo brings it back', async ({ page }) => {
  await openFolder(page, 'e2e/fixtures/url-shortener.board.json')
  const map = await boxOf(page, '.react-flow')
  await page.keyboard.press('o')
  await dragLine(page, { x: map.x + 60, y: map.y + map.height - 200 }, { x: map.x + 220, y: map.y + map.height - 100 })
  const mark = page.locator('[data-mark]')
  await expect(mark).toHaveAttribute('data-selected', 'true')
  const before = await mark.boundingBox()
  // The ellipse's line, on its left edge.
  await dragLine(page, { x: map.x + 60, y: map.y + map.height - 150 }, { x: map.x + 140, y: map.y + map.height - 190 }, 8)
  const after = await mark.boundingBox()
  expect(Math.round((after?.x ?? 0) - (before?.x ?? 0))).toBe(80)
  await page.keyboard.press('Backspace')
  await expect(mark).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+z')
  await expect(mark).toHaveCount(1)
})

test('C puts the cursor in the Note field of a mark, also while the pen is in hand', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFolder(page, 'e2e/fixtures/url-shortener.board.json')
  const map = await boxOf(page, '.react-flow')
  const note = page.getByRole('complementary').getByRole('textbox', { name: 'Note', exact: true })
  await page.keyboard.press('o')
  await dragLine(page, { x: map.x + 60, y: map.y + map.height - 200 }, { x: map.x + 220, y: map.y + map.height - 100 })
  await expect(page.locator('[data-mark]')).toHaveAttribute('data-selected', 'true')
  await expect(note).not.toBeFocused()
  await page.keyboard.press('c')
  await expect(note).toBeFocused()
  await page.keyboard.type('check this')
  await page.keyboard.press('Tab')
  await expect(note).toHaveValue('check this')
  await expect(page.locator('[data-mark]')).toHaveCount(1)

  // With the pen still active, the stroke is selected and C reaches its note.
  await page.keyboard.press('Escape')
  await page.keyboard.press('p')
  const start = { x: map.x + 300, y: map.y + map.height - 150 }
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (let i = 1; i <= 20; i++) await page.mouse.move(start.x + i * 5, start.y + Math.sin(i / 3) * 15)
  await page.mouse.up()
  await expect(page.locator('[data-mark]')).toHaveCount(2)
  await page.keyboard.press('c')
  await expect(note).toBeFocused()
  await expect(page.getByRole('toolbar', { name: 'Whiteboard tools' }).getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
})

for (const size of [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
]) {
  test(`C opens a shut sidebar and puts the cursor in the Note field of a mark at ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size)
    await openFolder(page, 'e2e/fixtures/url-shortener.board.json')
    const map = await boxOf(page, '.react-flow')
    const note = page.getByRole('complementary').getByRole('textbox', { name: 'Note', exact: true })
    await page.keyboard.press('o')
    await dragLine(page, { x: map.x + 60, y: map.y + map.height - 200 }, { x: map.x + 220, y: map.y + map.height - 100 })
    await expect(page.locator('[data-mark]')).toHaveAttribute('data-selected', 'true')
    // Wide: shut it. Mid: the drawer stays shut for a mark just drawn.
    if (size.width > 1100) await page.keyboard.press(']')
    await expect(note).toHaveCount(0)
    await page.keyboard.press('c')
    await expect(note).toBeFocused()
    await page.keyboard.type('check this')
    await page.keyboard.press('Tab')
    await expect(note).toHaveValue('check this')
  })
}

test('Escape and V return to Select, Space pans with any tool, and the tool bar is gone while a walkthrough plays', async ({ page }) => {
  await openFolder(page, 'src/examples/anatomy.board.json')
  const toolbar = page.getByRole('toolbar', { name: 'Whiteboard tools' })
  await page.keyboard.press('o')
  await expect(page.locator('[data-draw-surface]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-draw-surface]')).toHaveCount(0)
  await page.keyboard.press('p')
  await page.keyboard.down(' ')
  await expect(toolbar.getByRole('button', { name: 'Hand' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-draw-surface]')).toHaveCount(0)
  await page.keyboard.up(' ')
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('v')
  await expect(toolbar.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  await page
    .getByRole('complementary', { name: 'Sidebar' })
    .getByRole('button', { name: /^Play / })
    .first()
    .click()
  await expect(toolbar).toHaveCount(0)
})

test('a tool picked on a wide window stays on when the window shrinks to a small one, with its tool bar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFolder(page, 'e2e/fixtures/refund-approval.board.json')
  const toolbar = page.getByRole('toolbar', { name: 'Whiteboard tools' })
  await toolbar.getByRole('button', { name: 'Pen' }).click()
  await expect(page.locator('[data-draw-surface]')).toHaveCount(1)
  await page.setViewportSize({ width: 720, height: 450 })
  await expect(toolbar).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-draw-surface]')).toHaveCount(1)
  await toolbar.getByRole('button', { name: 'Select' }).click()
  await expect(page.locator('[data-draw-surface]')).toHaveCount(0)
})

test.describe('coarse pointer', () => {
  test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } })

  test('each toolbar button owns its visible edges', async ({ page }) => {
    await openFolder(page, 'e2e/fixtures/refund-approval.board.json')
    const buttons = page.getByRole('toolbar', { name: 'Whiteboard tools' }).getByRole('button')
    expect(await buttons.count()).toBeGreaterThan(1)
    for (const button of await buttons.all()) {
      expect(
        await button.evaluate((el) => {
          const r = el.getBoundingClientRect()
          return [r.left + 1, r.right - 1].every((x) => el.contains(document.elementFromPoint(x, r.top + r.height / 2)))
        }),
      ).toBe(true)
    }
  })
})

test('a layer of an earlier version opens with its drawings in place and the rest as notes, and says so once', async ({ page }) => {
  const board = await readFile('e2e/fixtures/refund-approval.board.json', 'utf8')
  const createdAt = '2026-11-13T00:00:00.000Z'
  const layer = {
    format: 'anatomy-layer',
    schemaVersion: 2,
    boardId: (JSON.parse(board) as { id: string }).id,
    positions: {},
    sizes: {},
    notes: [],
    links: [],
    marks: [
      { id: 'mark-rect000001', kind: 'rect', x: 40, y: 40, width: 200, height: 120, note: 'These two', createdAt },
      { id: 'mark-stick00001', kind: 'sticky', x: 4000, y: 4000, width: 160, height: 120, text: 'Add a part here', createdAt },
    ],
    proposals: [{ id: 'part-rate000001', label: 'Rate limiter', summary: 'Limits requests', x: 0, y: -400, width: 240, height: 140, createdAt }],
    reconnects: [],
    archive: [],
  }
  await page.addInitScript(
    ([key, text, layerText]) => {
      if (localStorage.getItem(key) === null)
        localStorage.setItem(
          key,
          JSON.stringify({
            name: 'repo',
            files: { 'board.json': { text, lastModified: 1 }, 'layer.json': { text: layerText, lastModified: 1 } },
            remembered: false,
          }),
        )
    },
    [KEY, board, JSON.stringify(layer)] as const,
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  const said = page.getByText(/Anatomy now draws with a pen and a circle\./)
  await expect(said).toContainText('2 of the things you added are now notes. 1 shape is now a pen drawing. The old file is kept as')
  await expect.poll(async () => (await storedLayer(page))?.schemaVersion).toBe(3)
  const stored = await storedLayer(page)
  expect(stored?.marks).toEqual([expect.objectContaining({ kind: 'stroke', note: 'These two' })])
  expect(stored?.notes.map((n) => n.text).sort()).toEqual(['Add a part here', 'Part I added: Rate limiter. Limits requests'])

  await page.reload()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(page.locator('[data-mark]')).toHaveCount(1)
  await expect(said).toHaveCount(0)
})
