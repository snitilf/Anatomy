/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test'
import { drawCircle, drawerRested, open, sendButton, settleMap, showNotes } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'

/** Everything a key or a click can change, read from the page and never from the app's own state. */
export interface Look {
  view: string
  /** What is selected on the map, such as `component web-form`. */
  selected: string
  /** The layers over the page, the topmost last. */
  layers: string
  tool: string
  drawer: string
  panel: string
  walk: string
  held: string
  focus: string
  /** Whether the element in focus can be seen, or is the map or a page region. */
  focusShown: boolean
  field: string
  camera: string
  /** Notes, drafts, marks and card places, as they are kept. */
  work: string
}

export const look = (page: Page): Promise<Look> =>
  page.evaluate(() => {
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
    const shown = (el: Element) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert]')
    }
    const nameOf = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
    const main = document.querySelector('main')
    const canvas = document.querySelector<HTMLElement>('[data-hover-scope]')
    const picked = [
      ...all('.react-flow__node-card.selected').map((el) => `component ${el.dataset.id}`),
      ...all('.react-flow__edge.selected').map((el) => `relationship ${el.dataset.id}`),
      ...[...document.querySelectorAll('[data-mark][aria-pressed="true"], [data-mark][data-selected]')].map(() => 'mark'),
      ...all('[data-unit][data-on]').map((el) => `bundle ${el.dataset.unit}`),
    ]
    const layers = [
      ...all('[data-sonner-toast]:not([data-removed="true"])').map(() => 'toast'),
      ...all('dialog[open], [role="dialog"], [role="menu"]')
        .filter(shown)
        .map((el) => `${el.getAttribute('role') ?? 'dialog'} ${nameOf(el).slice(0, 18)}`),
      ...all('[role="tooltip"]')
        .filter(shown)
        .map((el) => `tooltip ${nameOf(el).slice(0, 18)}`),
    ]
    const aside = document.querySelector<HTMLElement>('aside[data-testid="inspector"]')
    const open = !!aside && !aside.inert
    const active = document.activeElement
    const field = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement ? active : null
    const focusOf = (el: Element | null) =>
      !el || el === document.body
        ? 'nothing'
        : el.hasAttribute('data-map-focus')
          ? 'the map'
          : el.matches('aside h2')
            ? 'the panel heading'
            : el.matches('.react-flow__node, .react-flow__edge')
              ? `on map ${el.getAttribute('data-id')}`
              : `${el.getAttribute('role') ?? el.tagName.toLowerCase()} ${nameOf(el)}`
    const files = (JSON.parse(localStorage.getItem('anatomy:test-folder') ?? '{}') as { files?: Record<string, { text: string }> }).files
    const layer = JSON.parse(files?.['layer.json']?.text ?? '{}') as Record<string, unknown>
    const drafts = Object.keys(localStorage)
      .filter((k) => /draft/i.test(k))
      .map((k) => localStorage.getItem(k))
    return {
      view: main?.dataset.view ?? '',
      // A selection counts where a person can see it: on the map, or described in the sidebar. The Overview shows no map.
      selected: (main?.dataset.view !== 'overview' || open ? [...new Set(picked)].join(', ') : '') || '-',
      layers: layers.join(' | ') || '-',
      tool: canvas?.dataset.tool ?? '',
      drawer: aside?.hasAttribute('data-drawer') ? (open ? 'drawer open' : 'drawer shut') : open ? 'docked' : 'hidden',
      panel: !open ? '-' : aside.querySelector('h2')?.textContent?.trim() === 'Notes' ? 'Notes' : 'details',
      walk: /Step \d+ of \d/.exec(document.querySelector('[data-covers-map]')?.textContent ?? '')?.[0] ?? '-',
      held: canvas?.hasAttribute('data-moving') ? 'move mode' : '-',
      focus: focusOf(active),
      focusShown: active === document.body ? false : active!.hasAttribute('data-map-focus') || shown(active!),
      field: field ? field.value : '',
      camera: document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '',
      work: JSON.stringify([layer.notes, layer.marks, layer.positions, layer.sizes, drafts]),
    }
  })

