/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { cards, cardTransform, dragLine, settleMap, swipe, viewport, walkStart } from './helpers.ts'

// The key src/workspace/testFolder.ts reads: a stand-in repository folder kept in localStorage.
const KEY = 'anatomy:test-folder'

interface StoredLayer {
  schemaVersion: number
  marks: { kind: string; note?: string }[]
  notes: { text: string }[]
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

test('the whiteboard: draw, circle, undo, and everything comes back after a reload', async ({ page }) => {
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
  const [a, b] = shown
  if (!a || !b) throw new Error('the board needs two cards in view')
  const left = Math.min(a.x, b.x) - 16
  const top = Math.min(a.y, b.y) - 16
  await dragLine(page, { x: left, y: top }, { x: Math.max(a.x + a.width, b.x + b.width) + 16, y: Math.max(a.y + a.height, b.y + b.height) + 16 })
  await expect(page.locator('[data-mark]')).toHaveCount(2)
  await expect(toolbar.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('complementary').getByText('Around')).toBeVisible()

  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.locator('[data-mark]')).toHaveCount(1)
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expect(page.locator('[data-mark]')).toHaveCount(2)

  // Everything is saved to the folder and comes back after a reload.
  await expect
    .poll(async () =>
      (await storedLayer(page))?.marks
        .map((m) => m.kind)
        .sort()
        .join(','),
    )
    .toBe('ellipse,stroke')
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
  await page.reload()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(page.locator('[data-mark]')).toHaveCount(2)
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

test('with the Hand, or Space held, a click shows what it hits in the sidebar and a drag only moves the map', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFolder(page, 'e2e/fixtures/refund-approval.board.json')
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  const title = (name: string | RegExp) => expect(sidebar.getByRole('heading', { level: 2, name })).toBeVisible()
  const card = page.locator('.react-flow__node-card[data-id="refund-request"]')
  const label = page.locator('[data-label]').filter({ hasText: 'proposes a payout' }).first()
  const ring = page.locator('[data-mark]')
  const middle = async (target: typeof card) => {
    const box = (await target.boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  // The left end of the ring, where its line is.
  const onRing = async () => {
    const box = (await ring.locator('ellipse').first().boundingBox())!
    return { x: box.x + 1, y: box.y + box.height / 2 }
  }
  /** A point of a line that no label, card or drawing stands over. */
  const onLine = () =>
    page.evaluate(() => {
      for (const path of document.querySelectorAll<SVGPathElement>('.react-flow__edge-interaction')) {
        const screen = path.getScreenCTM()!
        for (let t = 0.1; t < 0.9; t += 0.05) {
          const { x, y } = path.getPointAtLength(path.getTotalLength() * t).matrixTransform(screen)
          if (document.elementFromPoint(x, y) === path) return { x, y }
        }
      }
      throw new Error('no line to press')
    })
  /** A press that travels as far as a hand trembles is still a click. */
  const press = async (at: { x: number; y: number }, dx = 3) => {
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + dx, at.y, { steps: 2 })
    await page.mouse.up()
  }
  /** A drag from here pans the map by what the pointer travels, and moves nothing on it. */
  const dragOnlyPans = async (at: { x: number; y: number }, shows: string) => {
    const [view, place, drawn] = [await viewport(page), await cardTransform(page, 'refund-request'), await ring.getAttribute('transform')]
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + 50, at.y + 30, { steps: 6 })
    await page.mouse.up()
    await expect.poll(() => viewport(page)).not.toBe(view)
    expect(await cardTransform(page, 'refund-request')).toBe(place)
    expect(await ring.getAttribute('transform')).toBe(drawn)
    await title(shows)
    await page.mouse.move(at.x + 50, at.y + 30)
    await page.mouse.down()
    await page.mouse.move(at.x, at.y, { steps: 6 })
    await page.mouse.up()
  }

  const map = await boxOf(page, '.react-flow')
  await page.keyboard.press('o')
  await dragLine(page, { x: map.x + 60, y: map.y + map.height - 200 }, { x: map.x + 220, y: map.y + map.height - 100 })
  await title('Circle')
  await page.keyboard.press('Escape')
  // Zoomed in a little, so the map has room to move under a drag.
  await swipe(page, { x: map.x + 200, y: map.y + map.height - 150 }, 0, -40)
  await swipe(page, { x: map.x + 200, y: map.y + map.height - 150 }, 0, -40)
  await settleMap(page)

  await page.keyboard.press('h')
  await press(await middle(card))
  await title('Refund request')
  await press(await middle(label))
  await title(/proposes a payout/)
  await press(await onRing())
  await title('Circle')

  // Nothing is taken hold of: no size grip, and a drag from a card, a label or a drawing only pans.
  await press(await middle(card))
  await card.hover()
  await expect(card.locator('.react-flow__resize-control')).toBeHidden()
  await dragOnlyPans(await middle(card), 'Refund request')
  await dragOnlyPans(await middle(label), 'Refund request')
  await dragOnlyPans(await onRing(), 'Refund request')
  await dragOnlyPans(await onLine(), 'Refund request')
  await press(await onLine())
  await expect(sidebar.getByRole('heading', { level: 2 })).not.toHaveText('Refund request')
  await press(await middle(card))
  await title('Refund request')

  // Space held over the pointer tool is the same hand.
  await page.keyboard.press('v')
  await page.keyboard.press('Escape')
  await page.mouse.move(map.x + 10, map.y + 10)
  await page.keyboard.down(' ')
  await press(await middle(label))
  await title(/proposes a payout/)
  await press(await middle(card))
  await title('Refund request')
  await dragOnlyPans(await middle(card), 'Refund request')
  await dragOnlyPans(await onLine(), 'Refund request')
  await page.keyboard.up(' ')
})

test('V returns to Select, Space pans with any tool, and the tool bar is gone while a walkthrough plays', async ({ page }) => {
  await openFolder(page, 'src/examples/anatomy.board.json')
  const toolbar = page.getByRole('toolbar', { name: 'Whiteboard tools' })
  await page.keyboard.press('p')
  await page.keyboard.down(' ')
  await expect(toolbar.getByRole('button', { name: 'Hand' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('[data-draw-surface]')).toHaveCount(0)
  await page.keyboard.up(' ')
  await expect(toolbar.getByRole('button', { name: 'Pen' })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('v')
  await expect(toolbar.getByRole('button', { name: 'Select' })).toHaveAttribute('aria-pressed', 'true')
  await (await walkStart(page.getByRole('complementary', { name: 'Sidebar' }))).click()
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
  const { id, components, relationships } = JSON.parse(board) as {
    id: string
    components: { id: string; label: string }[]
    relationships: { id: string; from: string; to: string }[]
  }
  const connection = relationships[0]!
  const elsewhere = components.find((c) => c.id !== connection.from && c.id !== connection.to)!
  const left = components.find((c) => c.id === connection.to)!
  const layer = {
    format: 'anatomy-layer',
    schemaVersion: 2,
    boardId: id,
    positions: {},
    sizes: {},
    notes: [],
    links: [],
    marks: [
      { id: 'mark-rect000001', kind: 'rect', x: 40, y: 40, width: 200, height: 120, note: 'These two', createdAt },
      { id: 'mark-stick00001', kind: 'sticky', x: 4000, y: 4000, width: 160, height: 120, text: 'Add a part here', createdAt },
    ],
    proposals: [{ id: 'part-rate000001', label: 'Rate limiter', summary: 'Limits requests', x: 0, y: -400, width: 240, height: 140, createdAt }],
    reconnects: [{ id: 'edit-move000001', relationshipId: connection.id, to: elsewhere.id, createdAt }],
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
  const said = page.getByText(/Anatomy now draws with a pen and a circle\./)
  await expect(said).toContainText('3 of the things you added are now notes. 1 shape is now a pen drawing. The old file is kept as')
  await expect.poll(async () => (await storedLayer(page))?.schemaVersion).toBe(3)
  const stored = await storedLayer(page)
  expect(stored?.marks).toEqual([expect.objectContaining({ kind: 'stroke', note: 'These two' })])
  expect(stored?.notes.map((n) => n.text).sort()).toEqual([
    'Add a part here',
    `Move the end of this connection from ${left.label} to ${elsewhere.label}.`,
    'Part I added: Rate limiter. Limits requests',
  ])

  await page.reload()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await expect(page.locator('[data-mark]')).toHaveCount(1)
  await expect(said).toHaveCount(0)
})

const stored = async (page: Page) => (await storedLayer(page))?.marks.map((m) => m.note ?? '')

test('Save keeps the note of a circle and closes its view, and so does Command or Control with Enter', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openFolder(page, 'e2e/fixtures/url-shortener.board.json')
  const map = await boxOf(page, '.react-flow')
  const sidebar = page.getByRole('complementary')
  const title = sidebar.getByRole('heading', { level: 2 })
  const note = sidebar.getByRole('textbox', { name: 'Note', exact: true })
  const save = sidebar.getByRole('button', { name: 'Save' })
  const board = await title.textContent()

  await page.keyboard.press('o')
  await dragLine(page, { x: map.x + 60, y: map.y + map.height - 200 }, { x: map.x + 220, y: map.y + map.height - 100 })
  // A circle with no words can be saved too, which closes it.
  await expect(title).toHaveText('Circle')
  await save.click()
  await expect(title).toHaveText(board!)
  await expect(page.locator('[data-mark]')).toHaveCount(1)

  const reopen = async () => {
    await page.keyboard.press('v')
    await page.mouse.click(map.x + 140, map.y + map.height - 200)
    await expect(title).toHaveText('Circle')
  }
  await reopen()
  await note.fill('saved by the button')
  await save.click()
  await expect(title).toHaveText(board!)
  await expect.poll(() => stored(page)).toEqual(['saved by the button'])

  await reopen()
  await note.fill('saved by the keys')
  await note.press('ControlOrMeta+Enter')
  await expect(title).toHaveText(board!)
  await expect.poll(() => stored(page)).toEqual(['saved by the keys'])

  // Delete is at the other end of the row from Save.
  await reopen()
  const [left, right] = await Promise.all([save.boundingBox(), sidebar.getByRole('button', { name: 'Delete' }).boundingBox()])
  expect(left!.y).toBe(right!.y)
  expect(right!.x - (left!.x + left!.width)).toBeGreaterThan(64)

  // Nothing is lost because Save was not pressed: the cross, Escape and a press elsewhere keep the words too.
  for (const [words, leave] of [
    ['kept by the cross', () => sidebar.getByRole('button', { name: 'Close', exact: true }).click()],
    ['kept by Escape', async () => (await page.keyboard.press('Escape'), await page.keyboard.press('Escape'))],
    ['kept by a press elsewhere', () => page.mouse.click(map.x + map.width - 40, map.y + map.height - 40)],
  ] as const) {
    await reopen()
    await note.fill(words)
    await leave()
    await expect(title).toHaveText(board!)
    await expect.poll(() => stored(page)).toEqual([words])
  }

  // And Back, from a circle that was opened after a part.
  await page.locator('.react-flow__node-card[data-id="web-form"]').click()
  await expect(title).toHaveText('Web form')
  await reopen()
  await note.fill('kept by Back')
  await sidebar.getByRole('button', { name: 'Back to Web form' }).click()
  await expect(title).toHaveText('Web form')
  await expect.poll(() => stored(page)).toEqual(['kept by Back'])
})
