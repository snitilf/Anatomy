import { expect, test, type Page } from '@playwright/test'
import { cardCenter, dragLine, openStandInFolder, raw, settle, settleMap, storedLayer, toFar, viewport, writeStandInFile, zoomOf } from './helpers'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const mark = (page: Page) => page.locator('[data-mark]')
const lit = (page: Page) => page.locator('[data-target][data-on]')
const tool = (page: Page, name: string) => page.getByRole('toolbar', { name: 'Whiteboard tools' }).getByRole('button', { name })
const middle = async (page: Page, id: string) => (await cardCenter(page, id))!

/** Where the arrow is on the screen: its tail and its tip. */
const ends = (page: Page) =>
  page.evaluate(() => {
    const path = document.querySelector<SVGPathElement>('[data-mark] path')!
    const [from, to] = [...path.getAttribute('d')!.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)].map((m) =>
      new DOMPoint(Number(m[1]), Number(m[2])).matrixTransform(path.getScreenCTM()!),
    )
    return { from: { x: from!.x, y: from!.y }, to: { x: to!.x, y: to!.y } }
  })

/** How far outside the card a place is, in pixels of the card. */
async function offCard(page: Page, id: string, p: { x: number; y: number }) {
  const box = (await page.locator(`.react-flow__node[data-id="${id}"]`).boundingBox())!
  const away = Math.max(box.x - p.x, p.x - box.x - box.width, box.y - p.y, p.y - box.y - box.height)
  return away / (await zoomOf(page))
}
async function expectOnCards(page: Page, from: string, to: string) {
  await expect.poll(async () => Math.abs((await offCard(page, from, (await ends(page)).from)) - 4), 'the tail is at its part').toBeLessThan(1)
  await expect.poll(async () => Math.abs((await offCard(page, to, (await ends(page)).to)) - 4), 'the head is at its part').toBeLessThan(1)
}

async function withArrow(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openStandInFolder(page, REFUND)
  await settleMap(page)
  await page.keyboard.press('a')
  await dragLine(page, await middle(page, 'refund-request'), await middle(page, 'payout-ledger'))
  await expect(mark(page)).toHaveCount(1)
}

test('an arrow lights the parts that it will stick to, and the map stays still', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openStandInFolder(page, REFUND)
  await settleMap(page)
  await page.keyboard.press('a')
  await expect(tool(page, 'Arrow')).toHaveAttribute('aria-pressed', 'true')
  const before = await viewport(page)
  const [a, b] = [await middle(page, 'refund-request'), await middle(page, 'payout-ledger')]
  await page.mouse.move(a.x - 2, a.y)
  await page.mouse.move(a.x, a.y)
  // Before the press, where the tail would go.
  await expect(lit(page)).toHaveCount(1)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 8 })
  await expect(lit(page)).toHaveCount(2)
  await page.mouse.up()
  await expect(lit(page)).toHaveCount(0)
  await expect(mark(page)).toHaveAccessibleName('Arrow, Refund request to Payout ledger')
  await expectOnCards(page, 'refund-request', 'payout-ledger')
  expect(await viewport(page)).toBe(before)
  // The tool stays, as the pen does, so the next arrow needs no second press.
  await expect(tool(page, 'Arrow')).toHaveAttribute('aria-pressed', 'true')

  // Escape in the middle of the next one leaves nothing of it.
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(a.x + 200, a.y + 200, { steps: 4 })
  await page.keyboard.press('Escape')
  await expect(lit(page)).toHaveCount(0)
  await page.mouse.up()
  await expect(mark(page)).toHaveCount(1)
})

