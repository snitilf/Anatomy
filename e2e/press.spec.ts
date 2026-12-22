/// <reference lib="dom" />
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { open, openKept, pickConnection, pickPart, play, raw, showReview, showSidebar, toFar, viewArrived } from './helpers.ts'
import { openStates } from './states.ts'

/*
 * Everything that can be pressed answers the press. The page is walked through its states, everything a pointer can press is
 * collected from the page itself, one of each kind, and each is held with the real mouse: what shows must change from what
 * the pointer alone shows, it must let go when the pointer slides off, and nothing wide, and no card, may shrink.
 * The start page is not walked here: its press answers are a task of their own.
 */

test.use({ viewport: { width: 1440, height: 900 } })

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

/** A thing wider than this does not scale: it would move too far. */
const WIDE = 160

interface Found {
  kind: string
  /** Where the mouse goes down: a point that reaches this thing and nothing pressable inside it. */
  x: number
  y: number
  /** Where the pointer slides to: off the thing, and on nothing pressable. */
  offX: number
  offY: number
  keepsStill: boolean
}

/** Marks the next kind that has not been held yet with `data-press`, and says where to press it. */
function next(page: Page, scope: string, done: string[]) {
  return page.evaluate(
    ([scope, done, wide]) => {
      const PRESSED =
        'button, a[href], summary, [role="button"], [role="tab"], [role="radio"], [role="option"], [role="menuitem"], [role="switch"], [cmdk-item],' +
        ' .react-flow__node-card [class*="_card_"], [data-group-name], .react-flow__edge, [class*="_pill_"], .react-flow__resize-control'
      const HANDS = /^(pointer|grab|col-resize|nwse-resize|zoom-in)$/
      document.querySelectorAll('[data-press]').forEach((el) => el.removeAttribute('data-press'))
      const root = document.querySelector(scope)
      if (!root) return null
      const hand = (el: Element) => HANDS.test(getComputedStyle(el).cursor)
      const all = [root, ...root.querySelectorAll('*')].filter((el) => el.matches(PRESSED) || (hand(el) && !(el.parentElement && hand(el.parentElement))))
      /** The innermost thing of the list that holds an element. */
      const owner = (el: Element | null) => {
        for (let at = el; at; at = at.parentElement) if (all.includes(at)) return at
        return null
      }
      const free = (x: number, y: number) => {
        const under = document.elementFromPoint(x, y)
        return !!under && !owner(under) && !under.closest(PRESSED)
      }
      for (const el of all) {
        if (el.matches(':disabled, [aria-disabled="true"], input, textarea, select, [contenteditable="true"]')) continue
        // A map node and the map itself are frames: what they hold is what is pressed.
        if (el.matches('.react-flow__node, .react-flow__pane, .react-flow__renderer')) continue
        const role = el.getAttribute('role') ?? el.tagName.toLowerCase()
        const chosen = ['aria-selected', 'aria-checked', 'aria-pressed', 'aria-current', 'data-selected']
          .filter((name) => !['false', null].includes(el.getAttribute(name)))
          .join(' ')
        const kind = `${role} .${[...el.classList].sort().join('.')} ${chosen}`.trim()
        if (done.includes(kind)) continue
        const box = el.getBoundingClientRect()
        if (box.width < 4 && box.height < 4) continue
        if (getComputedStyle(el).visibility !== 'visible') continue
        const points: [number, number][] = []
        if (el instanceof SVGGElement || el instanceof SVGPathElement) {
          // A line is where its stroke is, not the middle of its box. Its ends come first: the label that the pointer brings
          // out stands at the middle, and would take the press.
          for (const path of el instanceof SVGPathElement ? [el] : el.querySelectorAll('path')) {
            const at = path.getScreenCTM()
            const length = path.getTotalLength()
            if (at)
              for (const share of [0.15, 0.85, 0.3, 0.7, 0.5]) {
                const p = path.getPointAtLength(length * share).matrixTransform(at)
                points.push([p.x, p.y])
              }
          }
        }
        for (const dy of [0.5, 0.2, 0.8]) for (const dx of [0.5, 0.1, 0.9, 0.3, 0.7]) points.push([box.x + box.width * dx, box.y + box.height * dy])
        const point = points.find(([x, y]) => {
          const under = document.elementFromPoint(x, y)
          return !!under && owner(under) === el
        })
        if (!point) continue
        const [x, y] = point
        const away: [number, number][] = [
          [x, box.bottom + 6],
          [x, box.y - 6],
          [box.right + 6, y],
          [box.x - 6, y],
          [x, box.bottom + 40],
          [x, box.y - 40],
          [box.right + 40, y],
          [box.x - 40, y],
          [innerWidth / 2, 2],
        ]
        const off = away.find(([ax, ay]) => ax > 0 && ay > 0 && ax < innerWidth && ay < innerHeight && free(ax, ay)) ?? [2, innerHeight - 2]
        el.setAttribute('data-press', '')
        const card = el.matches('.react-flow__node-card *')
        return { kind, x, y, offX: off[0], offY: off[1], keepsStill: box.width > (wide as number) || card }
      }
      return null
    },
    [scope, done, WIDE] as const,
  )
}

