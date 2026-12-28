/// <reference lib="dom" />
import { expect, type Locator, type Page } from '@playwright/test'
import { readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

const STEPS = 60

/** The focused element draws its ring: the gate of the build (scripts/lib/ringGate.ts) is part of every ring rule. */
export const RING_SHOWN = ':focus-visible:where([data-rings] *)'

/** Every example and fixture board that opens on a map: a board that is not valid opens on its problems instead. */
export const MAP_BOARDS = [
  ...readdirSync('src/examples')
    .filter((f) => f.endsWith('.board.json'))
    .map((f) => `src/examples/${f}`),
  ...readdirSync('e2e/fixtures')
    .filter((f) => f.endsWith('.board.json') && f !== 'many-errors.board.json')
    .map((f) => `e2e/fixtures/${f}`),
]

/** The boards of a long table: the ones that every run takes, or every board with `EVERY_PAIR=1`. */
export const boardsOfRun = (everyRun: readonly string[]) => (process.env.EVERY_PAIR ? MAP_BOARDS : everyRun)

/** A board in the title of a test: the name of its file. */
export const boardName = (file: string) => file.replace(/^.*\/|\.board\.json$/g, '')

/** The desktop windows the reading checks run at. */
export const DESKTOP_SIZES = [
  { width: 1440, height: 900 },
  { width: 1211, height: 800 },
]

/** The color that a token paints on this page, read from a probe, so it compares with a computed color or background. */
export const tokenColor = (page: Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('i')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const color = getComputedStyle(probe).color
    probe.remove()
    return color
  }, token)

/** The stand-in repository folder, as the e2e build writes it (see src/workspace/testFolder.ts). */
const FOLDER_KEY = 'anatomy:test-folder'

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

/** Waits for the view that the page opened on, and goes to the map when that was the Overview. */
export async function openedMap(page: Page) {
  if ((await openedView(page)) === 'map') return
  // The Overview page loads on its own script, a moment after the view is chosen.
  await expect(page.getByTestId('overview')).toBeVisible()
  await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
}

