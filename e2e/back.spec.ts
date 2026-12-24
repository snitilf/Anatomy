/// <reference lib="dom" />
import type { Locator, Page } from '@playwright/test'
import { box } from './geometry.ts'
import { drawerRested, open, settleMap } from './helpers.ts'
import { bareSpot, middle } from './interaction.ts'
import { expect, test } from './test.ts'

const BOARD = 'e2e/fixtures/url-shortener.board.json'

const side = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' })
const back = (page: Page) => side(page).getByRole('button', { name: /^Back to / })
const title = (page: Page) => side(page).getByRole('heading', { level: 2 })
const card = (page: Page, id: string) => page.locator(`.react-flow__node-card[data-id="${id}"]`)
const composer = (page: Page) => page.locator('[data-composer]')
const scroller = (page: Page) => side(page).locator('[data-scroll]')
const places = (page: Page) => page.getByRole('navigation', { name: 'Places' })
const overview = (page: Page) => page.getByTestId('overview')
const column = (page: Page) => page.locator('[data-overview-column]')
/** How far the Overview is read: its page is what scrolls. */
const readTo = (page: Page) => overview(page).evaluate((el) => el.scrollTop)
/** Within a pixel of the place that was left. */
const expectReadTo = (page: Page, place: number) => expect.poll(async () => Math.abs((await readTo(page)) - place)).toBeLessThanOrEqual(1)

async function pick(page: Page, id: string) {
  await card(page, id).click()
  await expect(card(page, id)).toHaveClass(/selected/)
  await drawerRested(page)
  await settleMap(page)
}

const connections = (page: Page) => side(page).getByRole('region', { name: 'Connections' })
/** The fold of the Connections section. */
const fold = (page: Page) => connections(page).getByRole('button', { name: /^Connections/ })
/** The part at the other end of the first connection listed. */
const connection = (page: Page) => connections(page).locator('li > button').first()

test('Back returns to the page a link left, as it was, with the words that were not sent', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 380 })
  await open(page, BOARD)
  const board = (await title(page).textContent())!
  await expect(back(page)).toHaveCount(0)

  await pick(page, 'web-form')
  await expect(back(page)).toHaveAccessibleName('Back to Board')
  await composer(page).fill('half a thought')
  // A click may scroll its target into view first, so the place to come back to is read as the press lands.
  await scroller(page).evaluate((el) => el.addEventListener('pointerdown', () => (el.ownerDocument.body.dataset.left = String(el.scrollTop)), true))
  await connection(page).click()
  const scrolled = Number(await page.locator('body').getAttribute('data-left'))
  expect(scrolled).toBeGreaterThan(0)
  await expect(title(page)).not.toHaveText('Web form')
  await expect(back(page)).toHaveAccessibleName('Back to Web form')
  // A fold is one choice for every part, so it is closed on the second page, and Back must bring back the first one.
  await fold(page).click()
  await expect(fold(page)).toHaveAttribute('aria-expanded', 'false')

  await back(page).click()
  await expect(title(page)).toHaveText('Web form')
  await expect(title(page)).toBeFocused()
  await expect(card(page, 'web-form')).toHaveClass(/selected/)
  await expect(composer(page)).toHaveValue('half a thought')
  await expect(fold(page)).toHaveAttribute('aria-expanded', 'true')
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBe(scrolled)

  await back(page).click()
  await expect(title(page)).toHaveText(board)
  await expect(back(page)).toHaveCount(0)
})

/** Draws a circle around a card and shows its page. */
async function circle(page: Page, id: string) {
  const box = (await card(page, id).boundingBox())!
  await page.keyboard.press('o')
  await page.mouse.move(box.x - 12, box.y - 12)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width + 12, box.y + box.height + 12, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.press('v')
  await expect(title(page)).toHaveText('Circle')
}

/** The name of the page in the head of the panel, which shows once the title has scrolled away. */
const shortName = (page: Page) => side(page).locator('[data-page-name]')
const opacity = (target: Locator, pseudo?: string) => target.evaluate((el, p) => Number(getComputedStyle(el, p).opacity), pseudo)

