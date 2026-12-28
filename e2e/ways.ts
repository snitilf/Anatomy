/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fingerprintPart, fingerprintValue, seedFolder } from './states.ts'

/*
 * The one table of the focus of the map: every way to reach a part, a line, a group, a drawing, a step or the notes (`WAYS`),
 * and every state it can be used in (`STATES`). `one-focus.spec.ts` crosses the two on every board and reads what is lit.
 * `scripts/ways.test.ts` counts the places in the code that choose something, so a new one that no way here names fails.
 */

/** What the map shows as chosen. Read from the page, never from the state of the app. */
export interface Lit {
  view: string
  /** What is chosen on the map, such as `component web-form`. */
  things: string[]
  /** A step is lit: its parts or lines, or its box when the step is about the whole board. */
  step: boolean
  /** The box of the walkthrough: whole, one line that says where the user was, or not there. */
  box: 'whole' | 'line' | 'none'
  notes: boolean
  /** A drawing tool is in hand. It takes the pointer from everything on the map. */
  drawing: boolean
  /** The notice that a new revision came, over the map. */
  notice: boolean
}

export const lit = (page: Page): Promise<Lit> =>
  page.evaluate(() => {
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
    const things = [
      ...all('.react-flow__node-card').flatMap((el) => (el.matches('.selected, [data-selected]') ? [`component ${el.dataset.id}`] : [])),
      ...all('.react-flow__edge.selected').map((el) => `relationship ${el.dataset.id}`),
      ...all('[data-mark][data-selected]').map((el) => `mark ${el.dataset.mark}`),
      ...all('[data-unit][data-on]').map((el) => `bundle ${el.dataset.unit}`),
      ...all('.react-flow__node-group-area > [data-chosen]').map((el) => `group ${el.parentElement!.dataset.id}`),
    ]
    const box = document.querySelector('main [data-covers-map]')
    const whole = Boolean(box?.querySelector('[aria-label="Close walkthrough"]'))
    return {
      view: document.querySelector('main')?.dataset.view ?? '',
      things,
      step: whole || document.querySelector('.react-flow [data-highlighted]') !== null,
      box: !box ? ('none' as const) : whole ? ('whole' as const) : ('line' as const),
      notes: document.querySelector('[data-notes-button]')?.getAttribute('aria-pressed') === 'true',
      drawing: document.querySelector('[data-draw-surface]') !== null,
      notice: document.querySelector('[data-notice="revision"]') !== null,
    }
  })

/** A board of the table: every board has the same kinds of things on it, whatever its file holds. */
export interface Stand {
  text: string
  layer: unknown
  board: { id: string; title: string }
  /** Parts that no note is on. `a` is at one end of the first line, when the board has one. */
  a: string
  line?: string
  walks: { id: string; title: string; steps: number }[]
  /** The names that the search finds them by. */
  names: Record<string, string>
}

interface RawBoard {
  id: string
  title: string
  revision: number
  components: { id: string; label: string; summary: string; explanation: unknown; source: object }[]
  relationships: { id: string; from: string; to: string; label: string }[]
  items: { id: string }[]
  scenarios: { id: string; title: string; steps: { caption: string; highlight: string[] }[] }[]
}

const AT = '2026-11-14T00:00:00.000Z'