/** Writes records into the database of the page at an address, then loads it again, as a later visit does. */
async function visitAgain(page: Page, address: string, records: { store: 'boards' | 'meta'; key: string; value: unknown }[]) {
  await page.goto(address)
  // The page makes its database as it starts.
  await page.waitForFunction(async () => (await indexedDB.databases()).some((db) => db.name === 'anatomy' && db.version === 1))
  // The app may still be opening the board of the visit before, and then writes that board as the last one, over the record below.
  // A picture of the same address runs no script of the app, so nothing writes beside the test.
  await page.goto('/favicon.svg')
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
  await page.goto(address, { waitUntil: 'commit' })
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
  const card = page.locator('.react-flow__node-card').first()
  await expect(mapTab.or(page.getByRole('region', { name: 'Sidebar' })).first()).toBeVisible()
  await openedMap(page)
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
 * cards sit are all unchanged across the animation frames of a quiet window, and nothing on the map glides. A card that
 * lands has its new place written at once and is drawn on its way there, so the written place alone does not show rest.
 * Capped, so a map that never rests fails on the assertion that follows rather than hanging here.
 */
export function settleMap(page: Page, quietMs = 150, capMs = 2000) {
  return page.evaluate(
    async ([quiet, cap]) => {
      await document.fonts.ready
      const look = () => {
        const nodes = [...document.querySelectorAll<HTMLElement>('.react-flow__node')]
        return `${document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? ''}|${nodes.length}|${nodes.map((n) => n.style.transform).join(';')}`
      }
      const gliding = () =>
        (document.querySelector('.react-flow')?.getAnimations({ subtree: true }) ?? []).some(
          (a) => a instanceof CSSTransition && a.transitionProperty === 'transform',
        )
      await new Promise<void>((resolve) => {
        const start = performance.now()
        let last = look()
        let since = start
        const tick = (now: number) => {
          const seen = look()
          if (seen !== last || gliding()) {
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

/** The sidebar slides in, as a drawer or docked. Wait until it is at rest, so a measurement does not catch it moving. */
export async function drawerRested(page: Page) {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await page.waitForFunction(() => [...document.querySelectorAll('main aside')].every((panel) => panel.getAnimations().length === 0))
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
 * With `move`, also a card that has clear room at the place it is about to be dragged to, so the drop lands where it is let go.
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
        // A drop lands free: no part within the gap of another part, and its group area, grown around it, clear of the other areas.
        // The gaps are board units (PUSH_GAP 40, GROUP_GAP 24), so on screen they are as wide as the zoom makes them.
        const zoom = Number(/scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '')?.[1] ?? 1)
        const room = 40 * zoom + 4
        const grown = 24 * zoom + 4
        const areas = [...document.querySelectorAll<HTMLElement>('.react-flow__node-group-area')].map((a) => a.getBoundingClientRect())
        const mine = (a: DOMRect) => a.left < x && a.right > x && a.top < y && a.bottom > y
        const toGrown = {
          left: r.left + move.dx - grown,
          right: r.right + move.dx + grown,
          top: r.top + move.dy - grown,
          bottom: r.bottom + move.dy + grown,
        }
        const to = { left: r.left + move.dx - room, right: r.right + move.dx + room, top: r.top + move.dy - room, bottom: r.bottom + move.dy + room }
        const crowded = all.some((other) => {
          if (other === node) return false
          const o = other.getBoundingClientRect()
          return o.left < to.right && o.right > to.left && o.top < to.bottom && o.bottom > to.top
        })
        // The area of its group grows to hold it, so it must not reach another area, or a card outside every group.
        const own = areas.find(mine)
        let grownTo = toGrown
        if (own) {
          // The area grows around the card by the room it keeps around its cards now.
          const inside = all
            .map((c) => c.getBoundingClientRect())
            .filter((c) => c.left >= own.left && c.right <= own.right && c.top >= own.top && c.bottom <= own.bottom)
          const side = Math.min(...inside.map((c) => c.left - own.left), ...inside.map((c) => own.right - c.right))
          const top = Math.min(...inside.map((c) => c.top - own.top))
          const bottom = Math.min(...inside.map((c) => own.bottom - c.bottom))
          grownTo = {
            left: Math.min(own.left, r.left + move.dx - side),
            right: Math.max(own.right, r.right + move.dx + side),
            top: Math.min(own.top, r.top + move.dy - top),
            bottom: Math.max(own.bottom, r.bottom + move.dy + bottom),
          }
        }
        const within = (a: DOMRect, c: typeof grownTo) =>
          a.left < c.right + grown && a.right > c.left - grown && a.top < c.bottom + grown && a.bottom > c.top - grown
        const loose = all.filter((other) => {
          const o = other.getBoundingClientRect()
          return (
            other !== node &&
            !areas.some(
              (a) => a.left < o.left + o.width / 2 && a.right > o.left + o.width / 2 && a.top < o.top + o.height / 2 && a.bottom > o.top + o.height / 2,
            )
          )
        })
        const crossing = areas.some((a) => !mine(a) && within(a, grownTo)) || loose.some((other) => within(other.getBoundingClientRect(), grownTo))
        // The whole card lands in view: a drop keeps the part of it that fits there on screen.
        const outside =
          r.left + move.dx < map.left + 16 || r.right + move.dx > map.right - 16 || r.top + move.dy < map.top + 16 || r.bottom + move.dy > map.bottom - 16
        if (
          outside ||
          crowded ||
          crossing ||
          x + move.dx > map.right - 120 ||
          y + move.dy > map.bottom - 120 ||
          x + move.dx < map.left + 20 ||
          y + move.dy < map.top + 20
        )
          continue
      }
      const hit = document.elementFromPoint(x, y)
      if (hit && node.contains(hit)) return { id: node.dataset.id ?? '', x, y }
    }
    return undefined
  }, move)
  if (!spot) throw new Error('no card can be grabbed on this board')
  return spot
}

/**
 * One event of a two-finger swipe over a place of the window, as a trackpad sends it: a small delta whose `wheelDeltaY` is three
 * times it. Playwright's own wheel says it is a mouse notch.
 */
export async function swipe(page: Page, at: { x: number; y: number }, deltaX: number, deltaY: number) {
  await page.evaluate(
    ({ x, y, deltaX, deltaY }) => {
      const event = new WheelEvent('wheel', { clientX: x, clientY: y, deltaX, deltaY, bubbles: true, cancelable: true })
      Object.defineProperty(event, 'wheelDeltaY', { value: -3 * deltaY })
      document.elementFromPoint(x, y)!.dispatchEvent(event)
    },
    { ...at, deltaX, deltaY },
  )
}

/** Moves the map by a drag with the middle button, which pans from anywhere: the board follows the pointer by `dx` and `dy`. */
export async function dragMap(page: Page, dx: number, dy: number) {
  // Near the top left of the map, or further down where the walkthrough bar stands over that.
  const { x, y } = await page.locator('.react-flow').evaluate((map) => {
    const box = map.getBoundingClientRect()
    const at = [80, box.height / 2, box.height - 160].map((down) => ({ x: box.x + 80, y: box.y + down }))
    return at.find((p) => map.contains(document.elementFromPoint(p.x, p.y)))!
  })
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(x + dx, y + dy, { steps: 4 })
  await page.mouse.up({ button: 'middle' })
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
 * Opens a part the way a person does: the command menu, typing the name of the part, then Zoom to selection. The map
 * comes back with the part selected, the camera on it and the sidebar on it.
 */
export async function pickPart(page: Page, id: string) {
  if ((await page.getByTestId('overview').count()) > 0) await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Map' }).click()
  const label = (await page.locator(`.react-flow__node-card[data-id="${id}"] [class*="label"]`).first().textContent())!.trim()
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill(label)
  const options = menu.getByRole('option')
  const exact = options.filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
  await ((await exact.count()) > 0 ? exact : options.filter({ hasText: new RegExp(`^${label}`) })).first().click()
  await expect(menu).toBeHidden()
  await expect(
    page.locator(`.react-flow__node-card[data-id="${id}"] [data-selected], .react-flow__node-card[data-id="${id}"][data-selected]`).first(),
  ).toBeAttached()
  await page.keyboard.press('Shift+2')
  await drawerRested(page)
  await settleMap(page)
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

/** Send, at the foot of the page of the notes. It is there while something is not sent. */
export const sendButton = (page: Page) => page.getByTestId('inspector').getByRole('button', { name: /^Send \d+ to agent$/ })

/** Every card on the map, with its box on screen. */
export const cards = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.react-flow__node-card')].map((n) => {
      const r = n.getBoundingClientRect()
      return { id: n.dataset.id ?? '', x: r.x, y: r.y, width: r.width, height: r.height }
    }),
  )

/** Draws a circle in a box with the pen, which makes it clean, and takes Select again. */
export async function drawCircle(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const [rx, ry] = [(to.x - from.x) / 2, (to.y - from.y) / 2]
  const at = (i: number) => [from.x + rx - Math.cos((i / 36) * Math.PI * 2) * rx, from.y + ry - Math.sin((i / 36) * Math.PI * 2) * ry] as const
  const before = await page.locator('[data-mark]').count()
  await page.keyboard.press('p')
  await page.mouse.move(...at(0))
  await page.mouse.down()
  for (let i = 1; i <= 36; i++) await page.mouse.move(...at(i))
  await page.mouse.up()
  await expect(page.locator('[data-mark]')).toHaveCount(before + 1)
  await expect(page.locator('[data-mark]').last()).toHaveAccessibleName('Circle')
  await page.keyboard.press('v')
}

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

/** The Start button of a walkthrough in the list of the sidebar: picks its row first when the row is closed. No title is the first row. */
export async function walkStart(scope: Page | Locator, title?: string): Promise<Locator> {
  const escaped = title?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const row = scope.locator('button[data-row^="walk:"]', { hasText: new RegExp(`^${escaped ?? ''}`) }).first()
  if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click()
  return row.locator('..').getByRole('button', { name: /^Start / })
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

/** Zooms all the way out, which frames the whole board as Fit does and leaves what is chosen, or the step that plays, as it is. */
export async function zoomOut(page: Page) {
  // One press for every zoom step there is, and presses at the lowest zoom do nothing.
  for (let i = 0; i < 12; i++) await page.keyboard.press('-')
  await settleMap(page, 250, 3000)
}

/**
 * The rows of a list, found by what a row is and not by a class name: an element that is its own stacking context, has a
 * `::before` (the fill) and is a box of a list with the hand of a target (not the surface around an open row). Each is marked `data-t-row` so the
 * test can address it, and the count is returned. Hidden rows (no height) are left out.
 */
export function tagRows(scope: Locator): Promise<number> {
  return scope.evaluate((root) => {
    let n = 0
    root.querySelectorAll('[data-t-row]').forEach((el) => el.removeAttribute('data-t-row'))
    for (const el of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
      const style = getComputedStyle(el)
      // A row is the pointer's hand; the surface of an open row (an `li` around it) is not.
      if (style.isolation !== 'isolate' || style.position !== 'relative' || style.cursor !== 'pointer') continue
      const before = getComputedStyle(el, '::before')
      if (before.content === 'none' || before.position !== 'absolute') continue
      const box = el.getBoundingClientRect()
      if (box.height === 0 || box.width === 0) continue
      el.setAttribute('data-t-row', String(n++))
    }
    return n
  })
}

/** Where the mouse goes to point at a row: the middle of its box, kept inside the part of it that is in view. */
export async function pointAt(page: Page, row: Locator) {
  await row.scrollIntoViewIfNeeded()
  const box = (await row.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 2 })
}

/** The button in the bar that shows the notes in the panel and takes it away again. */
export const notesButton = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Notes/ })