/** What shows of the marked thing: its paint and its size, with what it holds and what it draws before and after itself. */
function look(page: Page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-press]')
    if (!el) return ''
    const PAINT = [
      'background-color',
      'background-image',
      'border-top-color',
      'color',
      'box-shadow',
      'opacity',
      'scale',
      'transform',
      'stroke',
      'stroke-width',
      'fill',
      'outline-color',
      'text-decoration-color',
    ]
    // A line of the far view is drawn beside the path that takes the pointer, and the name that is the target of a row
    // draws its hover and press on the row.
    const root = el instanceof SVGElement && el.parentElement ? el.parentElement : (el.closest('[class*="_row_"]') ?? el)
    return [root, ...root.querySelectorAll('*')]
      .flatMap((part) => ['', '::before', '::after'].map((pseudo) => PAINT.map((name) => getComputedStyle(part, pseudo).getPropertyValue(name)).join(';')))
      .join('|')
  })
}

/** Nothing on the marked thing is still easing. */
const rested = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.querySelector('[data-press]')
        const root = el instanceof SVGElement && el.parentElement ? el.parentElement : el
        return root?.getAnimations({ subtree: true }).filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity).length ?? 0
      }),
    )
    .toBe(0)

const becomes = async (test: () => Promise<boolean>) => {
  try {
    await expect.poll(test, { timeout: 1000 }).toBe(true)
    return true
  } catch {
    return false
  }
}

/** Holds one of each kind inside `scope` and lists what does not answer as it should. */
async function holdEach(page: Page, scope = 'body') {
  const done: string[] = []
  const wrong: string[] = []
  for (;;) {
    const found: Found | null = await next(page, scope, done)
    if (!found) break
    done.push(found.kind)
    const held = page.locator('[data-press]')
    const open = () => held.evaluateAll(([el]) => `${el?.getAttribute('aria-expanded')} ${el?.hasAttribute('data-popup-open')}`)
    const scale = () => held.evaluateAll(([el]) => (el ? getComputedStyle(el).scale.replace('none', '1') : '1'))
    await page.mouse.move(found.offX, found.offY)
    await rested(page)
    const rest = await look(page)
    await page.mouse.move(found.x, found.y)
    await rested(page)
    const hover = await look(page)
    // Not always none: the map library sizes its own resize handles with `scale`.
    const size = await scale()
    const before = await open()
    await page.mouse.down()
    if (!(await becomes(async () => (await look(page)) !== hover))) wrong.push(`${found.kind}: nothing shows while it is held`)
    else {
      await rested(page)
      const pressed = await look(page)
      if (found.keepsStill && (await scale()) !== size) wrong.push(`${found.kind}: it is wide or a card, and it scales`)
      // A menu opens as the pointer goes down, and its button keeps the fill of an open one: then only the size is given back.
      const opened = (await open()) !== before
      await page.mouse.move(found.offX, found.offY)
      const letsGo = async () => {
        if (opened) return (await scale()) === '1'
        // What is dragged goes with the pointer, and stays held.
        // A press that steps the ink back to what it is at rest looks the same once it has let go.
        const now = await look(page)
        return now !== pressed || now === rest || (await held.evaluateAll(([el]) => !!el?.matches('[data-press]:hover')))
      }
      if (!(await becomes(letsGo))) wrong.push(`${found.kind}: it stays pressed when the pointer slides off`)
    }
    await page.mouse.move(found.offX, found.offY)
    await page.mouse.up()
    if ((await open()).startsWith('true') && !before.startsWith('true')) await page.keyboard.press('Escape')
  }
  expect(done.length, 'something to press').toBeGreaterThan(0)
  expect(wrong).toEqual([])
}

