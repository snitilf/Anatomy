import type { Locator } from '@playwright/test'
import { expect, test } from './test.ts'
import { notesButton, open, pickConnection, pickPart, viewport } from './helpers.ts'

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SIXTEEN = 'e2e/fixtures/sixteen-parts.board.json'

test('the command menu opens on the first Cmd+K after a fresh load, with the field focused', async ({ page }) => {
  await open(page, REFUND)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  const field = menu.getByRole('combobox')
  await expect(field).toBeFocused()
  await page.keyboard.type('map')
  await expect(menu.getByRole('option', { name: /^Go to Map/ })).toBeVisible()
})

test('? opens the shortcut sheet to read, and Esc closes it and gives focus back', async ({ page }) => {
  await open(page, REFUND)
  const card = page.locator('.react-flow__node-card').first()
  await card.focus()
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet).toBeVisible()
  // The list has the focus, so the arrow keys scroll it, and nothing is drawn as focused.
  const list = sheet.getByRole('region', { name: 'Shortcuts' })
  await expect(list).toBeFocused()
  expect(await list.evaluate((el) => getComputedStyle(el).boxShadow)).toBe('none')
  await page.keyboard.press('PageDown')
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
  await page.keyboard.press('/')
  const field = sheet.getByRole('searchbox', { name: 'Find a shortcut' })
  await expect(field).toBeFocused()
  await expect(field).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await expect(card).toBeFocused()
})

