/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

const STEPS = 60

/** The stand-in repository folder, as the e2e build writes it (see src/workspace/testFolder.ts). */
const FOLDER_KEY = 'anatomy:test-folder'

/**
 * Makes the page open in a theme, the way a user's choice in Settings does: the choice is stored, and the system is set to the same theme.
 * With nothing stored the page opens in dark whatever the system is, so a test of the light theme has to choose it.
 * A choice made on the page and kept across a reload is not overwritten.
 */
export async function chooseTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme })
  await page.addInitScript((value) => {
    if (localStorage.getItem('anatomy:theme') === null) localStorage.setItem('anatomy:theme', value)
  }, theme)
}

export interface FolderFile {
  revision: number
  components: { id: string; label: string; summary: string; position?: unknown }[]
  relationships: { id: string; from: string; to: string; label: string }[]
  responses?: unknown
  [key: string]: unknown
}

/** Loads the page on the stand-in folder with this text as its `board.json`, whatever it holds. */
export async function standInFolder(page: Page, text: string, name = 'project') {
  await page.addInitScript(
    ([key, folder, body]) => {
      if (localStorage.getItem(key) === null)
        localStorage.setItem(key, JSON.stringify({ name: folder, files: { 'board.json': { text: body, lastModified: 1 } }, remembered: false }))
    },
    [FOLDER_KEY, name, text] as const,
  )
  await page.goto('/')
}

/** Loads the page on the stand-in folder with `board.json` set to the given board file, as the command opens a project. */
export async function openStandInFolder(page: Page, file: string): Promise<FolderFile> {
  const text = await readFile(file, 'utf8')
  await standInFolder(page, text)
  await restOnMap(page)
  return JSON.parse(text) as FolderFile
}

/** The text of a file in the stand-in folder, as the agent left it. */
export const standInFileText = (page: Page, name: string) =>
  page.evaluate(([key, file]) => (JSON.parse(localStorage.getItem(key) ?? '{}') as { files: Record<string, { text: string }> }).files[file]?.text, [
    FOLDER_KEY,
    name,
  ] as const)

/** The layer the app has saved in the stand-in folder, or undefined before the first save. */
export const storedLayer = (page: Page) =>
  page.evaluate((key) => {
    const files = (JSON.parse(localStorage.getItem(key) ?? '{}') as { files: Record<string, { text: string }> }).files
    return files['layer.json'] ? (JSON.parse(files['layer.json'].text) as { positions: Record<string, { x: number; y: number }> }) : undefined
  }, FOLDER_KEY)

/** Writes a file into the stand-in folder, as the agent would. */
export const writeStandInFile = (page: Page, name: string, text: string) =>
  page.evaluate(
    ([key, file, body]) => {
      const stored = JSON.parse(localStorage.getItem(key) ?? '{}') as { files: Record<string, { text: string; lastModified: number }> }
      stored.files[file] = { text: body, lastModified: Date.now() }
      localStorage.setItem(key, JSON.stringify(stored))
    },
    [FOLDER_KEY, name, text] as const,
  )

export interface Spot {
  id: string
  x: number
  y: number
}

/** Waits for the map's first frame, then for the Map tab to match the view it chose, and says which view that was. */
export async function openedView(page: Page): Promise<'map' | 'overview'> {
  const map = page.locator('.react-flow')
  // The map's script loads on its own, so the first frame can be a while on a slow machine.
  await expect(map).toHaveAttribute('data-opened', /^(map|overview)$/, { timeout: 30_000 })
  const opened = (await map.getAttribute('data-opened')) as 'map' | 'overview'
  const mapPlace = page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' })
  if (opened === 'map') await expect(mapPlace).toHaveAttribute('aria-current', 'page')
  else await expect(mapPlace).not.toHaveAttribute('aria-current', /.+/)
  return opened
}