for (const pointer of ['fine', 'coarse'] as const)
  test(`with a ${pointer} pointer, Back, the cross and the title have one place on every page, and none covers another`, async ({ page }) => {
    if (pointer === 'coarse') {
      const devtools = await page.context().newCDPSession(page)
      await devtools.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] })
    }
    await open(page, BOARD)
    const seen: Record<string, number[]> = {}
    const look = async (name: string) => {
      const [b, x, t] = [await box(back(page)), await box(side(page).getByRole('button', { name: /^Close/ })), await box(title(page))]
      expect(b.bottom, `${name}: Back ends over the title`).toBeLessThanOrEqual(t.top)
      expect(x.bottom, `${name}: the cross ends over the title`).toBeLessThanOrEqual(t.top)
      expect(b.right, `${name}: Back ends before the cross`).toBeLessThanOrEqual(x.left)
      seen[name] = [b.left, b.top, x.left, x.top, t.top]
    }
    await pick(page, 'web-form')
    await look('part')
    await connections(page).locator('li > button').nth(1).click()
    await drawerRested(page)
    await look('connection')
    await circle(page, 'web-form')
    await look('circle')
    expect(new Set(Object.values(seen).map((at) => at.join())).size, JSON.stringify(seen)).toBe(1)
  })

test('the name of a page takes the place of its title in the head as the page scrolls, and a new page starts without it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 420 })
  await open(page, BOARD)
  await pick(page, 'create-endpoint')
  expect(await opacity(shortName(page))).toBe(0)
  const at = await box(back(page))
  await scroller(page).evaluate((el) => (el.scrollTop = 120))
  await expect(shortName(page)).toHaveText('Create endpoint')
  await expect.poll(() => opacity(shortName(page))).toBe(1)
  await expect.poll(() => opacity(shortName(page).locator('xpath=..'), '::after')).toBe(1)
  expect(await box(back(page)), 'Back stays').toEqual(at)
  // A page that does not scroll takes nothing over from the one before.
  await page.setViewportSize({ width: 1440, height: 900 })
  await circle(page, 'web-form')
  await expect.poll(() => opacity(shortName(page))).toBe(0)
  await expect.poll(() => opacity(shortName(page).locator('xpath=..'), '::after')).toBe(0)
})

test('the name is in the head from the first frames of a page that comes back scrolled, while the old page still fades', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 420 })
  await open(page, BOARD)
  await pick(page, 'create-endpoint')
  await scroller(page).evaluate((el) => (el.scrollTop = 120))
  await connection(page).click()
  await drawerRested(page)
  await expect(title(page)).not.toHaveText('Create endpoint')
  const fading = page.evaluate(
    () =>
      new Promise<boolean[]>((resolve) => {
        const seen: boolean[] = []
        const tick = () => {
          const old = document.querySelector('#sidebar [class*="ghosts"] > *')
          if (old && document.querySelector('#sidebar [data-scroll]')!.scrollTop > 0)
            seen.push(document.querySelector('[data-page-name]')!.parentElement!.hasAttribute('data-titled'))
          if (!old && seen.length > 0) resolve(seen)
          else requestAnimationFrame(tick)
        }
        tick()
      }),
  )
  await back(page).click()
  // The first frame may still be the one in which the page is put to its place.
  expect((await fading).slice(1)).not.toContain(false)
  await expect(shortName(page)).toHaveText('Create endpoint')
  await expect.poll(() => opacity(shortName(page))).toBe(1)
})

