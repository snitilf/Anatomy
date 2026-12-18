/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Locator, Page } from '@playwright/test'
import { rested } from './geometry.ts'
import { grabbable, open, openedView, pickPart, sendButton } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'

/*
 * The control foundation: one button system with four variants and three sizes, one segmented control, and the
 * shared rules for press, focus, and a coarse pointer. Geometry is read from the page as drawn, by role and text, never by class.
 *
 * The scenes below hold only the surfaces that the control system covers: the start screen, the Send popover, the Open menu, the walkthrough
 * bar, and the note field's switch. Everything else on a scene is listed in LATER, each entry with the change that adopts it.
 */

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const AT = '2026-11-14T00:00:00.000Z'
/** The heights of a button with a fine pointer: small, default, large. */
const HEIGHTS = [24, 28, 32]

interface Probe {
  name: string
  height: number
  width: number
  /** The area that answers a press: the box, grown by the invisible hit area around it. */
  hitHeight: number
  hitWidth: number
  /** A label or a pill drawn on the map itself, such as "Zoom to this group". It sizes to the map, not to a control. */
  onMap: boolean
  card: boolean
  where: string
  /** The labelled section of a list the button sits in, such as the examples of the Open menu. */
  list: string
  /** The lesson drafting-table workshop buttons. */
  lessonDrafting: boolean
}

/**
 * Every button on the page, as drawn: its box, its hit area, and where it sits. Playwright finds the buttons and measures
 * them in two steps, and a button that leaves the page between them, such as the stand-in of the Settings menu, measures
 * 0 x 0. The page is then measured again.
 */
async function probe(scope: Page | Locator): Promise<Probe[]> {
  for (;;) {
    const all = await measure(scope)
    if (all.every((p) => p.connected)) return all
  }
}

const measure = (scope: Page | Locator): Promise<(Probe & { connected: boolean })[]> =>
  scope.getByRole('button').evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect()
      const after = getComputedStyle(el, '::after')
      const grown = (side: 'height' | 'width') => {
        const value = parseFloat(after[side])
        return Number.isFinite(value) && after.position === 'absolute' ? value : 0
      }
      const region = el.closest('[data-testid], [role="region"], [role="dialog"], [role="navigation"], [role="toolbar"], header, aside')
      return {
        name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 48),
        height: Math.round(box.height * 10) / 10,
        width: Math.round(box.width * 10) / 10,
        hitHeight: Math.max(box.height, grown('height')),
        hitWidth: Math.max(box.width, grown('width')),
        // An example card is a button that holds a map preview. It is a card, not a control.
        card: el.querySelector('[data-testid^="example-preview-"]') !== null,
        onMap: el.closest('.react-flow__viewport') !== null,
        lessonDrafting: el.closest('.ag-controls') !== null,
        list: el.closest('section[aria-labelledby]')?.getAttribute('aria-labelledby') ?? '',
        where: region?.getAttribute('data-testid') ?? region?.getAttribute('aria-label') ?? region?.tagName.toLowerCase() ?? '',
        connected: el.isConnected,
      }
    }),
  )

/*
 * Buttons that do not follow the sizes yet. The list is empty: every button follows them.
 */
const LATER: { until: string; reason: string; match: (p: Probe) => boolean }[] = []

/**
 * Allowed exceptions:
 * The lesson dialog's drafting-table buttons keep their purposeful drafting-table style.
 */
const ALLOWED_EXCEPTIONS: { reason: string; match: (p: Probe) => boolean }[] = [
  { reason: 'the lesson dialog drafting-table buttons keep their purposeful drafting-table style', match: (p) => p.lessonDrafting },
]

const later = (p: Probe) => LATER.some((entry) => entry.match(p))
const isException = (p: Probe) => ALLOWED_EXCEPTIONS.some((entry) => entry.match(p))
const controls = (all: Probe[]) => all.filter((p) => !p.card && !p.onMap && !later(p) && !isException(p))
const label = (p: Probe) => `${p.where}: ${p.name} (${p.height} x ${p.width})`