/** One thing a person can be in the middle of. */
export interface State {
  name: string
  /** The window, when it is not the usual 1440 by 900. */
  size?: { width: number; height: number }
  /** The board, when the usual one has nothing of the kind. */
  file?: string
  enter(page: Page): Promise<void>
  /** What a person wrote in this state, which nothing may lose. */
  words?: string
  /** What the pointer holds, as a selector. The first Escape puts it back, and a pointer that goes on moving takes it nowhere. */
  inHand?: string
  /** A key here moves the camera and says nothing else: Escape out of a walkthrough, and Space, which frames the board beside an open drawer. */
  glides?: true
  /** The drawer closes over a map that is still fitted, so Escape ends on the fit of the whole map as it is then. */
  fits?: true
  /** What each key does, and a click beside the thing. Each entry is one press, and says what changed: `selected: -; focus: the map`. */
  does: { [action in Action]?: readonly string[] }
}
export type Action = 'Escape' | 'Beside' | 'Enter' | 'Space' | 'ArrowRight' | 'Tab'

/** What a press can change that a person sees. The camera, the words and the kept work have checks of their own. */
const SEEN = ['view', 'selected', 'layers', 'tool', 'drawer', 'panel', 'walk', 'held', 'focus'] as const
/** What is different between two looks, as the table writes it. Empty when nothing is. */
export const changed = (before: Look, after: Look) =>
  SEEN.filter((k) => before[k] !== after[k])
    .map((k) => `${k}: ${after[k]}`)
    .join('; ')

const map = (page: Page) => page.getByRole('application', { name: 'Map of the board' })
const card = (page: Page, id = 'web-form') => page.locator(`.react-flow__node-card[data-id="${id}"]`)
const composer = (page: Page) => page.locator('[data-composer]')
const mod = 'ControlOrMeta'
/** The keycaps a tooltip prints on this machine. */
const cap = process.platform === 'darwin' ? { mod: '⌘', shift: '⇧' } : { mod: 'Ctrl', shift: 'Shift' }

/** The state once it holds still: a menu takes the focus a moment after it shows, and a change that comes late still counts. */
export async function rested(page: Page) {
  let last = ''
  const same = async () => {
    const before = last
    last = JSON.stringify(await look(page))
    return last === before
  }
  await expect.poll(same, { message: 'the state holds still', intervals: [150] }).toBe(true)
  return JSON.parse(last) as Look
}

/** A place on the map, or on the Overview page, with nothing under the pointer: the first from the top left. */
export async function bareSpot(page: Page) {
  const spot = await page.evaluate(() => {
    const over = document.querySelector('[data-testid="overview"]')
    const pane = (over ?? document.querySelector('.react-flow__pane'))?.getBoundingClientRect()
    if (!pane) return undefined
    // On the page, bare is the page itself and the boxes that only lay it out.
    const empty = over ? '[data-testid="overview"], [data-testid="overview"] > div, [data-overview-column]' : '.react-flow__pane, [data-draw-surface]'
    const bare = (x: number, y: number) => document.elementFromPoint(x, y)?.matches(empty)
    for (let y = pane.top + 24; y < pane.bottom - 24; y += 16)
      for (let x = pane.left + 24; x < pane.right - 24; x += 16) if ([-8, 0, 8].every((d) => bare(x + d, y) && bare(x, y + d))) return { x, y }
    return undefined
  })
  if (!spot) throw new Error('Nothing here has a bare place')
  return spot
}

