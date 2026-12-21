/// <reference lib="dom" />
import { expect, test } from './test.ts'
import { cardTransform, grabbable, nextFrame, open, settleMap, walkStart } from './helpers.ts'

const BOARD_FILE = 'e2e/fixtures/refund-approval.board.json'

test('Escape during a drag puts the card back and keeps the selection', async ({ page }) => {
  await open(page, BOARD_FILE)
  const inspector = page.getByRole('complementary', { name: 'Sidebar' })
  const spot = await grabbable(page)
  const start = await cardTransform(page, spot.id)

  await page.mouse.move(spot.x, spot.y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(spot.x + i * 8, spot.y + i * 5)
    await nextFrame(page)
  }
  expect(await cardTransform(page, spot.id)).not.toBe(start)
  const heading = await inspector.getByRole('heading', { level: 2 }).innerText()

  await page.keyboard.press('Escape')
  await nextFrame(page)
  expect(await cardTransform(page, spot.id)).toBe(start)
  // The pointer is still down: moving on must not bring the card back.
  await page.mouse.move(spot.x + 150, spot.y + 90)
  await nextFrame(page)
  expect(await cardTransform(page, spot.id)).toBe(start)
  await page.mouse.up()

  expect(await cardTransform(page, spot.id)).toBe(start)
  // Escape did not clear the selection.
  await expect(inspector.getByRole('heading', { level: 2 })).toHaveText(heading)
  await page.reload()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  expect(await cardTransform(page, spot.id)).toBe(start)
})

test('dragging a card during a walkthrough keeps the panel and never dims the held card', async ({ page }) => {
  await open(page, BOARD_FILE)
  const inspector = page.getByRole('complementary', { name: 'Sidebar' })
  await (await walkStart(inspector, 'Approve and pay')).click()
  const player = page.getByRole('region', { name: 'Walkthrough: Approve and pay' })
  await expect(player.getByText('Step 1 of 5')).toBeVisible()
  await settleMap(page)

  const dimmedCard = page.locator('.react-flow__node-card:has([data-dimmed="true"])').first()
  await expect(dimmedCard).toBeVisible()
  const id = (await dimmedCard.getAttribute('data-id')) ?? ''
  const box = (await dimmedCard.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  const heading = await inspector.getByRole('heading', { level: 2 }).innerText()

  await page.mouse.move(x, y)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(x + i * 6, y + i * 4)
    await nextFrame(page)
  }
  await expect(page.locator(`.react-flow__node-card[data-id="${id}"] [data-dimmed="true"]`)).toHaveCount(0)
  await page.mouse.up()

  await expect(inspector.getByRole('heading', { level: 2 })).toHaveText(heading)
  await expect(player).toBeVisible()
})

const EDGE_BOARDS = [
  { name: 'Claude Code harness example', file: 'src/examples/claude-code-harness.board.json' },
  { name: 'Large language model example', file: 'src/examples/how-an-llm-works.board.json' },
  { name: 'Refund approval', file: 'e2e/fixtures/refund-approval.board.json' },
  { name: 'Anatomy example', file: 'src/examples/anatomy.board.json' },
  { name: 'URL shortener', file: 'e2e/fixtures/url-shortener.board.json' },
]

for (const board of EDGE_BOARDS) {
  test(`the lines of the held card follow it, with their labels hidden, and are back, in place, after the drop: ${board.name}`, async ({ page }) => {
    await open(page, board.file)
    const edges = page.locator('.react-flow__edge')
    const total = await edges.count()
    expect(total).toBeGreaterThan(0)
    const spot = await grabbable(page)
    const ownEdges = page.locator(`.react-flow__edge:has([data-ends~="${spot.id}"])`)
    const own = await ownEdges.count()
    const ownLabels = page.locator(`[data-label][data-ends~="${spot.id}"]`)
    const labels = await ownLabels.count()
    expect(labels).toBeGreaterThan(0)
    expect(own).toBeGreaterThan(0)
    const pathsBefore = await page.evaluate(() => [...document.querySelectorAll('.react-flow__edge-path')].map((p) => p.getAttribute('d')))

    const otherPaths = await page.evaluate(
      (id) =>
        Object.fromEntries(
          [...document.querySelectorAll('g[data-edge]')]
            .filter((g) => !(g.getAttribute('data-ends') ?? '').split(' ').includes(id))
            .map((g) => [g.getAttribute('data-edge'), g.querySelector('.react-flow__edge-path')?.getAttribute('d')]),
        ),
      spot.id,
    )
    await page.mouse.move(spot.x, spot.y)
    await page.mouse.down()
    await page.mouse.move(spot.x + 30, spot.y + 10, { steps: 3 })
    // Sweep the card around: its lines stay drawn, its labels are hidden, and every other line stays where it was.
    for (let i = 1; i <= 40; i++) {
      const t = (i / 40) * Math.PI * 2
      await page.mouse.move(spot.x + Math.sin(t) * 200, spot.y + (1 - Math.cos(t)) * 90)
      await nextFrame(page)
      expect(await ownEdges.count()).toBe(own)
      expect(await edges.count()).toBe(total)
    }
    await expect(ownLabels).toHaveCount(labels)
    for (let i = 0; i < labels; i++) await expect(ownLabels.nth(i)).toHaveAttribute('data-moving', 'true')
    expect(
      await page.evaluate(
        (id) =>
          Object.fromEntries(
            [...document.querySelectorAll('g[data-edge]')]
              .filter((g) => !(g.getAttribute('data-ends') ?? '').split(' ').includes(id))
              .map((g) => [g.getAttribute('data-edge'), g.querySelector('.react-flow__edge-path')?.getAttribute('d')]),
          ),
        spot.id,
      ),
    ).toEqual(otherPaths)
    await page.mouse.up()
    await settleMap(page)
    await expect(edges).toHaveCount(total)
    await expect(ownEdges).toHaveCount(own)
    await expect(ownLabels).toHaveCount(labels)
    // Every line is drawn again.
    const pathsAfter = await page.evaluate(() => [...document.querySelectorAll('.react-flow__edge-path')].map((p) => p.getAttribute('d')))
    expect(pathsAfter.length).toBe(pathsBefore.length)
  })
}

test('Escape during a drag puts the lines of the card back where they were', async ({ page }) => {
  await open(page, BOARD_FILE)
  const spot = await grabbable(page)
  const edges = page.locator('.react-flow__edge')
  const total = await edges.count()
  const pathsBefore = await page.evaluate(() => [...document.querySelectorAll('.react-flow__edge-path')].map((p) => p.getAttribute('d')).sort())
  await page.mouse.move(spot.x, spot.y)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(spot.x + i * 10, spot.y + i * 6)
    await nextFrame(page)
  }
  expect(await edges.count()).toBe(total)
  expect(await page.evaluate(() => [...document.querySelectorAll('.react-flow__edge-path')].map((p) => p.getAttribute('d')).sort())).not.toEqual(pathsBefore)
  await page.keyboard.press('Escape')
  await nextFrame(page)
  await expect(edges).toHaveCount(total)
  expect(await page.evaluate(() => [...document.querySelectorAll('.react-flow__edge-path')].map((p) => p.getAttribute('d')).sort())).toEqual(pathsBefore)
  await page.mouse.up()
  await settleMap(page)
  await expect(edges).toHaveCount(total)
  const pathsAfter = await page.evaluate(() => [...document.querySelectorAll('.react-flow__edge-path')].map((p) => p.getAttribute('d')).sort())
  expect(pathsAfter).toEqual(pathsBefore)
})