async function expectSizes(scope: Page | Locator) {
  const bad = controls(await probe(scope)).filter((p) => !HEIGHTS.includes(p.height))
  expect(bad.map(label)).toEqual([])
}

async function expectHitAreas(page: Page, scope: Page | Locator = page) {
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
  const small = controls(await probe(scope)).filter((p) => p.hitHeight < 44 || p.hitWidth < 44)
  expect(small.map((p) => `${p.where}: ${p.name} (${p.hitHeight} x ${p.hitWidth})`)).toEqual([])
}

/** The paint of a button that a press changes. */
const look = (button: Locator) =>
  button.evaluate((el) => {
    const style = getComputedStyle(el)
    return { background: style.backgroundColor, transform: style.transform, color: style.color }
  })

/** A color token as the page paints it, so it compares with a computed background. */
const paint = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('i')
    probe.style.background = `var(${name})`
    document.body.append(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()
    return color
  }, token)

/** Waits until no transition runs on the button, so its paint is the one its state gives it. */
const atRest = (button: Locator) => expect.poll(() => button.evaluate((el) => el.getAnimations().length)).toBe(0)

/** Hovers a button, waits for the hover to settle, then holds the mouse down on it. The press is read before release and then cancelled. */
async function press(page: Page, button: Locator) {
  const box = (await button.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect.poll(() => button.evaluate((el) => el.matches(':hover'))).toBe(true)
  await atRest(button)
  const rest = await look(button)
  await page.mouse.down()
  const held = await look(button)
  // Releasing away from the button cancels the click, so the press changes nothing else on the page.
  await page.mouse.move(box.x + box.width + 40, box.y + box.height + 40)
  await page.mouse.up()
  return { rest, held }
}

/** Tabs until the button has focus. */
async function tabTo(page: Page, button: Locator, limit = 60) {
  for (let i = 0; i < limit; i++) {
    if (await button.evaluate((el) => el === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error('Tab never reached the button')
}

/** The focus ring is a box shadow in the focus color. */
const ring = (button: Locator) => button.evaluate((el) => getComputedStyle(el).boxShadow)

/** A popover opens in one frame and follows its anchor, so geometry is read once its box has come to rest. */
const settled = (panel: Locator) => rested(panel)

const popover = (page: Page) => page.getByRole('dialog', { name: 'Send to agent' })

/** The shortener with a note to send and one drawing that has no note, which the popover leaves out. */
async function openWithItems(page: Page) {
  const { text, layer } = await everyState()
  const own = layer as unknown as Record<string, unknown>
  own.sent = undefined
  own.answers = []
  own.notes = [{ id: 'note-first0001', kind: 'note', text: 'A note to send', target: { type: 'board' }, targetFingerprint: 'x', createdAt: AT, updatedAt: AT }]
  own.marks = [{ id: 'mark-skip00001', kind: 'rect', x: 4200, y: 4200, width: 120, height: 80, createdAt: AT }]
  await seedFolder(page, text, own)
  await page.goto('/')
  await expect(page.getByRole('banner').getByRole('button', { name: /^Send/ })).toBeVisible()
  await toMap(page)
}

/** The start screen of a project folder with no board yet, which is where the large buttons of the start screen are. */
async function openEmptyFolder(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem('anatomy:test-folder') === null)
      localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: 'project', files: {}, remembered: false }))
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'project has no board yet.' })).toBeVisible()
}

/** A crowded or narrow window opens on the Overview. These tests are about the map, so they go there. */
async function toMap(page: Page) {
  if ((await openedView(page)) === 'overview') await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
}

async function startWalkthrough(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Play Approve and pay')
  await page.keyboard.press('Enter')
  const bar = page.getByRole('region', { name: 'Walkthrough: Approve and pay' })
  await expect(bar).toBeVisible()
  await stepAtRest(page)
  return bar
}

/**
 * Waits until the step is at rest: its camera has landed and every line it follows has drawn. A step can glide out of the
 * far view, which takes the far view's buttons off the page, so the map is read only once it holds still.
 */
async function stepAtRest(page: Page) {
  await expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')
  await expect(page.locator('.react-flow__edge g[data-highlighted] > path.react-flow__edge-path:not([data-drawn])')).toHaveCount(0)
}