export async function middle(target: Locator) {
  const box = (await target.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** A point on a line of the map that a press would reach: of a connection, or of a bundle in the far view. */
export async function onLine(page: Page, line = '.react-flow__edge') {
  const spot = await page.evaluate((line) => {
    for (const path of document.querySelectorAll<SVGPathElement>(`${line} path`)) {
      const m = path.getScreenCTM()
      if (!m) continue
      for (let i = 1; i < 12; i++) {
        const p = path.getPointAtLength((path.getTotalLength() * i) / 12).matrixTransform(m)
        if (document.elementFromPoint(p.x, p.y)?.closest(line) === path.closest(line)) return { x: p.x, y: p.y }
      }
    }
    return undefined
  }, line)
  if (!spot) throw new Error('No line takes a press')
  return spot
}

const pickCard = async (page: Page, id?: string) => {
  await card(page, id).click()
  await expect(card(page, id)).toHaveClass(/selected/)
  await drawerRested(page)
  await settleMap(page)
}
const menu = async (page: Page, text = '') => {
  await page.keyboard.press(`${mod}+k`)
  const input = page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox')
  await input.fill(text)
}
const play = async (page: Page) => {
  await menu(page, 'Play Create a short link')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('region', { name: /^Walkthrough:/ })).toBeVisible()
  await settleMap(page, 400, 3000)
}
const grab = async (page: Page, at: { x: number; y: number }, dx = 60, dy = 40) => {
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x + dx, at.y + dy, { steps: 6 })
}
const bar = (page: Page, name: string | RegExp) => page.getByRole('banner').getByRole('button', { name })
const tipOn = async (page: Page, target: Locator) => {
  const at = await middle(target)
  await page.mouse.move(at.x, at.y, { steps: 3 })
  await expect(page.getByRole('tooltip')).toBeVisible()
}
const overview = async (page: Page, view = '1') => {
  await page.keyboard.press('g')
  await page.keyboard.press('o')
  await expect(page.getByTestId('overview')).toBeVisible()
  await page.keyboard.press(view)
}
/** Opens the editor of the note on a part. */
const editNote = async (page: Page) => {
  await pickCard(page)
  await page.getByTestId('inspector').getByRole('button', { name: /^Edit/ }).first().click()
  await expect(page.locator('textarea[name="note-edit"]')).toBeFocused()
}
const drawOne = async (page: Page) => {
  const { work } = await look(page)
  const at = await bareSpot(page)
  await drawCircle(page, at, { x: at.x + 84, y: at.y + 50 })
  await expect.poll(async () => (await look(page)).work, 'the drawing is kept').not.toBe(work)
}
const SIXTY = 'e2e/fixtures/sixty-parts.board.json'
const BUNDLE = '[data-unit]:has(button[aria-label$="Show them."])'
const MID = { width: 1000, height: 760 }