/** The board of a file with two walkthroughs at least, a drawing, answers of the agent, a change and an open item. */
export async function standOf(file: string): Promise<Stand> {
  const board = JSON.parse(await readFile(file, 'utf8')) as RawBoard
  const parts = board.components
  const line = board.relationships[0]
  const a = line?.from ?? parts[0]!.id
  const last = parts.at(-1)!
  while (board.scenarios.length < 2) {
    const n = board.scenarios.length + 1
    board.scenarios.push({
      id: `walk-${n}`,
      title: `Walkthrough number ${n}`,
      steps: [
        { caption: `The first step of ${n}`, highlight: [last.id] },
        { caption: `The second step of ${n}`, highlight: line ? [line.id] : [parts[0]!.id] },
        { caption: `The last step of ${n}`, highlight: [] },
      ],
    })
  }
  board.items ??= []
  board.items.push({ id: 'way-item', kind: 'question', text: 'Is this so?', about: a } as never)
  const before = structuredClone(board)
  before.revision = board.revision
  board.revision += 1
  before.components.at(-1)!.summary = 'It said something else before.'
  const walk = board.scenarios[0]!
  const step = walk.steps[0]!
  const note = (n: number, target: object, targetFingerprint: string, text: string) => ({
    id: `note-way0000${n}`,
    kind: 'question',
    text,
    target,
    targetFingerprint,
    createdAt: AT,
    updatedAt: AT,
  })
  const onStep = { type: 'step', id: walk.id, step: 0, of: walk.steps.length, caption: step.caption, highlight: step.highlight }
  const notes = [
    note(1, { type: 'component', id: last.id }, fingerprintPart(board as never, last.id), 'Way: an answered note on a part'),
    note(2, onStep, fingerprintValue({ caption: step.caption, highlight: [...step.highlight].sort() }), 'Way: an answered note on a step'),
    note(3, onStep, fingerprintValue({ caption: step.caption, highlight: [...step.highlight].sort() }), 'Way: a note on a step, not sent'),
    note(4, { type: 'component', id: a }, fingerprintPart(board as never, a), 'Way: a note on a part, not sent'),
  ]
  const response = { respondsTo: 'feedback-ways01', status: 'answered', text: 'The agent says so.', changed: [] }
  const layer = {
    format: 'anatomy-layer',
    schemaVersion: 3,
    boardId: board.id,
    positions: {},
    sizes: {},
    notes,
    marks: [{ id: 'mark-way00001', kind: 'ellipse', createdAt: AT, x: -200, y: -160, width: 90, height: 60 }],
    archive: [],
    answers: [
      { id: 'note-way00001', response },
      { id: 'note-way00002', response },
    ],
    sent: {
      feedbackId: 'feedback-ways01',
      baseRevision: before.revision,
      at: AT,
      items: [notes[0]!, notes[1]!].map((n) => ({ id: n.id, fingerprint: fingerprintValue(n) })),
    },
    reviewed: before,
  }
  return {
    text: JSON.stringify(board),
    layer,
    board: { id: board.id, title: board.title },
    a,
    ...(line ? { line: line.id } : {}),
    walks: board.scenarios.map((s) => ({ id: s.id, title: s.title, steps: s.steps.length })),
    names: Object.fromEntries([...parts, ...board.relationships].map((x) => [x.id, x.label])),
  }
}

/** Opens the board of the table, at rest on the map. */
export async function openStand(page: Page, stand: Stand) {
  await seedFolder(page, stand.text, stand.layer)
  await page.goto('/')
  await page.locator('.react-flow__node-card').first().waitFor({ state: 'attached', timeout: 30_000 })
  await page.locator('.react-flow[data-opened]').waitFor({ state: 'attached' })
  await page.locator('[data-notes-button]').waitFor()
  await toView(page, 'Map')
  await rest(page)
}

/** Two frames: React has drawn what the press changed, and what that asked for in turn. */
export const rest = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0)))))

/** Waits for a control to be there, for the few that load or fold open. */
const there = (page: Page, selector: string) => page.waitForFunction((s) => document.querySelector(s) !== null, selector, { timeout: 2000 })

/**
 * A press and a click on the first thing that matches, whatever stands over it: the table is about what a choice does, and
 * other specs hold that each thing can be reached with the pointer.
 */
export async function click(page: Page, selector: string, text?: string | RegExp) {
  const words = text instanceof RegExp ? text.source : text === undefined ? '' : `^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`
  await page.waitForFunction(
    ([s, t]) => [...document.querySelectorAll(s!)].some((el) => new RegExp(t!).test(el.textContent?.trim() ?? '')),
    [selector, words],
    { timeout: 2000 },
  )
  await page.evaluate(
    ([s, t]) => {
      const el = [...document.querySelectorAll(s!)].find((one) => new RegExp(t!).test(one.textContent?.trim() ?? ''))!
      const { x, y, width, height } = el.getBoundingClientRect()
      const at = { bubbles: true, cancelable: true, clientX: x + width / 2, clientY: y + height / 2, button: 0, detail: 1 }
      const pointer = { ...at, pointerId: 1, isPrimary: true, pointerType: 'mouse' }
      el.dispatchEvent(new PointerEvent('pointerdown', pointer))
      el.closest<HTMLElement>('button, a, [tabindex]')?.focus({ preventScroll: true })
      el.dispatchEvent(new PointerEvent('pointerup', pointer))
      el.dispatchEvent(new MouseEvent('click', at))
    },
    [selector, words],
  )
  await rest(page)
}