for (const width of [1440, 720])
  test(`at ${width}, a link from the panel to the Overview has a way back there, in sight, to the page as it was`, async ({ page }) => {
    await page.setViewportSize({ width, height: 420 })
    await open(page, BOARD)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('combobox').fill('Create endpoint')
    await page.keyboard.press('Enter')
    await expect(title(page)).toHaveText('Create endpoint')
    await drawerRested(page)
    const link = side(page).locator('[data-overview-count]').first()
    await link.scrollIntoViewIfNeeded()
    const scrolled = await scroller(page).evaluate((el) => el.scrollTop)
    expect(scrolled).toBeGreaterThan(0)
    await link.click()
    const onPage = overview(page).getByRole('button', { name: 'Back to Create endpoint' })
    await expect(onPage).toBeInViewport({ ratio: 1 })
    // It stays while the user looks at the other views, and the views stay on one line beside it.
    await overview(page).getByRole('button', { name: 'Goal' }).click()
    await expect(onPage).toBeInViewport({ ratio: 1 })
    if (width === 720) {
      const tops = await overview(page)
        .locator('[data-overview-view]')
        .evaluateAll((all) => all.map((el) => el.getBoundingClientRect().top))
      expect(new Set(tops).size).toBe(1)
    }
    await onPage.click()
    await expect(page.locator('main')).toHaveAttribute('data-view', 'map')
    await expect(title(page)).toHaveText('Create endpoint')
    await expect(title(page)).toBeFocused()
    await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBe(scrolled)
  })

test('the Overview has no way back when its own button opened it', async ({ page }) => {
  await open(page, BOARD)
  await pick(page, 'web-form')
  await places(page).getByRole('button', { name: 'Overview' }).click()
  await expect(overview(page)).toBeVisible()
  await expect(overview(page).getByRole('button', { name: /^Back to/ })).toHaveCount(0)
})

test('Back returns from a part that a drawing touches to the drawing, with its note', async ({ page }) => {
  await open(page, BOARD)
  await page.keyboard.press('p')
  const spot = await middle(card(page, 'web-form'))
  await page.mouse.move(spot.x - 40, spot.y)
  await page.mouse.down()
  await page.mouse.move(spot.x + 40, spot.y + 10, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.press('v')
  await page.mouse.click(spot.x, spot.y + 5)
  await expect(title(page)).toHaveText('Drawing')
  await side(page).getByRole('textbox', { name: 'Note' }).fill('look at this')

  await side(page).getByRole('button', { name: 'Web form' }).click()
  await expect(title(page)).toHaveText('Web form')
  await expect(back(page)).toHaveAccessibleName('Back to look at this')
  await back(page).click()
  await expect(title(page)).toHaveText('Drawing')
  await expect(side(page).getByRole('textbox', { name: 'Note' })).toHaveValue('look at this')
})

for (const [way, end] of [
  ['the Close cross', (page: Page) => side(page).getByRole('button', { name: 'Close', exact: true }).click()],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
  [
    'a click on the empty map',
    async (page: Page) => {
      const at = await bareSpot(page)
      await page.mouse.click(at.x, at.y)
    },
  ],
] as const) {
  test(`${way} ends the trail`, async ({ page }) => {
    await open(page, BOARD)
    await pick(page, 'web-form')
    await connection(page).click()
    await expect(back(page)).toBeVisible()
    await end(page)
    await expect(title(page)).not.toHaveText('Web form')
    await expect(back(page)).toHaveCount(0)
  })
}

test('a page whose drawing was deleted is passed over', async ({ page }) => {
  await open(page, BOARD)
  await pick(page, 'web-form')
  await page.keyboard.press('o')
  const at = await bareSpot(page)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + 60, at.y + 40, { steps: 4 })
  await page.mouse.up()
  await page.keyboard.press('v')
  await page.mouse.click(at.x, at.y + 20)
  await expect(title(page)).toHaveText('Circle')
  await side(page).getByRole('button', { name: 'Delete' }).click()
  await expect(title(page)).not.toHaveText('Circle')
  await expect(back(page)).toHaveAccessibleName('Back to Web form')
})

for (const [section, file] of [
  ['Open items', BOARD],
  ['References', 'src/examples/claude-code-harness.board.json'],
] as const)
  test(`from ${section} of the Overview, Back returns to the same section at the same place`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 360 })
    await open(page, file)
    await places(page).getByRole('button', { name: 'Overview' }).click()
    await overview(page)
      .getByRole('button', { name: new RegExp(`^${section}`) })
      .click()
    const link = column(page).locator('[data-about-link]').last()
    await link.scrollIntoViewIfNeeded()
    const before = await readTo(page)
    expect(before).toBeGreaterThan(0)
    await link.click()
    await expect(page.locator('main')).toHaveAttribute('data-view', 'map')
    await expect(back(page)).toHaveAccessibleName(`Back to ${section}`)

    await back(page).click()
    await expect(overview(page)).toBeVisible()
    await expect(column(page).getByRole('heading', { name: section })).toBeFocused()
    await expectReadTo(page, before)

    // The browser's Back goes to the view that was just left, and leaves the trail as it is.
    await page.goBack()
    await expect(page.locator('main')).toHaveAttribute('data-view', 'map')
    await expect(back(page)).toHaveCount(0)
  })