export const STATES: readonly State[] = [
  {
    name: 'nothing selected',
    does: { Escape: [], Beside: ['focus: the map'], Enter: [], Space: ['focus: the map'], ArrowRight: [], Tab: ['focus: button Skip to map'] },
    enter: async () => {},
  },
  {
    name: 'part, by click',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: ['focus: on map code-generator'],
      Tab: ['focus: on map visitor-browser'],
    },
    enter: (page) => pickCard(page),
  },
  {
    name: 'part, by keyboard',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: ['focus: on map code-generator'],
      Tab: ['focus: on map visitor-browser'],
    },
    enter: async (page) => {
      await card(page).focus()
      await page.keyboard.press('Enter')
    },
  },
  {
    name: 'part in focus, not selected',
    does: {
      Escape: [],
      Beside: ['focus: the map'],
      Enter: ['selected: component web-form'],
      Space: [],
      ArrowRight: ['focus: on map code-generator'],
      Tab: ['focus: on map visitor-browser'],
    },
    enter: (page) => card(page).focus(),
  },
  {
    name: 'connection, by click',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: [],
      Tab: ['focus: on map r-create-to-form'],
    },
    enter: async (page) => {
      const at = await onLine(page)
      await page.mouse.click(at.x, at.y)
    },
  },
  {
    name: 'connection, by keyboard',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: [],
      Tab: ['focus: on map r-create-to-form'],
    },
    enter: async (page) => {
      await page.locator('.react-flow__edge').first().focus()
      await page.keyboard.press('Enter')
    },
  },
  {
    name: 'bundle, by click',
    does: {
      Escape: ['selected: -'],
      Beside: ['selected: -'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: [],
      Tab: ['focus: button Frontend, 15 parts. Zoom to this group.'],
    },
    file: SIXTY,
    enter: async (page) => {
      const at = await onLine(page, BUNDLE)
      await page.mouse.click(at.x, at.y)
    },
  },
  {
    name: 'bundle, by keyboard',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: [],
      Tab: ['focus: button Backend to Component number 12 label, 1 '],
    },
    file: SIXTY,
    enter: async (page) => {
      await page.locator(`${BUNDLE} button`).first().focus()
      await page.keyboard.press('Enter')
    },
  },
  {
    name: 'mark, just drawn',
    does: { Escape: ['selected: -'], Beside: ['selected: -'], Enter: [], Space: ['selected: -'], ArrowRight: [], Tab: ['focus: on map web-form'] },
    enter: drawOne,
  },
  {
    name: 'mark, by keyboard',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: [],
      // The foot of the map starts at its left. There is a drawing to undo.
      Tab: [`layers: tooltip Undo${cap.mod}Z; focus: button Undo`],
    },
    enter: async (page) => {
      await drawOne(page)
      await page.keyboard.press('Escape')
      await page.locator('[data-mark]').first().focus()
      await page.keyboard.press('Enter')
    },
  },
  {
    name: 'note in the panel, by click',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -; focus: on map web-form'],
      ArrowRight: [],
      Tab: ['layers: tooltip Edit; focus: button Edit note'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.getByTestId('inspector').getByText('Note that has not been sent').click()
    },
  },
  {
    name: 'pointer over a part',
    does: { Escape: [], Beside: ['focus: the map'], Enter: [], Space: ['focus: the map'], ArrowRight: [], Tab: ['focus: button Skip to map'] },
    enter: async (page) => {
      const at = await middle(card(page))
      await page.mouse.move(at.x, at.y, { steps: 3 })
    },
  },
  {
    name: 'tooltip, by hover',
    does: {
      Escape: ['layers: -'],
      Beside: ['layers: -; focus: the map'],
      Enter: [],
      Space: ['focus: the map'],
      ArrowRight: [],
      Tab: ['focus: button Skip to map'],
    },
    enter: (page) => tipOn(page, page.getByRole('button', { name: 'Fit board' })),
  },
  {
    name: 'tooltip, by hover, over a selected part',
    does: {
      Escape: ['selected: -; layers: -; focus: the map'],
      Beside: ['selected: -; layers: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: ['focus: on map code-generator'],
      Tab: ['focus: on map visitor-browser'],
    },
    enter: async (page) => {
      await pickCard(page)
      await tipOn(page, page.getByRole('button', { name: 'Fit board' }))
    },
  },
  {
    name: 'tooltip, by focus, over a selected part',
    does: {
      Escape: ['selected: -; layers: -; focus: the map'],
      Beside: ['selected: -; layers: -; focus: the map'],
      Enter: ['layers: -'],
      Space: ['layers: -'],
      ArrowRight: [],
      Tab: [`layers: tooltip Fit board${cap.shift}1; focus: button Fit board`],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('Tab')
      await page.getByRole('button', { name: 'Zoom in' }).focus()
      await expect(page.getByRole('tooltip')).toBeVisible()
    },
  },
  {
    name: 'command menu',
    does: { Escape: ['layers: -; focus: the map'], Enter: ['layers: -; panel: Notes; focus: button Send 3 to agent'], ArrowRight: [], Tab: [] },
    enter: (page) => menu(page),
  },
  {
    name: 'command menu, over a selected part',
    does: {
      Escape: ['layers: -; focus: on map web-form', 'selected: -; focus: the map'],
      Enter: ['layers: -; focus: textarea Add a note'],
      ArrowRight: [],
      Tab: [],
    },
    enter: async (page) => {
      await pickCard(page)
      await menu(page)
    },
  },
  {
    name: 'command menu, with words',
    does: { Escape: ['layers: -; focus: the map'], Enter: ['selected: component link-store; layers: -; focus: the panel heading'], ArrowRight: [], Tab: [] },
    enter: (page) => menu(page, 'link'),
  },
  {
    name: 'shortcuts, over a selected part',
    does: {
      Escape: ['layers: -; focus: on map web-form', 'selected: -; focus: the map'],
      Enter: [],
      Space: [],
      ArrowRight: [],
      Tab: ['focus: input Find a shortcut'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('?')
      await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible()
    },
  },
  {
    name: 'shortcuts, with words',
    does: { Escape: ['layers: -; focus: the map'], ArrowRight: [], Tab: ['layers: dialog Keyboard shortcuts | tooltip CloseEsc; focus: button Close'] },
    enter: async (page) => {
      await page.keyboard.press('?')
      await page.getByRole('searchbox', { name: 'Find a shortcut' }).fill('zoom')
    },
  },
  {
    name: 'how to make a board',
    does: {
      Escape: ['layers: -; focus: the map'],
      Enter: ['layers: -; focus: the map'],
      Space: ['layers: -; focus: the map'],
      ArrowRight: [],
      Tab: ['focus: textarea Prompt for your agent'],
    },
    enter: async (page) => {
      await menu(page, 'How to make')
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog', { name: /How to make/ })).toBeVisible()
    },
  },
  {
    name: 'send, over a selected part',
    does: {
      Escape: ['selected: -; focus: the panel heading', 'panel: details; focus: button Notes 6 (3 new answers, 3 not sent)'],
      Beside: ['selected: -; focus: the map'],
      Enter: ['focus: status Prompt copied. Paste it to your agent.Se'],
      Space: ['selected: -; panel: details; focus: the map'],
      ArrowRight: [],
      // No Tab: Send is the last control of the page, so the focus goes on to the browser.
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press(`${mod}+Enter`)
      await expect(sendButton(page)).toBeFocused()
    },
  },
  {
    name: 'send, over a selected connection',
    does: { Escape: ['selected: -; focus: the panel heading', 'panel: details; focus: button Notes 6 (3 new answers, 3 not sent)'] },
    enter: async (page) => {
      await page.locator('.react-flow__edge').first().focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press(`${mod}+Enter`)
      await expect(sendButton(page)).toBeFocused()
    },
  },
  {
    name: 'boards menu, over a selected part',
    does: {
      Escape: ['layers: -', 'selected: -; focus: the map'],
      Beside: ['selected: -; layers: -; focus: the map'],
      Enter: ['layers: -'],
      Space: ['layers: -'],
      ArrowRight: [],
      Tab: ['focus: button How Claude Code works'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.getByRole('banner').locator('[aria-haspopup]').first().click()
      await expect(page.locator('[role="dialog"], [role="menu"]').first()).toBeVisible()
    },
  },
  {
    name: 'help menu, over a selected part',
    does: {
      Escape: ['layers: -; focus: button Help', 'selected: -; focus: the map'],
      Enter: [],
      Space: [],
      ArrowRight: [],
      Tab: ['layers: -; focus: on map web-form'],
    },
    enter: async (page) => {
      await pickCard(page)
      await bar(page, 'Help').click()
      await expect(page.locator('[role="menu"]')).toBeVisible()
    },
  },
  {
    name: 'command menu, from the help menu',
    does: { Escape: ['layers: -; focus: on map web-form', 'selected: -; focus: the map'] },
    enter: async (page) => {
      await pickCard(page)
      await bar(page, 'Help').click()
      await expect(page.locator('[role="menu"]')).toBeVisible()
      await menu(page)
    },
  },
  {
    name: 'toast, over a selected part',
    does: {
      Escape: ['selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: ['focus: on map code-generator'],
      Tab: ['focus: on map visitor-browser'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('Backspace')
      await expect(page.locator('[data-sonner-toast]')).toBeVisible()
    },
  },
  {
    name: 'note field, empty',
    does: { Escape: ['focus: the map'], Beside: ['focus: the map'], ArrowRight: [], Tab: ['focus: radio Note'] },
    enter: async (page) => {
      await page.keyboard.press('c')
      await expect(composer(page)).toBeFocused()
    },
  },
  {
    name: 'note field, empty, on a selected part',
    does: {
      Escape: ['focus: on map web-form', 'selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      ArrowRight: [],
      Tab: ['focus: radio Note'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('c')
      await expect(composer(page)).toBeFocused()
    },
  },
  {
    name: 'note field, with words, on a selected part',
    words: 'Half a note',
    does: {
      Escape: ['focus: on map web-form', 'selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      ArrowRight: [],
      Tab: ['focus: radio Note'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('c')
      await page.keyboard.type('Half a note')
    },
  },
  {
    name: 'note editor, not changed',
    does: {
      Escape: ['focus: button Edit note', 'selected: -; focus: the panel heading'],
      Beside: ['selected: -; focus: the map'],
      ArrowRight: [],
      Tab: ['focus: button Save'],
    },
    enter: editNote,
  },
  {
    name: 'note editor, changed',
    words: 'Note that has not been sent and more',
    does: {
      Escape: ['focus: on map web-form', 'selected: -; focus: the map'],
      Beside: ['selected: -; focus: the map'],
      ArrowRight: [],
      Tab: ['focus: button Save'],
    },
    enter: async (page) => {
      await editNote(page)
      await page.keyboard.press('End')
      await page.keyboard.type(' and more')
    },
  },
  {
    name: 'a card in hand',
    inHand: '.react-flow__node-card[data-id="web-form"]',
    does: { Escape: ['selected: -; focus: the map'] },
    enter: async (page) => grab(page, await middle(card(page))),
  },
  {
    name: 'a selected card in hand',
    inHand: '.react-flow__node-card[data-id="web-form"]',
    does: { Escape: ['selected: -; focus: the map'] },
    enter: async (page) => {
      await pickCard(page)
      await grab(page, await middle(card(page)))
    },
  },
  {
    name: 'move mode',
    does: {
      Escape: ['held: -', 'selected: -; focus: the map'],
      Beside: ['selected: -; held: -; focus: the map'],
      Enter: ['held: -'],
      Space: [],
      ArrowRight: [],
      Tab: ['held: -; focus: on map visitor-browser'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('m')
      await page.keyboard.press('ArrowRight')
    },
  },
  {
    name: 'a mark in hand',
    inHand: '[data-mark]',
    does: { Escape: ['selected: -; focus: the map'] },
    enter: async (page) => {
      await drawOne(page)
      const at = await page.evaluate(() => {
        const box = document.querySelector('[data-mark]')!.getBoundingClientRect()
        for (let i = 0; i < 40; i++) {
          const x = box.left + (box.width * i) / 40
          if (document.elementFromPoint(x, box.top + box.height / 2)?.closest('[data-mark]')) return { x, y: box.top + box.height / 2 }
        }
        return { x: box.left + 2, y: box.top + box.height / 2 }
      })
      await grab(page, at)
    },
  },
  {
    name: 'the edge of the sidebar in hand',
    inHand: '[role="separator"]',
    glides: true,
    does: { Escape: [] },
    enter: async (page) => grab(page, await middle(page.getByRole('separator', { name: 'Sidebar width' })), -60, 0),
  },
  {
    name: 'hand tool',
    does: {
      Escape: ['tool: select; focus: the map'],
      Beside: ['focus: the map'],
      Enter: [],
      Space: ['focus: the map'],
      ArrowRight: [],
      Tab: ['focus: button Skip to map'],
    },
    enter: (page) => page.keyboard.press('h'),
  },
  {
    name: 'pen tool',
    does: {
      Escape: ['tool: select; focus: the map'],
      Beside: [],
      Enter: [],
      Space: ['focus: the map'],
      ArrowRight: [],
      Tab: ['focus: button Skip to map'],
    },
    enter: (page) => page.keyboard.press('p'),
  },
  {
    name: 'pen tool, over a selected part',
    does: {
      Escape: ['tool: select', 'selected: -'],
      Beside: [],
      Enter: [],
      Space: ['selected: -'],
      ArrowRight: [],
      Tab: ['focus: on map r-form-to-create'],
    },
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('p')
    },
  },
  {
    name: 'a pen stroke under way',
    inHand: '.react-flow__viewport svg[aria-hidden="true"] > path[d]',
    does: { Escape: ['tool: select; focus: the map'] },
    enter: async (page) => {
      await page.keyboard.press('p')
      await grab(page, await bareSpot(page))
    },
  },
  {
    name: 'an arrow under way',
    inHand: '.react-flow__viewport svg[aria-hidden="true"] > path[d]',
    does: { Escape: ['tool: select; focus: the map'] },
    enter: async (page) => {
      await page.keyboard.press('a')
      await grab(page, await bareSpot(page))
    },
  },
  {
    name: 'walkthrough',
    glides: true,
    does: {
      Escape: ['walk: -; focus: the map'],
      Beside: ['focus: the map'],
      Enter: ['walk: Step 2 of 4'],
      Space: ['walk: Step 2 of 4'],
      ArrowRight: ['walk: Step 2 of 4'],
      Tab: ['focus: separator Sidebar width'],
    },
    enter: play,
  },
  {
    name: 'walkthrough started from a selected part',
    glides: true,
    does: {
      Escape: ['walk: -; focus: the map'],
      Beside: ['focus: the map'],
      Enter: ['walk: Step 2 of 4'],
      Space: ['walk: Step 2 of 4'],
      ArrowRight: ['walk: Step 2 of 4'],
      Tab: ['focus: separator Sidebar width'],
    },
    enter: async (page) => {
      await pickCard(page)
      await play(page)
    },
  },
  {
    name: 'walkthrough, on another part',
    glides: true,
    does: {
      Escape: ['selected: -; focus: the map', 'walk: -'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -; focus: the map'],
      ArrowRight: ['focus: on map code-generator'],
      Tab: ['focus: on map visitor-browser'],
    },
    enter: async (page) => {
      await play(page)
      await card(page, 'web-form').click()
      await settleMap(page)
    },
  },
  {
    name: 'walkthrough, note field with words',
    words: 'Half a note',
    glides: true,
    does: { Escape: ['focus: the map', 'walk: -'], Beside: ['focus: the map'], ArrowRight: [], Tab: ['focus: radio Note'] },
    enter: async (page) => {
      await play(page)
      await page.keyboard.press('c')
      await expect(composer(page)).toBeFocused()
      await page.keyboard.type('Half a note')
    },
  },
  {
    name: 'walkthrough, command menu',
    glides: true,
    does: {
      Escape: ['layers: -; focus: button Next', 'walk: -; focus: the map'],
      Enter: ['layers: -; panel: Notes; focus: button Send 3 to agent'],
      ArrowRight: [],
      Tab: [],
    },
    enter: async (page) => {
      await play(page)
      await menu(page)
    },
  },
  {
    name: 'notes',
    does: {
      Escape: ['panel: details'],
      Beside: ['focus: the map'],
      Enter: ['panel: details'],
      Space: ['panel: details'],
      ArrowRight: [],
      Tab: ['layers: tooltip Hide sidebar]; focus: button Hide sidebar'],
    },
    enter: showNotes,
  },
  {
    name: 'the notes, on an answer',
    does: {
      Escape: ['selected: -; focus: the panel heading', 'panel: details; focus: button Notes 6 (3 new answers, 3 not sent)'],
      Beside: ['selected: -; focus: the map'],
      Enter: [],
      Space: ['selected: -; panel: details; focus: the map'],
      ArrowRight: [],
      Tab: ['focus: button Keep'],
    },
    enter: async (page) => {
      await showNotes(page)
      await page.keyboard.press('j')
      await settleMap(page)
    },
  },
  {
    name: 'the notes, from a selected part',
    does: {
      Escape: ['selected: -; focus: the map', 'panel: details; focus: button Notes 6 (3 new answers, 3 not sent)'],
      Beside: ['selected: -; focus: the map'],
      Enter: ['panel: details'],
      Space: ['selected: -; panel: details'],
      ArrowRight: [],
      Tab: ['layers: tooltip Hide sidebar]; focus: button Hide sidebar'],
    },
    enter: async (page) => {
      await pickCard(page)
      await showNotes(page)
    },
  },
  ...['1', '2', '3', '4', '5'].map((view): State => ({
    name: `overview, view ${view}`,
    does: { Escape: [], ...(view === '1' ? { Beside: [] } : {}), Enter: [], Space: [], ArrowRight: [], Tab: ['focus: button Goal'] },
    enter: (page) => overview(page, view),
  })),
  {
    name: 'overview, from a selected part',
    // The part is out of sight, so no key acts on it.
    does: { Escape: [], Beside: [], Enter: [], Space: [], ArrowRight: [], Tab: ['focus: button Goal'] },
    enter: async (page) => {
      await pickCard(page)
      await overview(page)
    },
  },
  {
    name: 'overview, sidebar open',
    does: { Escape: [], Beside: [], Enter: [], Space: [], ArrowRight: [], Tab: ['focus: button Goal'] },
    enter: async (page) => {
      await overview(page)
      await page.keyboard.press(']')
      await settleMap(page)
    },
  },
  {
    name: 'narrow: part, by click',
    fits: true,
    does: {
      Escape: ['selected: -; drawer: drawer shut; panel: -; focus: the map'],
      Beside: ['selected: -; drawer: drawer shut; panel: -; focus: the map'],
      Enter: [],
      Space: ['selected: -; drawer: drawer shut; panel: -'],
      ArrowRight: ['focus: on map code-generator'],
      Tab: ['focus: on map visitor-browser'],
    },
    size: MID,
    enter: (page) => pickCard(page),
  },
  {
    name: 'narrow: drawer opened by its button',
    glides: true,
    does: {
      Escape: ['drawer: drawer shut; panel: -; focus: button Show sidebar'],
      Beside: ['drawer: drawer shut; panel: -; focus: the map'],
      Enter: [],
      Space: [],
      ArrowRight: [],
      Tab: ['focus: button Show more'],
    },
    size: MID,
    enter: async (page) => {
      await bar(page, 'Show sidebar').click()
      await drawerRested(page)
    },
  },
  {
    name: 'narrow: note field with words, on a selected part',
    words: 'Half a note',
    fits: true,
    does: {
      // The words are not saved, and C asked for the panel, so it stays. The next Escape closes the drawer.
      Escape: ['focus: on map web-form', 'selected: -; focus: the map', 'drawer: drawer shut; panel: -'],
      Beside: ['selected: -; focus: the map'],
      ArrowRight: [],
      Tab: ['focus: radio Note'],
    },
    size: MID,
    enter: async (page) => {
      await pickCard(page)
      await page.keyboard.press('c')
      await page.keyboard.type('Half a note')
    },
  },
  {
    name: 'narrow: overview, drawer open',
    does: {
      Escape: ['drawer: drawer shut; panel: -; focus: region Overview'],
      // A click on the page takes the focus and leaves the drawer: there is no map to go back to.
      Beside: ['focus: region Overview'],
      Enter: [],
      Space: [],
      ArrowRight: [],
      Tab: ['focus: textarea Add a note'],
    },
    size: MID,
    enter: async (page) => {
      await overview(page)
      await page.keyboard.press(']')
      await drawerRested(page)
    },
  },
  {
    name: 'first key of a sequence',
    does: { Escape: [], Beside: ['focus: the map'], Enter: [], Space: ['focus: the map'], ArrowRight: [], Tab: ['focus: button Skip to map'] },
    enter: (page) => page.keyboard.press('g'),
  },
]

/** Opens the board with a note in every state, at rest on the map. */
export async function start(page: Page, state?: State) {
  await page.setViewportSize(state?.size ?? { width: 1440, height: 900 })
  if (state?.file) return open(page, state.file)
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(map(page)).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)
}