test('the Help menu and Cmd+/ open the shortcut sheet, and the search narrows it', async ({ page }) => {
  await open(page, REFUND)
  const button = page.getByRole('banner').getByRole('button', { name: 'Help' })
  await button.click()
  await page.getByRole('menuitem', { name: /^Keyboard shortcuts/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet).toBeVisible()
  await page.keyboard.type('zoom')
  await expect(sheet.getByText('Zoom in')).toBeVisible()
  await expect(sheet.getByText('Undo')).toHaveCount(0)
  await page.keyboard.type('zzz')
  await expect(sheet.getByText('No match.')).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()
  await expect(sheet).toBeHidden()
  await expect(button).toBeFocused()
  await page.keyboard.press('ControlOrMeta+/')
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Close' }).click()
  // The guide gives the focus back in the same way.
  await button.click()
  await page.getByRole('menuitem', { name: 'How to make a board' }).click()
  const guide = page.getByRole('dialog', { name: 'How to make a board' })
  await expect(guide).toBeVisible()
  await guide.getByRole('button', { name: 'Close' }).click()
  await expect(guide).toBeHidden()
  await expect(button).toBeFocused()
})

test('Cmd+/ opens the shortcut sheet again right after Close, without waiting for it to hide', async ({ page }) => {
  await open(page, REFUND)
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await page.keyboard.press('ControlOrMeta+/')
  await expect(sheet).toBeVisible()
  for (let round = 0; round < 8; round++) {
    await sheet.getByRole('button', { name: 'Close' }).click()
    await page.keyboard.press('ControlOrMeta+/')
    await expect(sheet, `round ${round}`).toBeVisible()
  }
})

test('the shortcut sheet fits a 1024 by 768 window and scrolls to its last section without a sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await open(page, REFUND)
  await page.keyboard.press('?')
  const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(sheet).toBeVisible()
  const box = (await sheet.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(1024)
  expect(box.y + box.height).toBeLessThanOrEqual(768)
  const scroll = sheet.locator('[class*="scroll"]')
  expect(await scroll.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await sheet.getByRole('heading', { name: 'Mouse and trackpad' }).scrollIntoViewIfNeeded()
  await expect(sheet.getByText('Click it')).toBeInViewport()
})

for (const size of [
  { width: 1440, height: 900 },
  { width: 720, height: 450 },
]) {
  test(`under the last row of the shortcut sheet there is as much room as at its sides, at ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, REFUND)
    await page.keyboard.press('?')
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(sheet).toBeVisible()
    const list = sheet.getByRole('region', { name: 'Shortcuts' })
    const room = () =>
      list.evaluate((el) => {
        el.scrollTop = el.scrollHeight
        const rows = [...el.querySelectorAll('li')].map((row) => row.getBoundingClientRect())
        const last = Math.max(...rows.map((r) => r.bottom))
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return {
          // What the last row leaves before the padding, and the padding itself beside the padding of a side.
          spare: Math.round(el.firstElementChild!.getBoundingClientRect().bottom - last),
          under: Number.parseFloat(style.paddingBottom),
          side: Math.round(Math.min(...rows.map((r) => r.left)) - box.left),
          // Where the list scrolls, its end is that padding under the last row.
          end: el.scrollHeight > el.clientHeight ? Math.round(box.bottom - last) : undefined,
        }
      })
    // The whole list, and searches that leave only sections of keys, only the mouse, or both.
    for (const query of ['', 'o', 'e', 'zoom', 'drag', 'walk']) {
      await sheet.getByRole('searchbox', { name: 'Find a shortcut' }).fill(query)
      const { spare, under, side, end } = await room()
      expect(spare, `"${query}"`).toBe(0)
      expect(under, `"${query}"`).toBe(side)
      if (end !== undefined) expect(end, `"${query}"`).toBe(side)
    }
  })
}

for (const folder of [false, true]) {
  test(`the prompt of How to make a board ${folder ? 'with a folder' : 'with no folder'} is never smaller than its text or larger than the dialog shows`, async ({
    page,
  }) => {
    if (folder)
      await page.addInitScript(() => {
        if (localStorage.getItem('anatomy:test-folder') === null)
          localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: 'project', files: {}, remembered: false }))
      })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Help' }).click()
    await page.getByRole('menuitem', { name: 'How to make a board' }).click()
    const dialog = page.getByRole('dialog', { name: 'How to make a board' })
    const field = dialog.getByRole('textbox', { name: 'Prompt for your agent' })
    await expect(field).toBeVisible()
    const look = () =>
      field.evaluate((el) => ({
        // How much of the text is out of sight inside the field.
        cut: el.scrollHeight - el.clientHeight,
        height: el.getBoundingClientRect().height,
        shows: el.closest('dialog')!.clientHeight,
      }))
    /** Drags the grip in the corner of the field up or down. */
    const drag = async (by: number) => {
      await field.evaluate((el) => el.scrollIntoView({ block: 'end' }))
      const box = (await field.boundingBox())!
      const grip = { x: box.x + box.width - 4, y: box.y + box.height - 4 }
      await page.mouse.move(grip.x, grip.y)
      await page.mouse.down()
      await page.mouse.move(grip.x, grip.y + by, { steps: 5 })
      await page.mouse.up()
    }
    // The last two are what 200% zoom leaves of a window of 1440 by 900 and of 1280 by 720.
    for (const size of [
      { width: 1440, height: 900 },
      { width: 1211, height: 800 },
      { width: 720, height: 450 },
      { width: 640, height: 360 },
    ]) {
      await page.setViewportSize(size)
      const where = `at ${size.width} by ${size.height}`
      for (const by of [0, -800, 900, -800]) {
        if (by) await drag(by)
        const now = await look()
        expect(now.height, `${where} after ${by}`).toBeLessThanOrEqual(now.shows)
        // All the text shows, or else the field is as tall as the dialog can show and scrolls what is left.
        if (now.cut > 0) expect(now.height, `${where} after ${by}`).toBeGreaterThanOrEqual(now.shows - 48)
      }
    }
    // A drag makes the field taller where there is room.
    await page.setViewportSize({ width: 1440, height: 900 })
    const before = (await look()).height
    await drag(60)
    expect((await look()).height).toBeGreaterThan(before)
  })
}

test('] hides the sidebar, the map takes the room and keeps its middle, and ] brings it back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, SIXTEEN)
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
  // Stay above the fit-based minimum at either map width.
  await page.getByRole('button', { name: 'Zoom in' }).click({ clickCount: 3, delay: 300 })
  // A view that reads the same twice in a row has finished gliding.
  let viewBefore = ''
  await expect
    .poll(
      async () => {
        const now = await viewport(page)
        const same = now === viewBefore
        viewBefore = now
        return same
      },
      { intervals: [100] },
    )
    .toBe(true)
  const before = (await page.locator('.react-flow').boundingBox())!
  await page.locator('.react-flow__pane').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press(']')
  await expect(sidebar).toBeHidden()
  await expect.poll(async () => (await page.locator('.react-flow').boundingBox())!.width).toBeGreaterThan(before.width + 300)
  const parseView = (value: string) => {
    const match = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(value)!
    return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) }
  }
  const initial = parseView(viewBefore)
  const checkView = async () => {
    const box = (await page.locator('.react-flow').boundingBox())!
    const view = parseView(await viewport(page))
    expect(view.zoom).toBeCloseTo(initial.zoom, 3)
    expect((box.width / 2 - view.x) / view.zoom).toBeCloseTo((before.width / 2 - initial.x) / initial.zoom, 0)
    expect((box.height / 2 - view.y) / view.zoom).toBeCloseTo((before.height / 2 - initial.y) / initial.zoom, 0)
  }
  await expect
    .poll(async () => {
      try {
        await checkView()
        return true
      } catch {
        return false
      }
    })
    .toBe(true)
  await page.keyboard.press(']')
  await expect(sidebar).toBeVisible()
  await expect
    .poll(async () => {
      try {
        await checkView()
        return true
      } catch {
        return false
      }
    })
    .toBe(true)
})

test('widening the map clamps zoom to its new fit minimum', async ({ page }) => {
  // The refund board is wider than the map beside the sidebar, so its fit is set by width and rises when the sidebar hides.
  await page.setViewportSize({ width: 1280, height: 960 })
  await open(page, REFUND)
  const zoom = async () => Number(/scale\(([\d.]+)\)/.exec(await viewport(page))?.[1])
  // A zoom that reads the same twice in a row has finished gliding.
  const settled = async () => {
    let last = Number.NaN
    let value = Number.NaN
    await expect
      .poll(
        async () => {
          value = await zoom()
          const same = value === last
          last = value
          return same
        },
        { intervals: [100] },
      )
      .toBe(true)
    return value
  }
  // Fit with the sidebar open.
  await page.keyboard.press('Shift+Digit1')
  const previous = await settled()
  const before = (await page.locator('.react-flow').boundingBox())!
  await page.keyboard.press(']')
  await expect(page.getByRole('complementary', { name: 'Sidebar' })).toBeHidden()
  await expect.poll(async () => (await page.locator('.react-flow').boundingBox())!.width).toBeGreaterThan(before.width + 300)
  const afterResize = await settled()
  // Fit measures the minimum for the wider map on its own.
  await page.keyboard.press('Shift+Digit1')
  const fit = await settled()
  expect(fit).toBeGreaterThan(previous + 0.01)
  expect(afterResize).toBeCloseTo(fit, 3)
})

test('the top bar is 48px high with 32px controls and 32px icon buttons, in two zones and three right-side groups', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const bar = page.getByRole('banner')
  // The Help menu takes the place of its stand-in button once the page is idle, and a button that is being replaced has no
  // box for a moment, so a box is waited for.
  const box = async (name: string | RegExp) => {
    let found = null as Awaited<ReturnType<Locator['boundingBox']>>
    await expect.poll(async () => (found = await bar.getByRole('button', { name }).boundingBox())).not.toBeNull()
    return found!
  }
  const gap = (a: { x: number; width: number }, b: { x: number }) => Math.round(b.x - (a.x + a.width))
  // On the start screen there are no notes: Search, then Help.
  expect(gap(await box('Search'), await box('Help'))).toBe(16)

  await open(page, REFUND)
  const barBox = (await bar.boundingBox())!
  expect(barBox.height).toBe(48)
  const name = (await bar.locator('[data-board-menu]').boundingBox())!
  const places = (await bar.getByRole('navigation', { name: 'Places' }).boundingBox())!
  const search = await box('Search')
  const notes = await box(/^Notes/)
  const toggle = await box(/sidebar$/)
  const help = await box('Help')
  for (const control of [name, places, search, notes]) expect(control.height).toBe(32)
  for (const control of [toggle, help]) {
    expect(control.height).toBe(32)
    expect(control.width).toBe(32)
  }
  // Two zones: the name and the places at the left, then Search, Notes and the two icon buttons at the right.
  // Groups of controls are 16px apart, and the buttons of one cluster 4px.
  expect(gap(name, places)).toBe(12)
  expect(places.x + places.width).toBeLessThan(search.x)
  expect(gap(search, notes)).toBe(16)
  expect(gap(notes, toggle)).toBe(16)
  expect(gap(toggle, help)).toBe(4)
  // The search trigger says what it is.
  await expect(bar.getByRole('button', { name: 'Search' })).toContainText('Search')
})

test('the Map place stays where it is across selections, views and the count of the notes of one board', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const mapLeft = async () => Math.round((await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).boundingBox())!.x)

  await open(page, REFUND)
  const baseline = await mapLeft()

  // Part selected.
  await pickPart(page, 'policy-check')
  expect(await mapLeft()).toBe(baseline)

  // Connection selected.
  await pickConnection(page, 'proposes a payout')
  expect(await mapLeft()).toBe(baseline)

  // Overview view.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  expect(await mapLeft()).toBe(baseline)

  // With a count (add a note on the map).
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
  await page.keyboard.press('c')
  const composer = page.locator('[data-composer]')
  await composer.fill('A note for the count')
  await composer.press('ControlOrMeta+Enter')
  await expect(notesButton(page)).toHaveAccessibleName('Notes 1 (1 not sent)')
  expect(await mapLeft()).toBe(baseline)
})

test('Help keeps its place when a note is added, Search and Notes move left by exactly the room of the count, and nothing moves when the view changes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const bar = page.getByRole('banner')
  const xs = async () => ({
    search: Math.round((await bar.getByRole('button', { name: 'Search' }).boundingBox())!.x),
    notes: Math.round((await notesButton(page).boundingBox())!.x),
    help: Math.round((await bar.getByRole('button', { name: 'Help' }).boundingBox())!.x),
  })
  const before = await xs()

  // Add a note so the count appears.
  await page.keyboard.press('c')
  const composer = page.locator('[data-composer]')
  await composer.fill('Keep controls still')
  await composer.press('ControlOrMeta+Enter')
  await expect(notesButton(page)).toHaveAccessibleName('Notes 1 (1 not sent)')
  // Notes is only as wide as its word, so the count widens it to the left: Search moves with it, the rest stays.
  const counted = await xs()
  const room = before.notes - counted.notes
  expect(room).toBeGreaterThan(0)
  expect(room).toBeLessThanOrEqual(32)
  expect(counted).toEqual({ search: before.search - room, notes: before.notes - room, help: before.help })

  // Switch to Overview (where the sidebar toggle stays) and back to Map.
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await expect(page.getByTestId('overview')).toBeVisible()
  expect(await xs()).toEqual(counted)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
  await expect(page.getByTestId('overview')).toHaveCount(0)
  expect(await xs()).toEqual(counted)
})

test('the mark stays visible with a board open, opens the Open menu, and Home returns with focus on its first action', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const bar = page.getByRole('banner')
  const mark = bar.getByTestId('brand-mark')
  await expect(mark).toBeVisible()
  await mark.click()
  const menu = page.getByRole('dialog', { name: 'Open' })
  await expect(menu).toBeVisible()
  await menu.getByRole('button', { name: 'Home' }).click()
  // The board is kept in this browser, so its card is the first thing to do there.
  const first = page.getByRole('main').getByRole('button', { name: /^Open Refund approval/ })
  await expect(first).toBeVisible()
  await expect(first).toBeFocused()

  // Also reachable through the command menu from the keyboard.
  await open(page, REFUND)
  await page.keyboard.press('ControlOrMeta+k')
  const cmd = page.getByRole('dialog', { name: 'Command menu' })
  await cmd.getByRole('combobox').fill('Home')
  await page.keyboard.press('Enter')
  await expect(first).toBeVisible()
  await expect(first).toBeFocused()
})

test('heading hierarchy: start screen uses h1, and map uses a visually hidden h1 rather than the name in the bar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.getByRole('banner').getByRole('heading')).toHaveCount(0)
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name: 'See your project as a map.' })).toBeVisible()

  await open(page, REFUND)
  await expect(page.getByRole('navigation', { name: 'Places' }).getByRole('heading')).toHaveCount(0)
  const h1 = page.getByRole('heading', { level: 1, name: /Refund approval/ })
  await expect(h1).toHaveCount(1)
  // Visually hidden: 1x1 box.
  const box = (await h1.boundingBox())!
  expect(box.width).toBeLessThanOrEqual(1)
  expect(box.height).toBeLessThanOrEqual(1)
})

test('keyboard path on the top bar: arrows move between the places, Enter switches the view, and Escape leaves the Open menu', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const mapTab = page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' })
  const overviewTab = page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' })
  await mapTab.focus()
  await page.keyboard.press('ArrowRight')
  await expect(overviewTab).toBeFocused()
  await expect(mapTab).toHaveAttribute('aria-current', 'page')
  await page.keyboard.press('Enter')
  await expect(overviewTab).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('overview')).toBeVisible()
  // The page takes focus when it comes to the front, so the keyboard goes back to the place first.
  await overviewTab.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(mapTab).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(mapTab).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('overview')).toHaveCount(0)

  // Open menu via keyboard and close with Escape.
  const crumb = page.getByRole('banner').locator('[data-board-menu]')
  await crumb.focus()
  await page.keyboard.press('Enter')
  const menu = page.getByRole('dialog', { name: 'Open' })
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(crumb).toBeFocused()
})

test.describe('top bar with reduced motion', () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

  test('pressing Notes does not scale it and switching views settles immediately', async ({ page }) => {
    await open(page, REFUND)
    const notes = notesButton(page)
    const box = (await notes.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    const transform = await notes.evaluate((el) => getComputedStyle(el).transform)
    await page.mouse.move(box.x + box.width + 40, box.y + box.height + 40)
    await page.mouse.up()
    expect(transform).toBe('none')
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await expect(page.getByTestId('overview')).toBeVisible()
  })
})

test.describe('touch controls at the bottom of the map', () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } })

  test('every control owns its edges, so a tap near an edge reaches that control', async ({ page }) => {
    await open(page, REFUND)
    await expect(page.getByRole('note')).toBeVisible()
    const groups = [page.getByRole('toolbar', { name: 'Zoom' }), page.getByRole('toolbar', { name: 'Whiteboard tools' }), page.getByRole('note')]
    for (const group of groups) {
      const controls = group.getByRole('button')
      expect(await controls.count()).toBeGreaterThan(0)
      for (const control of await controls.all()) {
        const owned = await control.evaluate((el) => {
          const r = el.getBoundingClientRect()
          const at = (x: number, y: number) => el.contains(document.elementFromPoint(x, y))
          const cx = r.left + r.width / 2
          const cy = r.top + r.height / 2
          return [at(r.left + 1, cy), at(r.right - 1, cy), at(cx, r.top + 1), at(cx, r.bottom - 1)].every(Boolean)
        })
        expect(owned, (await control.getAttribute('aria-label')) ?? 'control').toBe(true)
      }
    }
    // The hint does not touch the tool bar.
    const hint = (await page.getByRole('note').boundingBox())!
    const dock = (await page.getByRole('toolbar', { name: 'Whiteboard tools' }).boundingBox())!
    expect(hint.y + hint.height).toBeLessThanOrEqual(dock.y)
  })

  test('a tap at the edge of the zoom percentage resets the zoom and does not zoom in', async ({ page }) => {
    await open(page, REFUND)
    const level = page.getByRole('button', { name: /^Zoom \d+%/ })
    const box = (await level.boundingBox())!
    await page.touchscreen.tap(box.x + box.width - 2, box.y + box.height / 2)
    await expect(level).toHaveAccessibleName('Zoom 100%, reset to 100%')
  })
})