for (const [what, target] of [
  ['a part under "What it is made of"', (page: Page) => column(page).locator('[data-about-link]').last()],
  ['the button of the first walkthrough', (page: Page) => column(page).getByRole('button', { name: 'Start the first walkthrough' })],
] as const)
  test(`from the first page of the Overview, Back returns there after ${what}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 360 })
    await open(page, BOARD)
    await places(page).getByRole('button', { name: 'Overview' }).click()
    // A place that is not the top, with the target in sight.
    await overview(page).evaluate((el) => (el.scrollTop = 40))
    await target(page).scrollIntoViewIfNeeded()
    const before = await readTo(page)
    expect(before).toBeGreaterThan(0)
    await target(page).click()
    await expect(page.locator('main')).toHaveAttribute('data-view', 'map')
    await expect(back(page)).toHaveAccessibleName('Back to Overview')

    await back(page).click()
    await expect(column(page).getByRole('heading', { level: 1 })).toBeFocused()
    await expectReadTo(page, before)
    await places(page).getByRole('button', { name: 'Map' }).click()
    await expect(page.getByRole('region', { name: /^Walkthrough:/ })).toHaveCount(0)
  })

test('the step of a walkthrough comes back as it was', async ({ page }) => {
  await open(page, BOARD)
  await side(page)
    .getByRole('button', { name: /^Start/ })
    .click()
  const walk = page.getByRole('region', { name: /^Walkthrough:/ })
  await expect(walk).toBeVisible()
  await walk.getByRole('button', { name: 'Next' }).click()
  const step = await walk.getByText(/^Step \d of \d$/).textContent()
  await settleMap(page, 300, 3000)

  // A part on the map puts the walkthrough aside, and Back goes on with it.
  await pick(page, 'create-endpoint')
  await expect(walk.getByRole('button', { name: 'Continue' })).toBeVisible()
  await back(page).click()
  await expect(walk.getByRole('button', { name: 'Next' })).toBeVisible()
  await expect(walk.getByText(step!)).toBeVisible()

  // A part on the Overview ends it, and Back brings the Overview and the step under it back.
  await places(page).getByRole('button', { name: 'Overview' }).click()
  await column(page).locator('[data-about-link]').first().click()
  await expect(walk).toHaveCount(0)
  await back(page).click()
  await places(page).getByRole('button', { name: 'Map' }).click()
  await expect(walk.getByText(step!)).toBeVisible()
})

test('another board starts with no trail', async ({ page }) => {
  await open(page, BOARD)
  await pick(page, 'web-form')
  await expect(back(page)).toBeVisible()
  await page.getByRole('banner').locator('[aria-haspopup]').first().click()
  await page.getByRole('button', { name: 'Anatomy itself' }).click()
  await expect(title(page)).toHaveText('How a board becomes a map')
  await expect(back(page)).toHaveCount(0)
})

test('Back to the Overview ends the walkthrough that the Overview started', async ({ page }) => {
  await open(page, BOARD)
  await places(page).getByRole('button', { name: 'Overview' }).click()
  await overview(page)
    .getByRole('button', { name: /^Walkthroughs/ })
    .click()
  await column(page)
    .getByRole('button', { name: /^Start/ })
    .first()
    .click()
  const walk = page.getByRole('region', { name: /^Walkthrough:/ })
  await expect(walk).toBeVisible()
  await expect(back(page)).toHaveAccessibleName('Back to Walkthroughs')

  await back(page).click()
  await expect(column(page).getByRole('heading', { name: 'Walkthroughs' })).toBeFocused()
  await places(page).getByRole('button', { name: 'Map' }).click()
  await expect(card(page, 'web-form')).toBeVisible()
  await expect(walk).toHaveCount(0)
})