test.describe('with a fine pointer', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  test('a folder with no board: Copy prompt is a large primary button and How to make a board a large default one', async ({ page }) => {
    await openEmptyFolder(page)
    const main = page.getByRole('main')
    const folder = main.getByRole('button', { name: 'Copy prompt' })
    const file = main.getByRole('button', { name: 'How to make a board' })
    await expect(folder).toBeVisible()
    expect((await folder.boundingBox())!.height).toBe(32)
    expect((await file.boundingBox())!.height).toBe(32)
    // The primary one fills with the accent. The other keeps a hairline on the raised fill.
    const accent = await page.evaluate(() => {
      const probe = document.createElement('i')
      probe.style.background = getComputedStyle(document.documentElement).getPropertyValue('--accent')
      document.body.append(probe)
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    })
    expect((await look(folder)).background).toBe(accent)
    expect((await look(file)).background).not.toBe(accent)
    await expectSizes(page)
  })

  test('the map: every control is 24, 28, or 32 high', async ({ page }) => {
    await open(page, REFUND)
    await expectSizes(page)
    await page.getByRole('button', { name: 'Search' }).click()
    await page.keyboard.press('Escape')
  })

  test('the pointer: an arrow over a card with Select, a hand only when the map itself moves', async ({ page }) => {
    await open(page, REFUND)
    const spot = await grabbable(page)
    /** The computed cursor of a card, read on the map node and on the card inside it. */
    const cursors = (id: string) =>
      page.evaluate((cardId) => {
        const node = document.querySelector(`.react-flow__node-card[data-id="${cardId}"]`)
        const card = node?.querySelector('[data-card]')
        return node && card ? { node: getComputedStyle(node).cursor, card: getComputedStyle(card).cursor } : undefined
      }, id)

    // With Select, an arrow sits over a card, on the node and on the card, at rest and while it moves.
    expect(await cursors(spot.id)).toEqual({ node: 'default', card: 'default' })

    // The Hand tool pans from anywhere, cards included: its hand still wins, and V brings the arrow back.
    await page.keyboard.press('h')
    expect(await cursors(spot.id)).toEqual({ node: 'grab', card: 'grab' })
    await page.keyboard.press('v')
    expect(await cursors(spot.id)).toEqual({ node: 'default', card: 'default' })

    // A drag of the empty map pans: the closed hand shows while it moves, and only then.
    const empty = await page.evaluate(() => {
      const box = document.querySelector('.react-flow__pane')!.getBoundingClientRect()
      for (let y = box.bottom - 12; y > box.top + 40; y -= 8) {
        for (let x = box.left + 12; x < box.right - 90; x += 8) {
          if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
        }
      }
      return undefined
    })
    expect(empty).toBeDefined()
    const pane = page.locator('.react-flow__pane')
    await page.mouse.move(empty!.x, empty!.y)
    await page.mouse.down()
    await page.mouse.move(empty!.x + 40, empty!.y, { steps: 6 })
    await expect(pane).toHaveCSS('cursor', 'grabbing')
    await page.mouse.up()
    await expect(pane).toHaveCSS('cursor', 'default')
  })

  test('the Send popover: the main action is large and primary, and a quiet line has no dead control', async ({ page }) => {
    await openWithItems(page)
    await sendButton(page).click()
    const panel = popover(page)
    await expect(panel).toBeVisible()
    await settled(panel)
    const main = panel.getByRole('button', { name: 'Send', exact: true })
    expect((await main.boundingBox())!.height).toBe(32)
    await expectSizes(panel)
    // Nothing is left to send after the press, and the result reads as a result.
    await main.click()
    await expect(panel.getByRole('status')).toContainText(/Sent \d+ items?/)
    await settled(panel)
    await expectSizes(panel)
  })

  test('the Send popover with nothing new', async ({ page }) => {
    await open(page, REFUND)
    await sendButton(page).click()
    await expect(popover(page).getByText('Nothing new to send.')).toBeVisible()
    await settled(popover(page))
    await expectSizes(popover(page))
  })

  test('the Open menu: its rows are 32 high, and a saved board has small buttons', async ({ page }) => {
    await open(page, REFUND)
    await page.getByRole('banner').locator('[data-board-menu]').click()
    const menu = page.getByRole('dialog', { name: 'Open' })
    await expect(menu).toBeVisible()
    await settled(menu)
    expect((await menu.getByRole('button', { name: /^Start screen/ }).boundingBox())!.height).toBe(32)
    // The board is kept in this browser, so the menu lists it.
    const saved = menu.getByRole('button', { name: /^Open Refund approval/ })
    await expect(saved).toBeVisible()
    expect((await saved.boundingBox())!.height).toBe(24)
    expect((await menu.getByRole('button', { name: /^Download Refund approval/ }).boundingBox())!.height).toBe(24)
    expect((await menu.getByRole('button', { name: /^Delete Refund approval/ }).boundingBox())!.height).toBe(24)
    await expectSizes(menu)
  })

  test('the walkthrough bar: Previous is a small icon button, Close is the Esc key cap, Next is a small primary button, and the last step says Done', async ({
    page,
  }) => {
    await open(page, REFUND)
    const bar = await startWalkthrough(page)
    const next = bar.getByRole('button', { name: 'Next' })
    await expect(next).toHaveText('Next')
    expect((await next.boundingBox())!.height).toBe(24)
    const previous = (await bar.getByRole('button', { name: 'Previous' }).boundingBox())!
    expect([previous.height, previous.width]).toEqual([24, 24])
    const esc = bar.getByRole('button', { name: 'Close walkthrough' })
    await expect(esc).toContainText('Esc')
    expect((await esc.boundingBox())!.height).toBe(24)
    await expectSizes(page)
    // Next is the labelled one and takes the focus, so Enter walks on.
    await expect(next).toBeFocused()
    for (let i = 0; i < 8 && (await bar.getByRole('button', { name: 'Next', exact: true }).count()); i++) await page.keyboard.press('Enter')
    const done = bar.getByRole('button', { name: 'Done' })
    await expect(done).toBeVisible()
    await expect(done).toBeFocused()
    expect((await done.boundingBox())!.height).toBe(24)
    await stepAtRest(page)
    await expectSizes(page)
    await page.keyboard.press('Enter')
    await expect(bar).toBeHidden()
  })

  test('the note field: Note and Question are one segmented choice, 24 high, with the checked one filled', async ({ page }) => {
    await open(page, REFUND)
    await page.keyboard.press('c')
    const field = page.getByRole('textbox', { name: 'Add a note' })
    await expect(field).toBeFocused()
    const group = page.getByRole('radiogroup', { name: 'Kind' })
    await expect(group).toBeVisible()
    expect((await group.boundingBox())!.height).toBe(24)
    const note = group.getByRole('radio', { name: 'Note' })
    const question = group.getByRole('radio', { name: 'Question' })
    await expect(note).toHaveAttribute('aria-checked', 'true')
    const checked = await look(note)
    expect((await look(question)).background).not.toBe(checked.background)
    // The checked segment is a fill with no line around it, and the unchecked one has neither. Both keep a 1px border, which forced colors draw, so the text does not move.
    const border = (el: Element) => ({ width: getComputedStyle(el).borderTopWidth, color: getComputedStyle(el).borderTopColor })
    const thumb = await note.evaluate(border)
    const bare = await question.evaluate(border)
    expect(thumb.width).toBe('1px')
    expect(bare.width).toBe('1px')
    expect(thumb.color).toBe('rgba(0, 0, 0, 0)')
    expect(checked.background).not.toBe('rgba(0, 0, 0, 0)')
    expect((await look(question)).background).toBe('rgba(0, 0, 0, 0)')
    expect(bare.color).toBe('rgba(0, 0, 0, 0)')
    // One tab stop for the group, and the arrow keys move inside it and take the choice along.
    await page.keyboard.press('Tab')
    await expect(note).toBeFocused()
    expect(await ring(note)).not.toBe('none')
    await page.keyboard.press('ArrowRight')
    await expect(question).toBeFocused()
    await expect(question).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('textbox', { name: 'Add a question' })).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await expect(note).toBeChecked()
  })

  test('an open menu holds its trigger on the open fill while the pointer is still over it', async ({ page }) => {
    await open(page, REFUND)
    const trigger = page.getByRole('banner').getByRole('button', { name: 'Settings' })
    const box = (await trigger.boundingBox())!
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await expect(page.getByRole('menu')).toBeVisible()
    await expect(trigger).toHaveAttribute('data-popup-open', '')
    await atRest(trigger)
    const over = await look(trigger)
    // Away from the trigger, the menu stays open and the trigger shows the open fill alone.
    await page.mouse.move(box.x - 300, box.y + 400)
    await expect.poll(() => trigger.evaluate((el) => el.matches(':hover'))).toBe(false)
    await atRest(trigger)
    await expect(page.getByRole('menu')).toBeVisible()
    const away = await look(trigger)
    expect(over.background).toBe(away.background)
    expect(over.color).toBe(away.color)
    await page.keyboard.press('Escape')
  })

  test('a tooltip never makes its button look pressed, and an open menu still does', async ({ page }) => {
    await open(page, REFUND)
    const hover = await paint(page, '--hover')
    const active = await paint(page, '--active')
    expect(hover).not.toBe(active)
    const bar = await startWalkthrough(page)
    // Close has a tooltip and nothing else. Settings has a tooltip and opens a menu.
    for (const button of [bar.getByRole('button', { name: 'Close walkthrough' }), page.getByRole('banner').getByRole('button', { name: 'Settings' })]) {
      const box = (await button.boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await expect(page.getByRole('tooltip')).toBeVisible()
      await atRest(button)
      expect((await look(button)).background).toBe(hover)
      await page.mouse.move(box.x - 300, box.y + 300)
      await expect(page.getByRole('tooltip')).toBeHidden()
    }
    const settings = page.getByRole('banner').getByRole('button', { name: 'Settings' })
    await settings.click()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.mouse.move(10, 450)
    await expect.poll(() => settings.evaluate((el) => el.matches(':hover'))).toBe(false)
    await atRest(settings)
    expect((await look(settings)).background).toBe(active)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
    await atRest(settings)
    expect((await look(settings)).background).not.toBe(active)
  })

  test('a press answers at once: the primary, default, quiet, and link variants each change on the way down', async ({ page }) => {
    await openEmptyFolder(page)
    // Primary and default: the start screen.
    const primary = await press(page, page.getByRole('main').getByRole('button', { name: 'Copy prompt' }))
    expect(primary.held.background).not.toBe(primary.rest.background)
    expect(primary.held.transform).not.toBe('none')
    expect(primary.held.transform).not.toBe(primary.rest.transform)
    const secondary = await press(page, page.getByRole('main').getByRole('button', { name: 'How to make a board' }))
    expect(secondary.held.background).not.toBe(secondary.rest.background)
    expect(secondary.held.transform).not.toBe(secondary.rest.transform)
  })

  test('a press on the quiet variant changes its fill and does not scale it', async ({ page }) => {
    await open(page, REFUND)
    const bar = await startWalkthrough(page)
    const { rest, held } = await press(page, bar.getByRole('button', { name: 'Close walkthrough' }))
    expect(held.background).not.toBe(rest.background)
    expect(held.transform).toBe('none')
  })

  test('a press on the link variant changes its color', async ({ page }) => {
    await openWithItems(page)
    await sendButton(page).click()
    await settled(popover(page))
    const link = popover(page).getByRole('button', { name: 'Show', exact: true })
    await expect(link).toBeVisible()
    expect((await link.boundingBox())!.height).toBe(24)
    // At rest it is underlined, so it reads as an action without hover or color.
    expect(await link.evaluate((el) => getComputedStyle(el).textDecorationLine)).toBe('underline')
    expect(await link.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
    const { rest, held } = await press(page, link)
    expect(held.color).not.toBe(rest.color)
  })

  test('Tab reaches the primary and default variants and shows the ring', async ({ page }) => {
    await openEmptyFolder(page)
    for (const name of ['Copy prompt', 'How to make a board']) {
      const button = page.getByRole('main').getByRole('button', { name })
      await tabTo(page, button)
      if (name === 'Copy prompt') {
        // A filled button stands its ring off by a gap, so the ink ring never joins the ink fill.
        const outline = await button.evaluate((el) => {
          const s = getComputedStyle(el)
          return { style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset, shadow: s.boxShadow }
        })
        expect(outline, `${name} has no ring`).toEqual({ style: 'solid', width: '2px', offset: '2px', shadow: 'none' })
      } else {
        expect(await ring(button), `${name} has no ring`).toContain('0px 0px 0px 2px')
      }
    }
  })

  test('Tab reaches the quiet variant and shows the ring', async ({ page }) => {
    await open(page, REFUND)
    const bar = await startWalkthrough(page)
    const close = bar.getByRole('button', { name: 'Close walkthrough' })
    await tabTo(page, close)
    expect(await ring(close)).toContain('0px 0px 0px 2px')
  })

  test('Tab reaches the link variant and shows the ring', async ({ page }) => {
    await openWithItems(page)
    await sendButton(page).click()
    const link = popover(page).getByRole('button', { name: 'Show', exact: true })
    await link.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(link).toBeFocused()
    expect(await ring(link)).not.toBe('none')
  })

  test('a disabled button is dimmed and shows no pointer, and an off step button takes no press', async ({ page }) => {
    await open(page, REFUND)
    await page.keyboard.press('c')
    await expect(page.getByRole('textbox', { name: 'Add a note' })).toBeFocused()
    // With nothing written Add is off.
    const add = page.getByRole('button', { name: /^Add/ })
    await expect(add).toBeDisabled()
    expect(await add.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.5')
    expect(await add.evaluate((el) => getComputedStyle(el).cursor)).toBe('default')
    await page.keyboard.press('Escape')
    // Previous is off on the first step. It keeps focus rules, so it is aria-disabled, and it answers no press and no hover.
    const bar = await startWalkthrough(page)
    const previous = bar.getByRole('button', { name: 'Previous' })
    await expect(previous).toHaveAttribute('aria-disabled', 'true')
    expect(await previous.evaluate((el) => getComputedStyle(el).opacity)).toBe('0.5')
    const { rest, held } = await press(page, previous)
    expect(held.transform).toBe(rest.transform)
    expect(held.background).toBe(rest.background)
  })

  test('the link picker: its trigger and rows follow the control sizes', async ({ page }) => {
    await open(page, REFUND)
    await pickPart(page, 'refund-request')
    await page.keyboard.press('l')
    const picker = page.getByRole('dialog', { name: 'Add link' })
    await expect(picker).toBeVisible()
    await settled(picker)
    await expectSizes(picker)
    await page.keyboard.press('Escape')
  })

  test('the StatusKey: its trigger is a small quiet control (24 high) and opens the glyph key popover', async ({ page }) => {
    await openWithItems(page)
    const trigger = page.getByRole('button', { name: 'Status key' })
    await expect(trigger).toBeVisible()
    expect((await trigger.boundingBox())!.height).toBe(24)
    await trigger.click()
    const pop = page.getByRole('dialog', { name: 'Status key' })
    await expect(pop).toBeVisible()
    await page.keyboard.press('Escape')
  })

  test('the command menu: opens with Mod+K, and navigation commands follow unified naming', async ({ page }) => {
    await open(page, REFUND)
    await pickPart(page, 'refund-request')
    await page.keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    await expect(menu).toBeVisible()
    const input = menu.getByRole('combobox')
    await input.fill('Go to')
    await expect(menu.getByRole('option', { name: /^Go to Overview/ })).toBeVisible()
    await input.fill('Clear')
    await expect(menu.getByRole('option', { name: /^Clear selection/ })).toBeVisible()
    await input.fill('Go to')
    await expect(menu.getByRole('option', { name: /^Go to Overview/ })).toBeVisible()
    await page.keyboard.press('Escape')

    // On the Overview page, Go to Map is offered instead
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await page.keyboard.press('ControlOrMeta+k')
    await expect(menu).toBeVisible()
    await input.fill('Go to')
    await expect(menu.getByRole('option', { name: /^Go to Map/ })).toBeVisible()
    await page.keyboard.press('Escape')
  })

  test('the lesson dialog: the Close button follows control sizes and drafting-table buttons are allowed exceptions', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /^How the Claude Code harness works$/ }).click()
    await expect(page.locator('[data-detail]')).toBeAttached()
    const overview = page.getByTestId('overview')
    if (await overview.isVisible()) await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
    await pickPart(page, 'permission-check')
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await sidebar.getByRole('region', { name: 'Lesson' }).getByRole('button').click()
    const dialog = page.getByRole('dialog', { name: 'Approval gate' })
    await expect(dialog).toBeVisible()
    await expectSizes(dialog)
    const approveBtn = dialog.getByRole('button', { name: /Approve/i })
    await expect(approveBtn).toBeVisible()
    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toBeHidden()
  })
})