/** Writes records into the database of the page at an address, then loads it again, as a later visit does. */
async function visitAgain(page: Page, address: string, records: { store: 'boards' | 'meta'; key: string; value: unknown }[]) {
  await page.goto(address)
  // The page makes its database as it starts.
  await page.waitForFunction(async () => (await indexedDB.databases()).some((db) => db.name === 'anatomy' && db.version === 1))
  await page.evaluate(async (rows) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('anatomy')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const write = db.transaction(['boards', 'meta'], 'readwrite')
      for (const { store, key, value } of rows) write.objectStore(store).put(value, key)
      write.oncomplete = () => resolve()
      write.onerror = () => reject(write.error)
    })
    db.close()
  }, records)
  // A query before the page's scripts run puts Playwright's event listeners on the window ahead of the app's, as on a page that a
  // test has already used. The map hint goes on the first pointer press, and a click on its close button is otherwise read as intercepted.
  await page.reload({ waitUntil: 'commit' })
  await page.locator('html').waitFor({ state: 'attached' })
}

/**
 * Loads the page with a board that this browser keeps and had open last, with whatever notes it keeps for it. An example is kept
 * the same way, so this is the page without a project folder.
 */
export async function openKept(page: Page, text: string) {
  const board = JSON.parse(text) as { id: string }
  await visitAgain(page, '/', [
    { store: 'boards', key: board.id, value: { board, savedAt: new Date().toISOString() } },
    { store: 'meta', key: 'lastOpened', value: { mode: 'file', boardId: board.id } },
  ])
}

/** Loads a page served with the bridge on a project folder that the browser remembers from its last visit. */
export async function openRemembered(page: Page, path: string) {
  await visitAgain(page, '/', [
    { store: 'meta', key: 'folder', value: { bridgePath: path } },
    { store: 'meta', key: 'lastOpened', value: { mode: 'folder' } },
  ])
}

/** Waits for the board that is opening, goes to the Map tab if another view chose itself, and waits for the map to stand still. */
async function restOnMap(page: Page) {
  // A board whose view the reader chose before opens on that view, decided at the map's first fit.
  const mapTab = page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' })
  const overview = page.getByTestId('overview')
  const card = page.locator('.react-flow__node-card').first()
  await expect(mapTab.or(page.getByRole('region', { name: 'Sidebar' })).first()).toBeVisible()
  // The first frame says which view it chose, and the tab follows it.
  const opened = await openedView(page)
  // The Overview page loads on its own script, a moment after the view is chosen, so the tab in front says which
  // way the opening went before the page's content is there.
  if (opened === 'overview') {
    await expect(overview).toBeVisible()
    await mapTab.click()
  }
  await expect(card).toBeVisible()
  // Let the first fit and the first save settle. Until the reader first touches it, the opening view follows the layout
  // as the fonts load and the map is built again with its labels measured in them, so wait for the fonts and then for the
  // view to stand still.
  await settleMap(page)
}

export async function open(page: Page, file: string) {
  await openKept(page, await readFile(file, 'utf8'))
  await restOnMap(page)
}

/**
 * Waits for the fonts, then until the map has stopped moving: the viewport transform, the number of cards, and where the
 * cards sit are all unchanged across the animation frames of a quiet window. Capped, so a map that never rests fails
 * on the assertion that follows rather than hanging here.
 */
export function settleMap(page: Page, quietMs = 150, capMs = 2000) {
  return page.evaluate(
    async ([quiet, cap]) => {
      await document.fonts.ready
      const look = () => {
        const nodes = [...document.querySelectorAll<HTMLElement>('.react-flow__node')]
        return `${document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? ''}|${nodes.length}|${nodes.map((n) => n.style.transform).join(';')}`
      }
      await new Promise<void>((resolve) => {
        const start = performance.now()
        let last = look()
        let since = start
        const tick = (now: number) => {
          const seen = look()
          if (seen !== last) {
            last = seen
            since = now
          }
          if (now - since >= quiet || now - start >= cap) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      })
    },
    [quietMs, capMs] as const,
  )
}

/** At mid width the sidebar is a drawer that slides in. Wait until it is at rest, so a measurement does not catch it moving. */
export async function drawerRested(page: Page) {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await page.waitForFunction(() => {
    const drawer = document.querySelector('aside[data-drawer]')
    return !drawer || drawer.getAnimations().length === 0
  })
}

/** Shows the sidebar when a window is narrow enough that it starts closed as a drawer. A docked sidebar is already shown. */
export async function showSidebar(page: Page) {
  const toggle = page.getByRole('button', { name: /^(Show|Hide) sidebar$/ })
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click()
  await expect(page.getByRole('complementary', { name: 'Sidebar' })).toBeVisible()
  await drawerRested(page)
}

/**
 * A card whose middle is not covered by a label or another card, so a press there grabs it.
 * With `move`, also a card that has clear room at the place it is about to be dragged to, so the drop is not pushed aside.
 */
export async function grabbable(page: Page, move?: { dx: number; dy: number }): Promise<Spot> {
  const spot = await page.evaluate((move) => {
    const map = document.querySelector('.react-flow')?.getBoundingClientRect()
    const all = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')]
    for (const node of all) {
      const r = node.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      if (!map || x < map.left + 20 || x > map.right - 120 || y < map.top + 20 || y > map.bottom - 120) continue
      if (move) {
        const room = 14
        const to = { left: r.left + move.dx - room, right: r.right + move.dx + room, top: r.top + move.dy - room, bottom: r.bottom + move.dy + room }
        const crowded = all.some((other) => {
          if (other === node) return false
          const o = other.getBoundingClientRect()
          return o.left < to.right && o.right > to.left && o.top < to.bottom && o.bottom > to.top
        })
        if (crowded || x + move.dx > map.right - 120 || y + move.dy > map.bottom - 120 || x + move.dx < map.left + 20 || y + move.dy < map.top + 20) continue
      }
      const hit = document.elementFromPoint(x, y)
      if (hit && node.contains(hit)) return { id: node.dataset.id ?? '', x, y }
    }
    return undefined
  }, move)
  if (!spot) throw new Error('no card can be grabbed on this board')
  return spot
}

export async function nextFrame(page: Page) {
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))
}