test('an arrow follows its parts: a drag of a part or a group, undo, a reload and the far view', async ({ page }) => {
  await withArrow(page)
  await page.keyboard.press('v')
  const at = await middle(page, 'payout-ledger')
  // While the part is in the hand, not only after it.
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x - 60, at.y + 160, { steps: 8 })
  await expectOnCards(page, 'refund-request', 'payout-ledger')
  await page.mouse.up()
  await expectOnCards(page, 'refund-request', 'payout-ledger')
  await page.keyboard.press('ControlOrMeta+z')
  await expectOnCards(page, 'refund-request', 'payout-ledger')
  await page.keyboard.press('ControlOrMeta+Shift+z')
  await expectOnCards(page, 'refund-request', 'payout-ledger')
  // A group in the hand takes its parts, and the arrow, with it.
  const name = (await page.locator('[data-group-name="screens"]').boundingBox())!
  await dragLine(page, { x: name.x + name.width / 2, y: name.y + name.height / 2 }, { x: name.x + name.width / 2 + 40, y: name.y + 60 })
  await expectOnCards(page, 'refund-request', 'payout-ledger')

  // Tidy layout puts the parts back, and the arrow comes along.
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Tidy layout')
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  await settleMap(page)
  await expectOnCards(page, 'refund-request', 'payout-ledger')

  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
  await page.reload()
  await settleMap(page)
  await expect(mark(page)).toHaveAccessibleName('Arrow, Refund request to Payout ledger')
  await expectOnCards(page, 'refund-request', 'payout-ledger')
  // The file holds it as a line that an older version draws, and what it sticks to beside it.
  const layer = (await storedLayer(page)) as unknown as {
    marks: { id: string; kind: string }[]
    arrows: Record<string, { from: { id: string }; to: { id: string } }>
  }
  expect(layer.marks.map((m) => m.kind)).toEqual(['stroke'])
  expect(layer.arrows[layer.marks[0]!.id]).toMatchObject({ from: { id: 'refund-request' }, to: { id: 'payout-ledger' } })

  if (await toFar(page)) await expectOnCards(page, 'refund-request', 'payout-ledger')
})

test('an end of the chosen arrow can be taken to another part, and the arrow says what it still needs', async ({ page }) => {
  await withArrow(page)
  const panel = page.getByRole('complementary')
  await expect(panel.getByText('Not sent')).toBeVisible()
  await page.keyboard.press('v')
  const tip = async () => (await ends(page)).to
  await dragLine(page, await tip(), await middle(page, 'policy-check'))
  await expect(mark(page)).toHaveAccessibleName('Arrow, Refund request to Policy check')
  // To the empty map: the arrow stays there, and says what is missing.
  const map = (await page.locator('.react-flow').boundingBox())!
  await dragLine(page, await tip(), { x: map.x + map.width - 60, y: map.y + 40 })
  await expect(mark(page)).toHaveAccessibleName('Arrow from Refund request')
  await expect(panel.getByText('Point it at a part')).toBeVisible()
  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Notes/ })
    .click()
  await expect(panel.getByText('Not finished')).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Arrow from Refund request', exact: true })).toBeVisible()
  await page.keyboard.press('ControlOrMeta+z')
  await expect(page.getByRole('button', { name: 'Refund request to Policy check', exact: true })).toBeVisible()
})

test('an arrow stays where it was when a revision takes its part away, and says so', async ({ page }) => {
  await withArrow(page)
  await expect(page.locator('[data-save-state="saved"]')).toBeAttached()
  const next = structuredClone(raw(REFUND)) as unknown as {
    revision: number
    components: { id: string }[]
    relationships: { from: string; to: string }[]
    items: unknown[]
    scenarios: unknown[]
  }
  next.revision += 1
  next.components = next.components.filter((c) => c.id !== 'payout-ledger')
  next.relationships = next.relationships.filter((r) => r.from !== 'payout-ledger' && r.to !== 'payout-ledger')
  next.items = []
  next.scenarios = []
  await writeStandInFile(page, 'board.json', JSON.stringify(next))
  await expect(page.locator('.react-flow__node-card[data-id="payout-ledger"]:not([data-ghost])')).toHaveCount(0)
  await settle(page)
  await expect(mark(page)).toHaveCount(1)
  await mark(page).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('complementary').getByText('left the board')).toBeVisible()
})

test('the key A writes an a in a field, and takes the arrow on the map', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await openStandInFolder(page, REFUND)
  await page.keyboard.press('c')
  await page.keyboard.type('a a')
  await expect(page.locator('textarea:focus')).toHaveValue('a a')
  await expect(tool(page, 'Arrow')).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  await page.keyboard.press('a')
  await expect(tool(page, 'Arrow')).toHaveAttribute('aria-pressed', 'true')
  await tool(page, 'Arrow').hover()
  await expect(page.getByRole('tooltip')).toHaveText(/Arrow\s*A/)
})