test('the map with the sidebar', async ({ page }) => {
  await openStates(page)
  await showSidebar(page)
  await holdEach(page)
})

test('a part selected', async ({ page }) => {
  await openStates(page)
  await pickPart(page, 'link-store')
  await holdEach(page)
})

test('a connection selected', async ({ page }) => {
  await openStates(page)
  await pickConnection(page, 'submit long URL')
  await viewArrived(page)
  await holdEach(page)
})

test('the far view', async ({ page }) => {
  await open(page, 'e2e/fixtures/sixty-parts.board.json')
  expect(await toFar(page)).toBe(true)
  await holdEach(page, '[data-detail]')
})

test('a walkthrough playing', async ({ page }) => {
  await open(page, SHORTENER)
  await play(page, raw(SHORTENER).scenarios[0]!.title)
  await holdEach(page)
})

test('Review with a note in every state, and the way back of a toast', async ({ page }) => {
  await openStates(page)
  await showReview(page)
  await holdEach(page, 'aside[data-testid="inspector"]')
  // Review holds what needs a decision, so the note to delete is the one whose part was removed.
  await page.getByTestId('inspector').getByText('Note whose part was removed').hover()
  await page.getByTestId('inspector').getByRole('button', { name: 'Delete' }).first().click()
  await expect(page.locator('[data-sonner-toast] [data-button]')).toBeVisible()
  // The toast is still on its way in, and a press would miss it.
  await page.waitForFunction(() => document.querySelector('[data-sonner-toast]')!.getAnimations().length === 0)
  await holdEach(page, '[data-sonner-toaster]')
})

for (const view of ['goal', 'on this board', 'walkthroughs', 'open items', 'references']) {
  test(`the Overview, ${view}`, async ({ page }) => {
    await openStates(page)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    const overview = page.getByTestId('overview')
    await overview
      .getByRole('button', { name: new RegExp(`^${view}`, 'i') })
      .first()
      .click()
    await holdEach(page, '[data-testid="overview"]')
  })
}

for (const [name, trigger] of [
  ['the menu of the board', /^url shortener/i],
  ['Settings', /^Settings/],
  ['Send to agent', /^Send to agent/],
] as const) {
  test(`the popover of ${name}`, async ({ page }) => {
    await openStates(page)
    await page.getByRole('banner').getByRole('button', { name: trigger }).click()
    const popup = '[role="menu"], [role="dialog"]'
    await expect(page.locator(popup).first()).toBeVisible()
    await holdEach(page, popup)
  })
}

test('the sidebar of the Overview, with the status key', async ({ page }) => {
  // The popover of the key holds signs and words only, so what is pressed is its button and what stands around it.
  await openStates(page)
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await showSidebar(page)
  await expect(page.getByTestId('inspector').getByRole('button', { name: 'Status key' })).toBeVisible()
  await holdEach(page, 'aside[data-testid="inspector"]')
})

test('the command menu', async ({ page }) => {
  await openStates(page)
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByRole('dialog', { name: 'Command menu' })).toBeVisible()
  await holdEach(page, '[role="dialog"]')
})

test('the dialogs', async ({ page }) => {
  await openKept(page, await readFile(SHORTENER, 'utf8'))
  const dialog = page.locator('dialog[open]')
  for (const name of [/keyboard shortcuts/i, /how to/i]) {
    await page
      .getByRole('banner')
      .getByRole('button', { name: /^Settings/ })
      .click()
    await page.getByRole('menuitem', { name }).click()
    await expect(dialog).toBeVisible()
    await holdEach(page, 'dialog[open]')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
  await page.locator('[data-board-menu]').click()
  await page.getByRole('button', { name: /^Delete / }).click()
  await expect(dialog).toBeVisible()
  await holdEach(page, 'dialog[open]')
})

test('the composer', async ({ page }) => {
  await openStates(page)
  await pickPart(page, 'link-store')
  const panel = page.getByTestId('inspector')
  await panel.getByRole('textbox').last().fill('A note')
  await holdEach(page, 'aside[data-testid="inspector"] form')
})