test.describe('with reduced motion', () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

  test('a press does not scale, and still changes the fill', async ({ page }) => {
    await openEmptyFolder(page)
    for (const name of ['Copy prompt', 'How to make a board']) {
      const { rest, held } = await press(page, page.getByRole('main').getByRole('button', { name }))
      expect(held.transform, `${name} scaled`).toBe('none')
      expect(held.background).not.toBe(rest.background)
    }
  })

  test('the walkthrough bar is at rest at once, and Done still closes it', async ({ page }) => {
    await open(page, REFUND)
    const bar = await startWalkthrough(page)
    await expect(bar).toHaveCSS('opacity', '1')
    for (let i = 0; i < 8 && (await bar.getByRole('button', { name: 'Next', exact: true }).count()); i++)
      await bar.getByRole('button', { name: 'Next', exact: true }).click()
    await bar.getByRole('button', { name: 'Done' }).click()
    await expect(bar).toBeHidden()
  })
})

test.describe('with a coarse pointer', () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true })

  test('the start screen: every hit area is at least 44 px', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Open a project folder to see its anatomy.' })).toBeVisible()
    await expectHitAreas(page)
  })

  test('a folder with no board: the large buttons are as tall as a hit area', async ({ page }) => {
    await openEmptyFolder(page)
    await expectHitAreas(page)
    expect((await page.getByRole('main').getByRole('button', { name: 'How to make a board' }).boundingBox())!.height).toBe(44)
  })

  test('the map: every hit area is at least 44 px', async ({ page }) => {
    await open(page, REFUND)
    await expectHitAreas(page)
  })

  test('a playing walkthrough: every hit area is at least 44 px', async ({ page }) => {
    await open(page, REFUND)
    await startWalkthrough(page)
    await expectHitAreas(page)
  })

  test('the Send popover and the Open menu: every hit area is at least 44 px', async ({ page }) => {
    await openWithItems(page)
    await sendButton(page).click()
    await expect(popover(page)).toBeVisible()
    await settled(popover(page))
    await expectHitAreas(page, popover(page))
    await page.keyboard.press('Escape')
    await page.getByRole('banner').locator('[data-board-menu]').click()
    await expect(page.getByRole('dialog', { name: 'Open' })).toBeVisible()
    await settled(page.getByRole('dialog', { name: 'Open' }))
    await expectHitAreas(page, page.getByRole('dialog', { name: 'Open' }))
  })

  test('the note field switch: each segment answers a press in a 44 px area', async ({ page }) => {
    await open(page, REFUND)
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
    await page.keyboard.press('c')
    const group = page.getByRole('radiogroup', { name: 'Kind' })
    await expect(group).toBeVisible()
    for (const name of ['Note', 'Question']) {
      const hit = await group.getByRole('radio', { name }).evaluate((el) => {
        const box = el.getBoundingClientRect()
        const after = getComputedStyle(el, '::after')
        const grown = (side: 'height' | 'width') => {
          const value = parseFloat(after[side])
          return Number.isFinite(value) ? value : 0
        }
        return { height: Math.max(box.height, grown('height')), width: Math.max(box.width, grown('width')) }
      })
      expect(hit.height, `${name} hit height`).toBeGreaterThanOrEqual(44)
      expect(hit.width, `${name} hit width`).toBeGreaterThanOrEqual(44)
    }
  })
})
