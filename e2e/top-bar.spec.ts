/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { nextFrame, open } from './helpers.ts'

/*
 * The Places bar: the board name with its menu, Map and Overview, then Search, Send to agent, the sidebar and Help.
 * It is 48px high in both views, nothing moves when the view changes, and it folds by what it measures, never by the width of the window.
 */

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 1920, height: 1080 },
  { width: 720, height: 450 },
  { width: 640, height: 480 },
] as const

const bar = (page: Page) => page.getByRole('banner')
const places = (page: Page) => page.getByRole('navigation', { name: 'Places' })
const place = (page: Page, name: 'Map' | 'Overview') => places(page).getByRole('button', { name, exact: true })

interface Box {
  name: string
  x: number
  y: number
  width: number
  height: number
}

/** Every control of the bar, by its accessible name, with where it sits. The name is the key, so a control that comes or goes is a difference. */
async function boxes(page: Page): Promise<Box[]> {
  return page.evaluate(() => {
    const header = document.querySelector('header')!
    return [...header.querySelectorAll<HTMLElement>('button, input, a')]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .map((el) => {
        const r = el.getBoundingClientRect()
        // The sidebar button says Hide or Show by where the page is, and it is the same button.
        const name = (
          el.getAttribute('aria-label') ??
          el.getAttribute('data-place') ??
          (el.hasAttribute('data-board-menu') ? 'board' : (el.textContent ?? '').trim().slice(0, 20))
        ).replace(/^(Hide|Show) sidebar$/, 'sidebar')
        return { name, x: r.x, y: r.y, width: r.width, height: r.height }
      })
  })
}

async function settleBar(page: Page) {
  // The bar measures itself in a frame after a resize or a change of its words.
  await nextFrame(page)
  await nextFrame(page)
}

async function overlaps(page: Page): Promise<string[]> {
  const all = await boxes(page)
  const found: string[] = []
  for (const [i, a] of all.entries())
    for (const b of all.slice(i + 1))
      if (a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5)
        found.push(`${a.name} and ${b.name}`)
  return found
}

async function select(page: Page) {
  await page.locator('.react-flow__node-card').first().click()
  await expect(page.getByRole('navigation', { name: 'Where you are' })).toBeVisible()
}

test('the bar lists the board name, Map and Overview, then Search, Send, the sidebar and Help, in that order', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const names = ['board', 'map', 'overview', 'Search', 'Send to agent', 'sidebar', 'Help']
  const found = await boxes(page)
  const order = names.map((n) => found.find((b) => b.name.startsWith(n) || b.name === n))
  for (const [i, box] of order.entries()) expect(box, `${names[i]} is in the bar`).toBeDefined()
  const xs = order.map((b) => b!.x)
  expect(xs).toEqual([...xs].sort((a, b) => a - b))
  await expect(page.getByRole('tablist', { name: 'View' })).toHaveCount(0)
  await expect(place(page, 'Map')).toHaveAttribute('aria-current', 'page')
  await expect(place(page, 'Overview')).not.toHaveAttribute('aria-current', /.+/)
})

for (const size of SIZES) {
  test(`at ${size.width}x${size.height} the bar is 48px high in both views and nothing in it moves when the view changes`, async ({ page }) => {
    await page.setViewportSize(size)
    await open(page, REFUND)
    await settleBar(page)
    const onMap = await boxes(page)
    expect((await bar(page).boundingBox())!.height).toBe(48)
    await place(page, 'Overview').click()
    await expect(page.getByTestId('overview')).toBeVisible()
    await settleBar(page)
    const onOverview = await boxes(page)
    expect((await bar(page).boundingBox())!.height).toBe(48)
    expect(onOverview.map((b) => b.name)).toEqual(onMap.map((b) => b.name))
    for (const [i, b] of onOverview.entries()) {
      const was = onMap[i]!
      for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(b[key] - was[key]), `${b.name} ${key}`).toBeLessThanOrEqual(0.5)
    }
    expect(await overlaps(page)).toEqual([])
  })
}

