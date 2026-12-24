/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { open, showReview } from './helpers.ts'
import { bareSpot, middle, onLine } from './interaction.ts'
import { expect, test } from './test.ts'

// The rule of the focus ring: it shows only after the user moved the focus with Tab, or with an arrow key, Home or End that
// moves it. A press of the pointer takes it away, and no other key brings it up or takes it away.

const BOARD = 'src/examples/anatomy.board.json'
/** A color nothing else has, so a ring is told from the blue of the user's own work. */
const RING = 'rgb(1, 2, 3)'

/** Every element that draws a ring now, the browser's own included, and the "Skip to map" button where it can be seen. */
const rings = (page: Page) =>
  page.evaluate((ring) => {
    document.documentElement.style.setProperty('--focus', ring)
    const found: string[] = []
    for (const el of document.querySelectorAll('body *')) {
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      for (const pseudo of [null, '::before', '::after']) {
        const s = getComputedStyle(el, pseudo)
        if (pseudo && (s.content === 'none' || s.content === 'normal')) continue
        const drawn = (width: string) => Number.parseFloat(width) > 0
        const outlined = s.outlineStyle !== 'none' && drawn(s.outlineWidth) && (s.outlineStyle === 'auto' || s.outlineColor === ring)
        const bordered = ['Top', 'Right', 'Bottom', 'Left'].some(
          (side) => drawn(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) && s.getPropertyValue(`border-${side.toLowerCase()}-color`) === ring,
        )
        const painted = s.boxShadow.includes(ring) || s.backgroundColor === ring || (el instanceof SVGGeometryElement && s.stroke === ring)
        if (outlined || bordered || painted) found.push(`${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}${pseudo ?? ''}`)
      }
    }
    const skip = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Skip to map')
    if (skip && skip.getBoundingClientRect().bottom > 0) found.push('Skip to map')
    return found
  }, RING)

/** Frames enough for a focus that a surface moves a moment after it shows. */
const settled = (page: Page) => page.evaluate(() => new Promise<void>((done) => setTimeout(() => requestAnimationFrame(() => done()), 120)))

const mod = 'ControlOrMeta'
/** Every shortcut of the app once. An arrow is here only where it moves no focus. */
const SHORTCUTS = [
  `${mod}+k`,
  '/',
  '?',
  `${mod}+/`,
  `${mod}+s`,
  `${mod}+Enter`,
  `${mod}+z`,
  `${mod}+Shift+z`,
  'g o',
  '1',
  'g m',
  'j',
  'k',
  'c',
  'm',
  'Backspace',
  ']',
  'Shift+Digit1',
  'Shift+Digit2',
  'Shift+Digit0',
  '+',
  '-',
  'v',
  'h',
  'p',
  'o',
  'Alt+ArrowRight',
  'Enter',
  'Space',
  'Shift',
  'Control',
  'Alt',
]

const banner = (page: Page) => page.getByRole('banner')
const card = (page: Page) => page.locator('.react-flow__node-card').first()

async function pickCard(page: Page) {
  await card(page).click()
  await expect(card(page)).toHaveClass(/selected/)
}