/** Shows the notes in the panel, from the bar. */
export async function showNotes(page: Page) {
  const button = notesButton(page)
  if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click()
  await expect(button).toHaveAttribute('aria-pressed', 'true')
  // The page loads on its first opening, so its title is what says it is there.
  await expect(page.getByTestId('inspector').getByRole('heading', { level: 2, name: 'Notes', exact: true })).toBeVisible()
  await viewArrived(page)
}

/** A change of view in the panel has ended: nothing in it is still arriving, and no picture of the old view is left. */
export function viewArrived(page: Page) {
  return page.waitForFunction(() => {
    const aside = document.querySelector('aside[data-testid="inspector"]')
    return !!aside && aside.getAnimations({ subtree: true }).length === 0 && aside.querySelectorAll('[class*="ghosts"] > *').length === 0
  })
}

/** What the map has written for the lines and words that follow the pointer. A style element has no text for the reader, so it is read here. */
export const pointerRules = (page: Page) =>
  page
    .locator('[data-hover-scope] > style')
    .first()
    .evaluate((el) => el.textContent ?? '')

/** Zooms out until the map is in the far view, or as far as the camera goes. Returns whether it got there. */
export async function toFar(page: Page): Promise<boolean> {
  const map = page.locator('[data-detail]')
  const out = page.getByRole('button', { name: 'Zoom out' })
  for (let i = 0; i < 10 && (await map.getAttribute('data-detail')) !== 'far'; i++) {
    if (!(await out.isVisible()) || !(await out.isEnabled())) break
    await out.click()
    await settleMap(page)
  }
  if ((await map.getAttribute('data-detail')) !== 'far') return false
  // Let the zoom settle and the names find their places at its scale.
  await settleMap(page)
  return true
}