test('the bar folds in one order as the window narrows: the word Search, its shortcut, the selection, then the labels of the places, and none of it overlaps', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await open(page, REFUND)
  await select(page)
  const stages: string[] = []
  const widths = [1600, 1440, 1320, 1200, 1100, 1000, 920, 840, 780, 720, 680, 640]
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 })
    await settleBar(page)
    const state = await page.evaluate(() => {
      const header = document.querySelector('header')!
      const label = (name: string) => {
        const el = document.querySelector<HTMLElement>(`[data-place="${name}"] [data-text]`)
        return el ? el.getBoundingClientRect().width > 2 : false
      }
      return { tight: header.dataset['tight'] ?? '', over: header.scrollWidth - header.clientWidth, map: label('map'), overview: label('overview') }
    })
    stages.push(state.tight)
    expect(state.over, `${width}: the bar does not scroll sideways`).toBeLessThanOrEqual(0)
    expect(state.map, `${width}: the two places keep or lose their labels together`).toBe(state.overview)
    expect(await overlaps(page), `${width}: nothing overlaps`).toEqual([])
    for (const b of await boxes(page)) expect(b.x + b.width, `${width}: ${b.name} is in the window`).toBeLessThanOrEqual(width + 0.5)
  }
  const ranks = ['', 'word', 'keys', 'trail', 'labels']
  const seen = stages.map((s) => ranks.indexOf(s))
  expect(
    seen.every((r) => r >= 0),
    `known stages: ${stages.join(', ')}`,
  ).toBe(true)
  expect(seen).toEqual([...seen].sort((a, b) => a - b))
  expect(stages.at(-1), 'the narrowest window folds furthest').not.toBe('')
})

test('a selected part shows its group and name beside the places, and Escape clears it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await expect(page.getByRole('navigation', { name: 'Where you are' })).toHaveCount(0)
  await select(page)
  const trail = page.getByRole('navigation', { name: 'Where you are' })
  await expect(trail.getByRole('button')).toHaveCount(2)
  expect((await bar(page).boundingBox())!.height).toBe(48)
  await page.locator('.react-flow__node-card').first().focus()
  await page.keyboard.press('Escape')
  await expect(trail).toHaveCount(0)
})

test('a very long board name is cut, and every other control stays in the window', async ({ page }, testInfo) => {
  const board = JSON.parse(await readFile(REFUND, 'utf8')) as { title: string }
  board.title = 'A very long name for one board that goes on and on, much further than any bar can hold on one line, to see it cut'
  const file = testInfo.outputPath('long.board.json')
  await writeFile(file, JSON.stringify(board))
  for (const size of [SIZES[0], SIZES[3], SIZES[4]]) {
    await page.setViewportSize(size)
    await open(page, file)
    await settleBar(page)
    const name = page.locator('[data-board-menu]')
    const cut = await name
      .locator('span')
      .first()
      .evaluate((el) => el.scrollWidth > el.clientWidth)
    expect(cut, `${size.width}: the name is cut`).toBe(true)
    for (const b of await boxes(page)) expect(b.x + b.width, `${size.width}: ${b.name} is in the window`).toBeLessThanOrEqual(size.width + 0.5)
    expect(await overlaps(page)).toEqual([])
  }
})

test('the keys agree with the bar: G O and G M move the lit place, ] moves the sidebar, ? and Mod+K open their sheets, and each is in the command menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(place(page, 'Overview')).toHaveAttribute('aria-current', 'page')
  await expect(place(page, 'Map')).not.toHaveAttribute('aria-current', /.+/)
  await page.keyboard.press('g')
  await page.keyboard.press('m')
  await expect(place(page, 'Map')).toHaveAttribute('aria-current', 'page')

  const sidebar = page.getByTestId('inspector')
  await expect(sidebar).toBeVisible()
  await page.keyboard.press(']')
  await expect(bar(page).getByRole('button', { name: 'Show sidebar' })).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press(']')
  await expect(bar(page).getByRole('button', { name: 'Hide sidebar' })).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('Shift+?')
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
  await page.keyboard.press('Escape')

  await bar(page)
    .getByRole('button', { name: /^Search/ })
    .click()
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await expect(menu).toBeVisible()
  // Each action of the bar is a command, found by the words of its button.
  for (const [typed, option] of [
    ['Overview', /Go to Overview/],
    ['sidebar', /^Sidebar/],
    ['shortcuts', /Keyboard shortcuts/],
    ['Send', /Send to agent/],
  ] as const) {
    await menu.getByRole('combobox').fill(typed)
    await expect(menu.getByRole('option', { name: option }).first()).toBeVisible()
  }
})

for (const how of ['pointer', 'keyboard'] as const) {
  test(`Help pressed by ${how} before its menu script arrives opens the menu when it does, and Escape gives the focus back`, async ({ page }) => {
    // The menu has a script of its own that loads when the page is idle. Hold it back, so the press lands on the button that stands in.
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route(/\/assets\/HelpMenu-[^/]*\.js$/, async (route) => {
      await held
      await route.continue()
    })
    await page.goto('/')
    const help = bar(page).getByRole('button', { name: 'Help' })
    if (how === 'pointer') await help.click()
    else {
      await help.focus()
      await page.keyboard.press('Enter')
    }
    await expect(page.getByRole('menu')).toHaveCount(0)
    release()
    await expect(page.getByRole('menuitem', { name: /^Keyboard shortcuts/ })).toBeVisible()
    await expect(help).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(help).toBeFocused()
  })
}