export async function startFrameLog(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean }
    w.__frames = []
    w.__stop = false
    let last = performance.now()
    const tick = (now: number) => {
      w.__frames.push(now - last)
      last = now
      if (!w.__stop) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
}

export async function stopFrameLog(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean }
    w.__stop = true
    return w.__frames.slice(1)
  })
}

export async function drag(page: Page, from: Spot, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= STEPS; i++) {
    await page.mouse.move(from.x + (dx * i) / STEPS, from.y + (dy * i) / STEPS)
    await nextFrame(page)
  }
  await page.mouse.up()
}

export const cardCenter = (page: Page, id: string) =>
  page.evaluate((cardId) => {
    const r = document.querySelector(`.react-flow__node-card[data-id="${cardId}"]`)?.getBoundingClientRect()
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : undefined
  }, id)

export const cardTransform = (page: Page, id: string) =>
  page.evaluate((cardId) => document.querySelector<HTMLElement>(`.react-flow__node-card[data-id="${cardId}"]`)?.style.transform ?? '', id)

export const viewport = (page: Page) => page.evaluate(() => document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '')

/**
 * Opens a part the way a person does: the Overview tab, then a double click on the part's row, which a single click
 * only selects. The map comes back with the part selected and the sidebar on it.
 */
export async function pickPart(page: Page, id: string) {
  const overview = page.getByTestId('overview')
  if ((await overview.count()) === 0) await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
  await overview.locator(`[data-row="part:${id}"]`).dblclick()
  await expect(overview).toHaveCount(0)
  await drawerRested(page)
}

/** Opens a connection from the command menu, where its row is titled by the connection and the two parts it joins
 * sit at the right. Typing either finds it. */
export async function pickConnection(page: Page, label: string) {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill(label)
  await menu
    .getByRole('option', { name: new RegExp(`^${label}`) })
    .first()
    .click()
  await expect(menu).toBeHidden()
}

export interface Pair {
  from: { id: string; x: number; y: number }
  to: { id: string; x: number; y: number }
}