/** `onlyKeys`: the surface has no control that Tab would ring. `line`: Tab goes to a line, which shows its ring by lighting. */
const SURFACES: readonly { name: string; open: (page: Page) => Promise<unknown>; onlyKeys?: true; line?: true }[] = [
  {
    name: 'map',
    open: async (page) => {
      const at = await bareSpot(page)
      await page.mouse.click(at.x, at.y)
    },
  },
  { name: 'part', open: pickCard },
  {
    name: 'line',
    line: true,
    open: async (page) => {
      const at = await onLine(page)
      await page.mouse.click(at.x, at.y)
    },
  },
  {
    name: 'group',
    open: async (page) => {
      const at = await middle(page.locator('[data-group-name]').first())
      await page.mouse.click(at.x, at.y)
    },
  },
  {
    name: 'drawing',
    open: async (page) => {
      await page.keyboard.press('o')
      const at = await bareSpot(page)
      await page.mouse.move(at.x, at.y)
      await page.mouse.down()
      await page.mouse.move(at.x + 70, at.y + 50, { steps: 4 })
      await page.mouse.up()
      await expect(page.locator('[data-mark]')).toHaveCount(1)
      await page.keyboard.press('v')
      await page.mouse.click(at.x, at.y + 25)
    },
  },
  {
    name: 'panel',
    open: async (page) => {
      const toggle = banner(page).getByRole('button', { name: /^(Show|Hide) sidebar$/ })
      await toggle.click()
      await toggle.click()
    },
  },
  {
    name: 'Review',
    open: async (page) => {
      // Review is there once something waits in it, such as words that were typed and left.
      await pickCard(page)
      await page.keyboard.press('c')
      await page.keyboard.type('Why?')
      await page.keyboard.press('Escape')
      await showReview(page)
    },
  },
  {
    name: 'Send',
    open: (page) =>
      banner(page)
        .getByRole('button', { name: /^Send to agent/ })
        .click(),
  },
  { name: 'title menu', open: (page) => banner(page).locator('[aria-haspopup]').first().click() },
  { name: 'Help menu', open: (page) => banner(page).getByRole('button', { name: 'Help', exact: true }).click() },
  {
    name: 'shortcut sheet',
    open: async (page) => {
      await banner(page).getByRole('button', { name: 'Help', exact: true }).click()
      await page.getByRole('menuitem', { name: /Keyboard shortcuts/ }).click()
    },
  },
  // The search field is the one control of the command menu, and a field where the words are typed shows no ring.
  {
    name: 'command menu',
    open: (page) =>
      banner(page)
        .getByRole('button', { name: /^Search/ })
        .click(),
    onlyKeys: true,
  },
  { name: 'Overview', open: (page) => banner(page).getByRole('button', { name: 'Overview', exact: true }).click() },
  {
    name: 'walkthrough',
    open: async (page) => {
      await page
        .getByRole('complementary', { name: 'Sidebar' })
        .getByRole('button', { name: /^Start/ })
        .first()
        .click()
      await expect(page.getByRole('region', { name: /^Walkthrough:/ })).toBeVisible()
    },
  },
  {
    name: 'home page',
    open: async (page) => {
      await banner(page).locator('[aria-haspopup]').first().click()
      await page.getByRole('button', { name: 'Start screen' }).click()
      await expect(page.locator('main[data-empty]')).toBeVisible()
    },
  },
]

for (const surface of SURFACES) {
  test(`${surface.name}: a click, Escape and every shortcut draw no ring`, async ({ page }) => {
    await open(page, BOARD)
    await surface.open(page)
    await settled(page)
    // Away from every control, so no tooltip or hover is part of what is read.
    await page.mouse.move(1, 450)
    expect(await rings(page), 'after the click').toEqual([])
    for (const key of ['Escape', ...SHORTCUTS.flatMap((k) => [k, 'Escape']), 'Escape']) {
      for (const one of key.split(' ')) await page.keyboard.press(one)
      await settled(page)
      expect(await rings(page), `after ${key}`).toEqual([])
    }
  })

  if (!surface.onlyKeys)
    test(`${surface.name}: Tab draws a ring`, async ({ page }) => {
      await open(page, BOARD)
      await surface.open(page)
      await settled(page)
      await page.keyboard.press('Tab')
      await settled(page)
      if (surface.line) await expect(page.locator('.react-flow__edge:focus path.react-flow__edge-path')).toHaveCSS('stroke-width', '2px')
      else expect(await rings(page)).not.toEqual([])
    })
}

test('a key that does not move the focus keeps the ring of someone on Tab, and a press takes it away', async ({ page }) => {
  await open(page, BOARD)
  const help = banner(page).getByRole('button', { name: 'Help', exact: true })
  await banner(page)
    .getByRole('button', { name: /^(Show|Hide) sidebar$/ })
    .focus()
  await page.keyboard.press('Tab')
  await expect(help).toBeFocused()
  await page.keyboard.press('Shift')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(help).toBeFocused()
  await settled(page)
  expect(await rings(page), 'back on Help').not.toEqual([])

  await page.mouse.click(400, 24)
  await help.focus()
  await page.keyboard.press('Shift')
  await settled(page)
  expect(await rings(page), 'after a press').toEqual([])
})