test('the sidebar is closed on the Overview until it is asked for, and the Map keeps its own choice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const sidebar = page.getByTestId('inspector')
  await expect(sidebar).toBeVisible()
  await place(page, 'Overview').click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await expect(sidebar).toHaveCount(0)
  await expect(bar(page).getByRole('button', { name: 'Show sidebar' })).toHaveAttribute('aria-pressed', 'false')
  await bar(page).getByRole('button', { name: 'Show sidebar' }).click()
  await expect(sidebar).toBeVisible()
  await place(page, 'Map').click()
  await expect(sidebar).toBeVisible()
  await place(page, 'Overview').click()
  await expect(page.getByTestId('overview')).toBeVisible()
  await expect(sidebar).toHaveCount(0)
})

/** What a person sees as the ring of a focused element: a ring shadow, an outline, or a border that took the accent. */
async function ring(el: Locator) {
  return el.evaluate((node) => {
    const s = getComputedStyle(node)
    const outline = s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0
    const shadow = s.boxShadow !== 'none' && !/^rgba?\(0, 0, 0, 0\)/.test(s.boxShadow)
    return {
      outline,
      shadow,
      tag: node.tagName.toLowerCase(),
      name: node.getAttribute('aria-label') ?? node.getAttribute('name') ?? node.textContent?.slice(0, 20) ?? '',
    }
  })
}

test.describe('no dialog shows a focus ring on the field it focuses at open', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  const dialogs: { name: string; title: string; byPointer: (page: Page) => Promise<void>; byKeyboard: (page: Page) => Promise<void> }[] = [
    {
      name: 'the shortcuts',
      title: 'Keyboard shortcuts',
      byPointer: async (page) => {
        await bar(page).getByRole('button', { name: 'Help' }).click()
        await page.getByRole('menuitem', { name: /^Keyboard shortcuts/ }).click()
      },
      byKeyboard: (page) => page.keyboard.press('Shift+?'),
    },
    {
      name: 'the command menu',
      title: 'Command menu',
      byPointer: (page) =>
        bar(page)
          .getByRole('button', { name: /^Search/ })
          .click(),
      byKeyboard: (page) => page.keyboard.press('ControlOrMeta+k'),
    },
  ]

  for (const d of dialogs) {
    for (const how of ['byPointer', 'byKeyboard'] as const) {
      test(`${d.name}, opened ${how === 'byPointer' ? 'by pointer' : 'by keyboard'}`, async ({ page }) => {
        await open(page, REFUND)
        await d[how](page)
        await expect(page.getByRole('dialog', { name: d.title })).toBeVisible()
        const seen = await ring(page.locator(':focus'))
        expect(seen, `${d.name} at open: ${seen.tag} ${seen.name}`).toMatchObject({ outline: false, shadow: false })
      })
    }
  }
})

/** The baseline of the words in an element: the bottom of an empty inline box in their line. */
const baseline = (words: Locator) =>
  words.evaluate((el) => {
    const probe = document.createElement('span')
    probe.style.cssText = 'display:inline-block;width:0;height:0'
    el.prepend(probe)
    const at = probe.getBoundingClientRect().bottom
    probe.remove()
    return at
  })

test('the foot of the mark stands on the baseline of the name, and the mark is in the same place with no board', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const ink = bar(page).locator('[data-testid="brand-mark"] path')
  await expect(ink).toBeVisible()
  const home = (await ink.boundingBox())!
  await open(page, REFUND)
  const mark = (await ink.boundingBox())!
  expect(Math.abs(mark.y + mark.height - (await baseline(bar(page).locator('[data-board-menu] [data-cut]'))))).toBeLessThanOrEqual(0.5)
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(home[key] - mark[key]), key).toBeLessThanOrEqual(0.5)
})

test('a long name of a board is cut at a word in the bar, and its menu and its hint say the whole', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 })
  await open(page, 'e2e/fixtures/thirteen-parts.board.json')
  const whole = 'Support desk: from a customer message to a closed ticket'
  const name = bar(page).locator('[data-board-menu]')
  await expect(name.locator('[data-cut]')).toHaveText('Support desk: from a…')
  await expect(name).toHaveAccessibleName(whole)
  await name.hover()
  await expect(page.getByRole('tooltip')).toContainText(whole)
  await name.click()
  await expect(page.getByRole('dialog', { name: 'Open' })).toContainText(whole)
})