/** A card with a reachable handle, and a different card whose middle is not covered by anything else. */
export async function linkPair(page: Page): Promise<Pair> {
  const pair = await page.evaluate(() => {
    const map = document.querySelector('.react-flow')?.getBoundingClientRect()
    if (!map) return undefined
    const inside = (x: number, y: number) => x > map.left + 20 && x < map.right - 120 && y > map.top + 20 && y < map.bottom - 120
    const cards = [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')]
    const middles = cards.flatMap((node) => {
      const r = node.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      const hit = document.elementFromPoint(x, y)
      return inside(x, y) && hit && node.contains(hit) ? [{ node, id: node.dataset.id ?? '', x, y }] : []
    })
    for (const from of middles) {
      // A dot sits half outside its card, so only part of it takes the press. Find a point that does.
      for (const handle of from.node.querySelectorAll<HTMLElement>('.react-flow__handle.source')) {
        const h = handle.getBoundingClientRect()
        for (const fx of [0.15, 0.5, 0.85]) {
          for (const fy of [0.15, 0.5, 0.85]) {
            const hx = h.left + h.width * fx
            const hy = h.top + h.height * fy
            const top = document.elementFromPoint(hx, hy)
            const to = middles.find((m) => m.id !== from.id)
            if (to && inside(hx, hy) && top && handle.contains(top)) {
              return { from: { id: from.id, x: hx, y: hy }, to: { id: to.id, x: to.x, y: to.y } }
            }
          }
        }
      }
    }
    return undefined
  })
  if (!pair) throw new Error('no pair of cards can be linked on this board')
  return pair
}

/** Resolves once the element's box and scroll position have stayed the same for a quiet window of frames. */
export const quiet = (target: Locator, quietMs = 150, capMs = 2000) =>
  target.evaluate(
    (el, [window, cap]) =>
      new Promise<void>((resolve) => {
        const look = () => {
          const r = el.getBoundingClientRect()
          return `${r.top}|${r.height}|${el.scrollTop}|${el.scrollHeight}`
        }
        const start = performance.now()
        let last = look()
        let since = start
        const tick = (now: number) => {
          const seen = look()
          if (seen !== last) {
            last = seen
            since = now
          }
          if (now - since >= window! || now - start >= cap!) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
    [quietMs, capMs] as const,
  )

/** The map's zoom now, or NaN when the viewport has no scale. */
export const zoomOf = async (page: Page) => Number.parseFloat(/scale\(([\d.]+)\)/.exec(await viewport(page))?.[1] ?? 'NaN')

/** The map's zoom now, or 0 when the viewport has no scale. */
export const zoomOrZero = async (page: Page) => {
  const match = /scale\(([\d.]+)\)/.exec(await viewport(page))
  return match ? Number(match[1]) : 0
}

/** The Send to agent button in the top bar. */
export const sendButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })

/** Every card on the map, with its box on screen. */
export const cards = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((n) => {
      const r = n.getBoundingClientRect()
      return { id: n.dataset.id ?? '', x: r.x, y: r.y, width: r.width, height: r.height }
    }),
  )

export async function dragLine(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 12) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps })
  await page.mouse.up()
}

export interface RawBoard {
  components: { id: string }[]
  relationships: { id: string; from: string; to: string }[]
  scenarios: { id: string; title: string; steps: { caption: string; highlight: string[] }[] }[]
}
export const raw = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as RawBoard

/** The parts a step is about: what it names, and both ends of every line it follows. */
export function focusOf(board: RawBoard, highlight: readonly string[]): string[] {
  const ids = new Set<string>()
  for (const id of highlight) {
    ids.add(id)
    const r = board.relationships.find((x) => x.id === id)
    if (r) {
      ids.add(r.from)
      ids.add(r.to)
    }
  }
  return [...ids].filter((id) => board.components.some((c) => c.id === id))
}

/** Starts a walkthrough with the keyboard: the command menu, then Enter. */
export async function play(page: Page, title: string): Promise<Locator> {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill(`Play ${title}`)
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  const bar = page.getByRole('region', { name: `Walkthrough: ${title}` })
  await expect(bar).toBeVisible()
  return bar
}

/** Everything the page asks for, and everything it complains about, from the first request on. */
export function watch(page: Page) {
  const requests: string[] = []
  const failed: string[] = []
  const errors: string[] = []
  page.on('request', (r) => requests.push(r.url()))
  page.on('response', (r) => {
    if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`)
  })
  page.on('requestfailed', (r) => failed.push(`failed ${r.url()}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  return { requests, failed, errors }
}

/** The camera has stopped and no transition is running, so the map and the labels are at rest. */
export async function settle(page: Page) {
  let last = ''
  await expect
    .poll(async () => {
      const now = await viewport(page)
      const idle = await page.evaluate(() => document.getAnimations().length === 0)
      const still = now === last
      last = now
      return idle && still
    })
    .toBe(true)
}

/** The reader fits the whole board, as during a walkthrough, whose steps never leave the map in the far view. */
export async function fitBoard(page: Page) {
  await page.getByRole('button', { name: 'Fit board' }).click()
  await settleMap(page, 250, 3000)
}