const LAYER = 'dialog[open], [role="dialog"], [role="menu"]'

/** Closes a menu or a popover that would keep the keys to itself. */
export async function closeLayers(page: Page) {
  const open = await page.locator(LAYER).count()
  if (open === 0) return
  await page.keyboard.press('Escape')
  await page.waitForFunction(([s, n]) => document.querySelectorAll(s).length < n, [LAYER, open] as const, { timeout: 2000 })
  await closeLayers(page)
}

/** Leaves a menu and a field, which would take the next key. Words in the field stay there as a draft. */
async function leaveField(page: Page) {
  await closeLayers(page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
}

async function key(page: Page, keys: string) {
  await leaveField(page)
  await page.keyboard.press(keys)
  await rest(page)
}

async function focused(page: Page, selector: string, keys: string) {
  await closeLayers(page)
  await there(page, selector)
  await page.evaluate((s) => document.querySelector<HTMLElement>(s)!.focus({ preventScroll: true }), selector)
  await page.keyboard.press(keys)
  await rest(page)
}

export async function toView(page: Page, name: 'Map' | 'Overview') {
  const view = name.toLowerCase()
  if ((await page.evaluate(() => document.querySelector('main')?.dataset.view)) === view) return
  await page.evaluate(
    (n) => [...document.querySelectorAll<HTMLElement>('nav[aria-label="Places"] button')].find((b) => b.textContent?.trim().startsWith(n))!.click(),
    name,
  )
  await page.waitForFunction((v) => document.querySelector('main')?.dataset.view === v, view)
  await rest(page)
}

async function search(page: Page, words: string, row: string) {
  await closeLayers(page)
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill(words)
  await click(page, '[role="option"]', row)
  await page.waitForFunction((s) => document.querySelector(s) === null, LAYER)
  await rest(page)
}

const side = 'aside[data-testid="inspector"]'

/** Opens Send, and waits until it has the focus: a key before that is still for the page. */
async function openPanel(page: Page) {
  if (await page.evaluate((s) => document.querySelector(`${s}:not([inert])`) !== null, side)) return
  await key(page, ']')
  await there(page, `${side}:not([inert])`)
}

async function notes(page: Page) {
  if (!(await lit(page)).notes) await click(page, '[data-notes-button]')
  await openPanel(page)
  await there(page, '[data-thread]')
}

/** The page of the board in the panel, where the walkthroughs and the notes of the user are listed. */
async function boardPage(page: Page) {
  await toView(page, 'Map')
  await openPanel(page)
  for (let i = 0; i < 2; i++) {
    const cross = await page.evaluate((s) => document.querySelector(`${s} [aria-label="Close"], ${s} [aria-label="Close notes"]`) !== null, side)
    if (cross) await click(page, `${side} [aria-label="Close"], ${side} [aria-label="Close notes"]`)
  }
}

async function far(page: Page) {
  await toView(page, 'Map')
  await leaveField(page)
  for (let i = 0; i < 30 && (await page.evaluate(() => document.querySelector('[data-far]') === null)); i++) await page.keyboard.press('-')
  await rest(page)
}

/** Zooms in from the far view, where the parts are too small to have a card. */
async function near(page: Page) {
  await leaveField(page)
  for (let i = 0; i < 30 && (await page.evaluate(() => document.querySelector('[data-far]') !== null)); i++) await page.keyboard.press('+')
  await rest(page)
}

/**
 * What a way leaves on the map, from what was there before it:
 * - `beside`: a thing chosen on the map or in the panel beside it. A walkthrough is put aside, as one line.
 * - `away`: a thing chosen anywhere else. It ends a walkthrough.
 * - `step`: a step, and nothing chosen beside it.
 * - `clear`: what is chosen goes, and a walkthrough that was put aside goes on. With nothing chosen, nothing changes.
 * - `look`: another view or another frame. Nothing changes.
 * - `all`: everything is put away.
 * - `any`: it depends on the pages before this one. Never two at once is all it says.
 */
export type Leaves = 'beside' | 'away' | 'step' | 'clear' | 'look' | 'all' | 'any'

export interface Way {
  name: string
  leaves: Leaves
  go(page: Page, stand: Stand): Promise<void>
  /** What the board must have for the way to be there. */
  needs?: 'line' | 'far' | 'box'
  /** The way is not there while this holds, so there is nothing to cross. */
  closed?: (now: Lit) => boolean
}

const part = (id: string) => `.react-flow__node-card[data-id="${id}"]`
const edge = (id: string) => `.react-flow__edge[data-id="${id}"]`
const onMap = (go: Way['go']): Way['go'] => {
  return async (page, stand) => {
    await toView(page, 'Map')
    await go(page, stand)
  }
}
const onOverview = (view: string, go: Way['go']): Way['go'] => {
  return async (page, stand) => {
    await toView(page, 'Overview')
    await key(page, view)
    await go(page, stand)
  }
}
/** A walkthrough takes the tools off the map. */
const walking = (now: Lit) => now.box !== 'none' || now.drawing
/** Nothing on the map takes a press under the pen. */
const drawing = (now: Lit) => now.drawing

export const WAYS: readonly Way[] = [
  // On the map.
  { name: 'a click on a part', leaves: 'beside', closed: drawing, go: onMap((page, s) => click(page, part(s.a))) },
  {
    name: 'Enter on a part',
    leaves: 'beside',
    closed: drawing,
    go: onMap(async (page, s) => {
      await near(page)
      await focused(page, part(s.a), 'Enter')
    }),
  },
  { name: 'a click on a line', leaves: 'beside', closed: drawing, needs: 'line', go: onMap((page, s) => click(page, edge(s.line!))) },
  {
    name: 'Enter on a line',
    leaves: 'beside',
    closed: drawing,
    needs: 'line',
    go: onMap(async (page, s) => {
      await near(page)
      await focused(page, edge(s.line!), 'Enter')
    }),
  },
  {
    name: 'a click on the words of a line',
    leaves: 'beside',
    closed: drawing,
    needs: 'line',
    go: onMap((page, s) => click(page, `[data-label][data-edge="${s.line}"]`)),
  },
  { name: 'a click on a drawing', leaves: 'beside', closed: drawing, go: onMap((page) => click(page, '[data-mark]')) },
  { name: 'Enter on a drawing', leaves: 'beside', closed: drawing, go: onMap((page) => focused(page, '[data-mark]', 'Enter')) },
  {
    name: 'a new drawing',
    leaves: 'beside',
    closed: walking,
    go: onMap(async (page) => {
      await key(page, 'a')
      const box = (await page.locator('.react-flow').boundingBox())!
      await page.mouse.move(box.x + 30, box.y + 90)
      await page.mouse.down()
      await page.mouse.move(box.x + 70, box.y + 130, { steps: 3 })
      await page.mouse.up()
      await key(page, 'v')
      await rest(page)
    }),
  },
  {
    name: 'Undo that brings a drawing back',
    leaves: 'beside',
    closed: drawing,
    go: onMap(async (page) => {
      await click(page, '[data-mark]')
      await key(page, 'Backspace')
      await key(page, 'ControlOrMeta+z')
    }),
  },
  {
    name: 'a bundle of the far view',
    leaves: 'beside',
    closed: drawing,
    needs: 'far',
    go: async (page) => {
      await far(page)
      await click(page, '[data-unit] button')
    },
  },
  { name: 'a click on a box', leaves: 'beside', closed: drawing, needs: 'box', go: onMap((page) => click(page, '.react-flow__node-group-area')) },
  { name: 'a click on the name of a box', leaves: 'beside', closed: drawing, needs: 'box', go: onMap((page) => click(page, '[data-group-name]')) },
  {
    name: 'Enter on the name of a box',
    leaves: 'beside',
    closed: drawing,
    needs: 'box',
    go: onMap(async (page) => {
      await near(page)
      await focused(page, '[data-group-name]', 'Enter')
    }),
  },
  {
    name: 'a name of the far view',
    // It chooses the box and zooms in to it.
    leaves: 'beside',
    closed: drawing,
    needs: 'far',
    go: async (page) => {
      await far(page)
      await click(page, 'button[data-far-label]')
    },
  },
  { name: 'a click on the empty map', leaves: 'clear', go: onMap((page) => click(page, '.react-flow__pane')) },
  // In the panel beside the map.
  {
    name: 'a part in the connections of a part',
    leaves: 'beside',
    closed: drawing,
    needs: 'line',
    go: onMap(async (page, s) => {
      await click(page, part(s.a))
      await openPanel(page)
      await click(page, `${side} [data-reach]`)
    }),
  },
  {
    name: 'a line in the connections of a part',
    leaves: 'beside',
    closed: drawing,
    needs: 'line',
    go: onMap(async (page, s) => {
      await click(page, part(s.a))
      await openPanel(page)
      await click(page, `${side} [aria-label="Connections"] li > button:not([data-reach])`)
    }),
  },
  {
    name: 'an end of a line on the page of the line',
    leaves: 'beside',
    closed: drawing,
    needs: 'line',
    go: onMap(async (page, s) => {
      await click(page, edge(s.line!))
      await openPanel(page)
      await click(page, `${side} [data-scroll] button`, s.names[s.a])
    }),
  },
  {
    name: 'a line on the page of a bundle',
    leaves: 'beside',
    closed: drawing,
    needs: 'far',
    go: async (page) => {
      await far(page)
      await click(page, '[data-unit] button')
      await openPanel(page)
      await click(page, `${side} [data-row^="conn:"]`)
    },
  },
  {
    name: 'the cross of the panel',
    leaves: 'clear',
    closed: (now) => now.notes,
    go: onMap(async (page) => {
      await openPanel(page)
      if ((await lit(page)).things.length > 0) await click(page, `${side} [aria-label="Close"]`)
    }),
  },
  // To a step.
  {
    name: 'Start in the panel',
    leaves: 'step',
    go: async (page, s) => {
      await boardPage(page)
      const second = `${side} button[data-row$="${s.walks[1]!.id}"]`
      if ((await page.locator(second).getAttribute('aria-expanded')) !== 'true') await click(page, second)
      await click(page, `${side} [aria-label="Start ${s.walks[1]!.title.replaceAll('"', '\\"')}"]:not([hidden])`)
    },
  },
  { name: 'a walkthrough in the search', leaves: 'step', go: (page, s) => search(page, s.walks[0]!.title, s.walks[0]!.title) },
  {
    name: 'the first walkthrough on the Overview',
    leaves: 'step',
    // While a walkthrough goes on, its button goes back to it instead.
    closed: (now) => now.box !== 'none',
    go: onOverview('1', (page) => click(page, '[data-testid="overview"] button', 'Start the first')),
  },
  { name: 'Start on the Overview', leaves: 'step', go: onOverview('2', (page) => click(page, '[data-walk]:nth-child(2) button')) },
  {
    name: 'Continue on the Overview',
    leaves: 'step',
    // Only a walkthrough that goes on can be gone back to.
    closed: (now) => now.box === 'none',
    go: onOverview('1', (page) => click(page, '[data-testid="overview"] button', /^Continue, step/)),
  },
  {
    name: 'an answer to a note on a step in the notes',
    leaves: 'step',
    go: onMap(async (page) => {
      await notes(page)
      await click(page, '[data-thread="note-way00002"]')
    }),
  },
  {
    name: 'a note on a step in the notes',
    leaves: 'step',
    go: onMap(async (page, s) => {
      await notes(page)
      await click(page, `${side} section[aria-label="Not sent"] li button`, new RegExp(`^on ${s.walks[0]!.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, step`))
    }),
  },
  {
    name: 'the next walkthrough, from the last step',
    leaves: 'step',
    go: async (page, s) => {
      await search(page, s.walks[0]!.title, s.walks[0]!.title)
      for (let i = 1; i < s.walks[0]!.steps; i++) await key(page, 'ArrowRight')
      await click(page, 'main [data-covers-map] button', `Next: ${s.walks[1]!.title}`)
    },
  },
  {
    name: 'the main button of the box',
    leaves: 'any',
    closed: (now) => now.box === 'none',
    go: onMap((page) => click(page, 'main [data-covers-map] button', /(^Next|^Done|Continue)$/)),
  },
  { name: 'the arrow keys of a walkthrough', leaves: 'look', go: onMap((page) => key(page, 'ArrowRight')) },
  // From the Overview.
  { name: 'a part on the Overview', leaves: 'away', go: onOverview('1', (page, s) => click(page, `[data-about-link="${s.a}"]`)) },
  { name: 'an open item on the Overview', leaves: 'away', go: onOverview('3', (page) => click(page, '[data-testid="overview"] [data-about-link]')) },
  {
    name: 'a part in the panel beside the Overview',
    leaves: 'away',
    closed: drawing,
    needs: 'line',
    go: onMap(async (page, s) => {
      await click(page, part(s.a))
      await toView(page, 'Overview')
      await openPanel(page)
      await click(page, `${side} [data-reach]`)
    }),
  },
  { name: 'the link to the notes on the Overview', leaves: 'any', go: onOverview('1', (page) => click(page, '[data-waiting-for="answers"]')) },
  // By search and by key.
  { name: 'a part in the search', leaves: 'away', go: (page, s) => search(page, s.names[s.a]!, s.names[s.a]!) },
  { name: 'a line in the search', leaves: 'away', needs: 'line', go: (page, s) => search(page, s.names[s.line!]!, s.names[s.line!]!) },
  { name: 'the notes in the search', leaves: 'any', go: (page) => search(page, 'Go to Notes', 'Go to Notes') },
  { name: 'the key of the notes', leaves: 'any', go: (page) => key(page, 'ControlOrMeta+Enter') },
  {
    name: 'a walk along the lines, by key',
    leaves: 'beside',
    closed: drawing,
    needs: 'line',
    go: onMap(async (page, s) => {
      await click(page, edge(s.line!))
      await key(page, 'Alt+ArrowRight')
    }),
  },
  { name: 'Escape', leaves: 'any', go: (page) => key(page, 'Escape') },
  { name: 'Space', leaves: 'any', go: (page) => key(page, 'Space') },
  { name: 'the fit button', leaves: 'all', go: onMap((page) => click(page, '[data-zoom="fit"]')) },
  { name: 'the key of the fit button', leaves: 'all', go: onMap((page) => key(page, 'Shift+Digit1')) },
  // In the notes.
  {
    name: 'an answer in the notes',
    leaves: 'away',
    go: onMap(async (page) => {
      await notes(page)
      await click(page, '[data-thread="note-way00001"]')
    }),
  },
  {
    name: 'Reply in the notes',
    leaves: 'away',
    go: onMap(async (page) => {
      await notes(page)
      await click(page, 'li:has([data-thread="note-way00001"]) button', 'Reply')
    }),
  },
  {
    name: 'a change in the notes',
    leaves: 'away',
    go: onMap(async (page) => {
      await notes(page)
      await click(page, `${side} section[aria-label="Changes"] li > button`)
    }),
  },
  {
    name: 'words not saved, in the notes',
    leaves: 'away',
    closed: drawing,
    go: onMap(async (page, s) => {
      await click(page, part(s.a))
      await key(page, 'c')
      await there(page, '[data-composer]:focus')
      await page.keyboard.type('Half')
      await click(page, '.react-flow__pane')
      await notes(page)
      await click(page, `${side} section[aria-label="Not finished"] li button`, new RegExp(`^Half\\s*${s.names[s.a]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
    }),
  },
  {
    name: 'a note in the notes',
    leaves: 'away',
    go: onMap(async (page) => {
      await notes(page)
      await click(page, `${side} li p`, 'Way: a note on a part, not sent')
    }),
  },
  {
    name: 'the drawing that a send leaves out',
    leaves: 'away',
    go: onMap(async (page) => {
      await notes(page)
      await click(page, `${side} section[aria-label="Not finished"] li button`, 'Add a note to send')
    }),
  },
  {
    name: 'the notes on the notice of a new revision',
    leaves: 'look',
    closed: (now) => !now.notice,
    go: onMap((page) => click(page, '[data-notice="revision"] button', 'Open notes')),
  },
  {
    name: 'the next answer, by key',
    leaves: 'any',
    go: onMap(async (page) => {
      await notes(page)
      await key(page, 'j')
      await rest(page)
      await rest(page)
    }),
  },
  { name: 'the button of the notes', leaves: 'look', go: (page) => click(page, '[data-notes-button]') },
  // The bar, the pages before this one and the views.
  {
    name: 'the name of the part in the bar',
    leaves: 'look',
    closed: (now) => now.things.length === 0,
    go: onMap(async (page) => {
      const crumb = 'nav[aria-label="Where you are"] button'
      if ((await page.locator(crumb).count()) > 0) await click(page, `${crumb}:last-of-type`)
    }),
  },
  {
    name: 'Back in the panel',
    leaves: 'any',
    go: async (page) => {
      const back = '[aria-label^="Back to "]'
      if ((await page.locator(back).count()) > 0) await click(page, back)
    },
  },
  {
    name: 'the buttons of the Overview and the Map',
    leaves: 'look',
    go: async (page) => {
      await toView(page, 'Overview')
      await toView(page, 'Map')
    },
  },
  {
    name: 'Back in the browser',
    leaves: 'look',
    go: async (page) => {
      await toView(page, 'Map')
      await toView(page, 'Overview')
      await page.evaluate(() => window.history.back())
      await page.waitForFunction(() => document.querySelector('main')?.dataset.view === 'map')
      await rest(page)
    },
  },
  {
    name: 'a reload',
    leaves: 'all',
    go: async (page) => {
      await page.reload()
      await page.locator('.react-flow[data-opened]').waitFor({ state: 'attached', timeout: 30_000 })
      await page.locator('[data-notes-button]').waitFor()
      await rest(page)
    },
  },
]

export interface State {
  name: string
  needs?: Way['needs']
  enter(page: Page, stand: Stand): Promise<void>
}

const way = (name: string) => WAYS.find((w) => w.name === name)!.go
const step: Way['go'] = way('a walkthrough in the search')

/** Every state that a way can start from. The empty state is entered first, whatever was there. */
export const STATES: readonly State[] = [
  { name: 'nothing', enter: async () => {} },
  { name: 'a part', enter: way('a click on a part') },
  { name: 'a line', needs: 'line', enter: way('a click on a line') },
  { name: 'a drawing', enter: way('a click on a drawing') },
  { name: 'a bundle', needs: 'far', enter: way('a bundle of the far view') },
  { name: 'a box', needs: 'box', enter: way('a click on a box') },
  { name: 'a step', enter: step },
  {
    name: 'the last step',
    enter: async (page, s) => {
      await step(page, s)
      for (let i = 1; i < s.walks[0]!.steps; i++) await key(page, 'ArrowRight')
    },
  },
  {
    name: 'a part, over a step',
    enter: async (page, s) => {
      await step(page, s)
      await click(page, part(s.a))
    },
  },
  {
    name: 'a drawing, over a step',
    enter: async (page, s) => {
      await step(page, s)
      await click(page, '[data-mark]')
    },
  },
  { name: 'the notes', enter: notes },
  {
    name: 'the notes, over a step',
    enter: async (page, s) => {
      await step(page, s)
      await notes(page)
    },
  },
  { name: 'an answer in the notes', enter: way('an answer in the notes') },
  { name: 'the Overview', enter: (page) => toView(page, 'Overview') },
  {
    name: 'the Overview, over a part',
    enter: async (page, s) => {
      await click(page, part(s.a))
      await toView(page, 'Overview')
    },
  },
  {
    name: 'the Overview, over a step',
    enter: async (page, s) => {
      await step(page, s)
      await toView(page, 'Overview')
    },
  },
  {
    name: 'the Overview, over a part over a step',
    enter: async (page, s) => {
      await step(page, s)
      await click(page, part(s.a))
      await toView(page, 'Overview')
    },
  },
  {
    name: 'the menu of the title, over a step',
    enter: async (page, s) => {
      await step(page, s)
      await click(page, 'header [aria-haspopup]')
    },
  },
  { name: 'the pen', enter: (page) => key(page, 'p') },
  {
    name: 'words in the note field, over a step',
    enter: async (page, s) => {
      await step(page, s)
      await key(page, 'c')
      await there(page, '[data-composer]:focus')
      await page.keyboard.type('Half')
    },
  },
]

/** What this board has: a line, and enough of parts and groups for the far view with a bundle in it. */
export async function haves(page: Page, stand: Stand): Promise<(needs: Way['needs']) => boolean> {
  await far(page)
  const bundles = (await page.locator('[data-unit]').count()) > 0
  const boxes = (await page.locator('[data-group-name]').count()) > 0
  return (needs) => needs === undefined || (needs === 'line' ? stand.line !== undefined : needs === 'box' ? boxes : bundles)
}

/** What must be on the map after a way, from what was there before it. */
export function after(leaves: Leaves, before: Lit): { thing: boolean; box: Lit['box'] } | undefined {
  const thing = before.things.length > 0
  const walk = before.box !== 'none'
  if (leaves === 'beside') return { thing: true, box: walk ? 'line' : 'none' }
  if (leaves === 'away') return { thing: true, box: 'none' }
  if (leaves === 'step') return { thing: false, box: 'whole' }
  if (leaves === 'all') return { thing: false, box: 'none' }
  if (leaves === 'clear') return { thing: false, box: walk ? 'whole' : 'none' }
  if (leaves === 'look') return { thing, box: before.box }
  return undefined
}