/** A short press of Space. Both events carry one time, so a loaded runner does not turn the press into the hand. */
export async function pressSpace(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  const key = { code: 'Space', key: ' ', windowsVirtualKeyCode: 32, timestamp: Date.now() / 1000 }
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  await cdp.detach()
}

/** Where every card, bundle and drawing stands on the screen. `without` leaves out one drawing, such as one just made. */
export const places = (page: Page, without = '') =>
  page.evaluate(
    (left) =>
      [...document.querySelectorAll('.react-flow__node-card, [data-unit] button, [data-mark]')]
        .filter((el) => el.getAttribute('data-mark') !== left)
        .map((el) => {
          const r = el.getBoundingClientRect()
          return [r.x, r.y, r.width, r.height]
        }),
    without,
  )

export type Places = Awaited<ReturnType<typeof places>>

/** Every box moved by the same step: by `x` sideways, and not up, down or larger. */
export function expectShifted(from: Places, to: Places, x: number, what: string) {
  expect(to.length, what).toBe(from.length)
  const off = to.map((box, i) => Math.max(...box.map((v, side) => Math.abs(v - from[i]![side]! - (side === 0 ? x : 0)))))
  expect(Math.max(...off), what).toBeLessThanOrEqual(1)
}

/** The room around the board on each side of the free part of the map, and how far the highest tool bar reaches up. */
const gaps = (page: Page) =>
  page.evaluate(() => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    const drawer = document.querySelector('aside[data-drawer][data-open]')?.getBoundingClientRect()
    const notice = document.querySelector('[data-notices] > *')?.getBoundingClientRect()
    const far = document.querySelector('[data-hover-scope][data-far]') !== null
    // In the far view the lines run around the outside of the blocks, and are part of the board.
    const boxes = [...document.querySelectorAll(far ? '.react-flow__node, [data-mark], [data-unit] path[data-hit]' : '.react-flow__node, [data-mark]')].map(
      (el) => el.getBoundingClientRect(),
    )
    const bars = [...document.querySelectorAll('.react-flow [role="toolbar"]')].filter((b) => !b.closest('.react-flow__viewport'))
    const top = notice && notice.height > 0 && notice.bottom > map.top ? notice.bottom + 8 : map.top
    return {
      left: Math.min(...boxes.map((b) => b.left)) - map.left,
      right: (drawer?.left ?? map.right) - Math.max(...boxes.map((b) => b.right)),
      top: Math.min(...boxes.map((b) => b.top)) - top,
      bottom: map.bottom - Math.max(...boxes.map((b) => b.bottom)),
      tools: map.bottom - Math.min(...bars.map((b) => b.getBoundingClientRect().top)),
    }
  })

/** A tool bar keeps 8px, and 18px more so that a toast covers 20px of the board at most. */
const TOOLS_CLEAR = 8 + 18

/** `uneven` leaves the two sides out: the lines of the far view can lie unevenly around the blocks. */
export async function expectMiddle(page: Page, when: string, uneven = false) {
  await settleMap(page)
  await expect
    .poll(
      async () => {
        const g = await gaps(page)
        const sides = uneven || Math.abs(g.left - g.right) <= 2
        // Equal above and below, or as low as the lifted tool bar lets it come.
        const ends = Math.abs(g.top - g.bottom) <= 2 || (g.top < g.bottom && Math.abs(g.bottom - g.tools - TOOLS_CLEAR) <= 2)
        return sides && ends && g.bottom >= g.tools + 8 ? 'in the middle' : JSON.stringify(g)
      },
      { message: when },
    )
    .toBe('in the middle')
}
