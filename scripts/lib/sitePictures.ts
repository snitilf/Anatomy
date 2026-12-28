/// <reference lib="dom" />
// The pictures of the website (site/), taken from the real app by `npm run shots -- --site`.
// The map pictures hold the map alone on a clear ground, so the page draws its own dot grid under them. All of them are framed
// by one rectangle of the board, so the picture of a walkthrough step lies exactly on the picture of the map.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, BrowserContext, CDPSession, Page } from '@playwright/test'
import { ticketStore } from '../release/tickets.mjs'

const EXAMPLE = /^How Claude Code works$/
const WALKTHROUGH = 'Fix a failing test'
/** The part that the pen circles, and the part whose top left corner the question mark stands beside. */
const MARKED = 'model'
/** The group whose top edge the page lines its Play bar up with. */
const FIRST_GROUP = 'group:knowledge'
const HINT_KEY = 'anatomy:map-hint-seen'
/** The room around the outermost boxes, in board units. */
const MARGIN = 4
/** How much of a card that is not part of a step the pictures keep, so that its words stay at 4.5 to 1. The app keeps less. */
const FADED_CARD = 0.7
/** How much of a line that is not part of a step the pictures keep: `--fade-line` of the app. */
const FADED_LINE = 0.54
const CONTRAST = 4.5

/** The zoom the app draws the map at for each layout of the page, and the widths of the files. */
const NARROW_ZOOM = 0.85
const WIDE_ZOOM = 1.25

/** A window that holds the whole map at the larger zoom, beside the side panel. */
const WIDE_WINDOW = { width: 2000, height: 1300 }
/** A smaller one for the smaller zoom: the app zooms out no further than the whole map in its window. */
const NARROW_WINDOW = { width: 1400, height: 900 }

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** What `frame.json` holds: the size of the map in the pictures, and where each card is in it, as left, top, width, height. */
interface Frame {
  width: number
  height: number
  parts: Record<string, [number, number, number, number]>
}

interface Camera {
  left: number
  top: number
  width: number
  height: number
  zoom: number
  tx: number
  ty: number
}

/** The board of the two smaller pictures, a made-up project, with a note and the answer to it. */
const STORY = {
  folder: 'refund-app',
  board: 'e2e/fixtures/refund-approval.board.json',
  part: 'manager-approval',
  note: 'Ask for a reason when the manager rejects.',
  summary: 'The manager approves one specific version of the proposed payout, or rejects it and says why.',
  answer: 'Done. The card now says that a rejection needs a reason.',
}

async function newContext(browser: Browser, baseURL: string, viewport: { width: number; height: number }, outside: string[]): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL, viewport, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'reduce' })
  await context.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => {
      outside.push(route.request().url())
      return route.abort()
    },
  )
  await context.addInitScript((key) => {
    window.localStorage.setItem(key, '1')
    // The app draws its text in Inter and names Ctrl, as on Linux and Windows, whatever machine runs this.
    Object.defineProperty(navigator, 'platform', { get: () => 'Linux x86_64' })
  }, HINT_KEY)
  return context
}

/** Lets the camera, the fonts, and the lines come to rest, with the pointer off the map and no focus ring in the picture. */
async function rest(page: Page) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const size = page.viewportSize() as { width: number; height: number }
  await page.mouse.move(size.width - 2, size.height - 2)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(600)
}

const camera = (page: Page): Promise<Camera> =>
  page.evaluate(() => {
    const pane = (document.querySelector('.react-flow') as Element).getBoundingClientRect()
    const matrix = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport') as Element).transform)
    return { left: pane.left, top: pane.top, width: pane.width, height: pane.height, zoom: matrix.a, tx: matrix.e, ty: matrix.f }
  })

/** Where a point of the board is in the window. */
const onScreen = (at: Camera, x: number, y: number) => ({ x: at.left + at.tx + x * at.zoom, y: at.top + at.ty + y * at.zoom })

/** The rectangle of each element, in board units. */
async function boardRects(page: Page, selector: string): Promise<(Rect & { id: string })[]> {
  const at = await camera(page)
  const found = await page.locator(selector).evaluateAll((elements) =>
    elements.map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.getAttribute('data-id') ?? '', x: r.x, y: r.y, width: r.width, height: r.height }
    }),
  )
  return found.map((r) => ({
    id: r.id,
    x: (r.x - at.left - at.tx) / at.zoom,
    y: (r.y - at.top - at.ty) / at.zoom,
    width: r.width / at.zoom,
    height: r.height / at.zoom,
  }))
}

/** Zooms about the middle of the map with one wheel, as a pinch on a trackpad does, then drags the map until `view` is in the middle of it. */
async function frame(page: Page, view: Rect, zoom: number) {
  let at = await camera(page)
  await page.mouse.move(at.left + at.width / 2, at.top + at.height / 2)
  await page.keyboard.down('Control')
  // One event zooms by a limited step, so it takes a few. A wheel delta of 500 is one doubling.
  for (let i = 0; i < 30; i++) {
    const left = Math.log2(zoom / (await camera(page)).zoom)
    if (Math.abs(left) < 0.0005) break
    await page.mouse.wheel(0, -500 * left)
    await page.waitForTimeout(120)
  }
  await page.keyboard.up('Control')
  for (let i = 0; i < 4; i++) {
    at = await camera(page)
    const now = onScreen(at, view.x, view.y)
    const dx = at.left + (at.width - view.width * at.zoom) / 2 - now.x
    const dy = at.top + (at.height - view.height * at.zoom) / 2 - now.y
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) break
    // A drag of the empty map, from a corner of it that no card is under.
    const from = await page.evaluate(
      ([left, top, right, bottom]) => {
        for (let y = top + 90; y < bottom - 120; y += 40)
          for (const x of [left + 30, right - 30]) if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y }
        return undefined
      },
      [at.left, at.top, at.left + at.width, at.top + at.height] as const,
    )
    if (!from) throw new Error('there is no empty place to drag the map by')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(200)
  }
  at = await camera(page)
  const corner = onScreen(at, view.x, view.y)
  const inside =
    corner.x >= at.left && corner.y >= at.top && corner.x + view.width * at.zoom <= at.left + at.width && corner.y + view.height * at.zoom <= at.top + at.height
  if (!inside || Math.abs(at.zoom - zoom) > 0.005) throw new Error(`the map was not framed at a zoom of ${zoom}`)
}

/** A smooth line through the points, as a hand draws it: a Catmull-Rom curve, sampled. */
function smooth(points: readonly (readonly [number, number])[], steps: number): [number, number][] {
  const at = (i: number) => points[Math.max(0, Math.min(points.length - 1, i))] as readonly [number, number]
  const out: [number, number][] = []
  for (let i = 0; i < points.length - 1; i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const value = (k: 0 | 1) =>
        0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t)
      out.push([value(0), value(1)])
    }
  }
  out.push([...at(points.length - 1)])
  return out
}

/** One press of the pen along a line of board points. */
async function stroke(page: Page, line: readonly (readonly [number, number])[]) {
  const at = await camera(page)
  const points = line.map(([x, y]) => onScreen(at, x, y))
  const first = points[0] as { x: number; y: number }
  await page.mouse.move(first.x, first.y)
  await page.mouse.down()
  for (const p of points.slice(1)) await page.mouse.move(p.x, p.y)
  await page.mouse.up()
  await page.waitForTimeout(150)
}

/** A circle around the model and a question mark beside it, drawn with the pen of the app. The app makes a clean oval of the circle. */
async function markUp(page: Page) {
  const card = (await boardRects(page, `.react-flow__node[data-id="${MARKED}"]`))[0]
  if (!card) throw new Error(`there is no card ${MARKED}`)
  const middle = { x: card.x + card.width / 2, y: card.y + card.height / 2 }
  const oval = Array.from({ length: 73 }, (_, i): [number, number] => {
    const angle = -Math.PI / 2 + (i / 72) * Math.PI * 2
    return [middle.x + (card.width / 2 + 12) * Math.cos(angle), middle.y + (card.height / 2 + 14) * Math.sin(angle)]
  })
  const beside = (x: number, y: number): [number, number] => [card.x + x, card.y + y]
  const hook = [
    beside(-59, -17),
    beside(-55, -27),
    beside(-47, -31),
    beside(-37, -29),
    beside(-33, -21),
    beside(-37, -13),
    beside(-42, -5),
    beside(-44, 2),
    beside(-45, 9),
  ]
  await page.keyboard.press('p')
  await stroke(page, oval)
  await stroke(page, smooth(hook, 6))
  await stroke(page, [beside(-46, 21), beside(-45, 22), beside(-43, 22)])
  await page.keyboard.press('v')
  await page.keyboard.press('Escape')
}

/** Everything but the map goes, and the map's own ground with it, so only what is drawn on the map is left, on a clear ground. */
const MAP_ALONE = `
  html[data-site-shot], html[data-site-shot] body { background: transparent !important; }
  html[data-site-shot] body { visibility: hidden; }
  html[data-site-shot] .react-flow__viewport { visibility: visible; }
  html[data-site-shot] .react-flow__background { display: none; }
  html[data-site-shot] *:has(.react-flow__viewport), html[data-site-shot] .react-flow { background: transparent !important; }
  html[data-site-shot] * { transition: none !important; }
  html[data-site-shot] .react-flow__node-card [data-dimmed], html[data-site-shot] [data-edge][data-dimmed] { opacity: 1 !important; }
`

/**
 * Fades what is not part of the step by its colors, and not by an opacity. A layer with an opacity on a clear ground leaves
 * faint boxes on the group grounds under it in a capture. Each color is the one the opacity would have painted. Returns a
 * function that takes the colors away again.
 */
function fadeByColor(page: Page): Promise<() => Promise<void>> {
  return page
    .evaluateHandle(
      ([keepCard, keepLine]) => {
        const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
        const root = getComputedStyle(document.documentElement)
        const [bg, area] = [root.getPropertyValue('--bg'), root.getPropertyValue('--area')]
        /** The color that `color` at `keep` makes over the ground, or over the ground of a group. */
        const faded = (color: string, keep: number, inGroup: number) => {
          canvas.globalAlpha = 1
          canvas.fillStyle = bg
          canvas.fillRect(0, 0, 1, 1)
          canvas.globalAlpha = inGroup
          canvas.fillStyle = area
          canvas.fillRect(0, 0, 1, 1)
          canvas.globalAlpha = keep
          canvas.fillStyle = color
          canvas.fillRect(0, 0, 1, 1)
          return `rgb(${[...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3).join(',')})`
        }
        const changed: [HTMLElement | SVGElement, string | null][] = []
        const paint = (el: Element, styles: Record<string, string>) => {
          const target = el as HTMLElement | SVGElement
          changed.push([target, target.getAttribute('style')])
          for (const [name, value] of Object.entries(styles)) target.style.setProperty(name, value, 'important')
        }
        const groups = [...document.querySelectorAll('.react-flow__node[data-id^="group:"]')].map((g) => g.getBoundingClientRect())
        const isInGroup = (el: Element) => {
          const r = el.getBoundingClientRect()
          const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]
          return groups.some((g) => x > g.left && x < g.right && y > g.top && y < g.bottom) ? 1 : 0
        }
        for (const card of document.querySelectorAll('.react-flow__node-card [data-dimmed]')) {
          const under = isInGroup(card)
          // Read every color before the first change: a word takes its color from the card around it.
          const found = [card, ...card.querySelectorAll('*')].map((el) => {
            const style = getComputedStyle(el)
            const colors: Record<string, string> = {}
            for (const name of ['color', 'background-color', 'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color']) {
              const value = style.getPropertyValue(name)
              if (value !== 'rgba(0, 0, 0, 0)' && value !== 'transparent') colors[name] = faded(value, keepCard as number, under)
            }
            return [el, colors] as const
          })
          for (const [el, colors] of found) paint(el, colors)
        }
        // The arrowheads are markers that lines share. In a walkthrough, only the faded lines use the plain ink.
        const markers = new Set<string>()
        for (const line of document.querySelectorAll('[data-edge][data-dimmed] path.react-flow__edge-path')) {
          const stroke = faded(getComputedStyle(line).stroke, keepLine as number, 0.5)
          paint(line, { stroke })
          const id = /url\("?#(.*?)"?\)/.exec(line.getAttribute('marker-end') ?? '')?.[1]
          if (!id || markers.has(id)) continue
          markers.add(id)
          for (const head of document.getElementById(id)?.querySelectorAll('polyline') ?? []) paint(head, { stroke, fill: stroke })
        }
        for (const line of document.querySelectorAll('[data-edge]:not([data-dimmed]) path.react-flow__edge-path')) {
          const id = /url\("?#(.*?)"?\)/.exec(line.getAttribute('marker-end') ?? '')?.[1]
          if (id && markers.has(id)) throw new Error('a faded line and a lit one share an arrowhead')
        }
        return () => {
          for (const [el, style] of changed.reverse()) {
            if (style === null) el.removeAttribute('style')
            else el.setAttribute('style', style)
          }
        }
      },
      [FADED_CARD, FADED_LINE] as const,
    )
    .then((restore) => async () => {
      await restore.evaluate((run) => run())
      await restore.dispose()
    })
}

/** A picture of `view` as it is on the screen, `zoom * scale` pixels to a board unit, with a clear ground. */
async function mapPicture(page: Page, session: CDPSession, view: Rect, zoom: number, scale: number): Promise<Buffer> {
  const at = await camera(page)
  const corner = onScreen(at, view.x, view.y)
  await page.evaluate(() => document.documentElement.setAttribute('data-site-shot', ''))
  const restore = await fadeByColor(page)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await session.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
  const { data } = await session.send('Page.captureScreenshot', {
    format: 'webp',
    quality: 100,
    clip: { x: corner.x, y: corner.y, width: view.width * zoom, height: view.height * zoom, scale },
  })
  await session.send('Emulation.setDefaultBackgroundColorOverride', {})
  await restore()
  await page.evaluate(() => document.documentElement.removeAttribute('data-site-shot'))
  return Buffer.from(data, 'base64')
}

/** The lowest contrast of a word on a card that is not part of the step, as the picture shows it: the card and its words at `FADED_CARD`. */
function fadedContrast(page: Page): Promise<number> {
  return page.evaluate((keep) => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d') as OffscreenCanvasRenderingContext2D
    const paint = (color: string, alpha: number) => {
      canvas.globalAlpha = alpha
      canvas.fillStyle = color
      canvas.fillRect(0, 0, 1, 1)
    }
    const luminance = (layers: [string, number][]) => {
      canvas.clearRect(0, 0, 1, 1)
      for (const [color, alpha] of layers) paint(color, alpha)
      const [r, g, b] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number)
    }
    const root = getComputedStyle(document.documentElement)
    const [bg, area] = [root.getPropertyValue('--bg'), root.getPropertyValue('--area')]
    let lowest = Infinity
    for (const card of document.querySelectorAll('.react-flow__node-card [data-dimmed]')) {
      const fill = getComputedStyle(card).backgroundColor
      const words = [...card.querySelectorAll('*')].filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))
      for (const word of words) {
        // Under a card is the ground, with the ground of its group on it.
        const ground: [string, number][] = [
          [bg, 1],
          [area, 1],
        ]
        const back = luminance([...ground, [fill, keep]])
        const ink = luminance([...ground, [fill, keep], [getComputedStyle(word).color, keep]])
        lowest = Math.min(lowest, (Math.max(ink, back) + 0.05) / (Math.min(ink, back) + 0.05))
      }
    }
    return lowest
  }, FADED_CARD)
}

/** How far down the picture the top edge of the first group is drawn, as a share of its height. It reads the pixels of the picture. */
function greenLine(page: Page, picture: Buffer): Promise<number> {
  return page.evaluate(async (data) => {
    // The policy of the app lets it fetch nothing, so the bytes are made here.
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    const image = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }))
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d') as OffscreenCanvasRenderingContext2D
    canvas.drawImage(image, 0, 0)
    const column = canvas.getImageData(Math.round(image.width * 0.13), 0, 1, Math.round(image.height * 0.05)).data
    for (let y = 0; y < column.length / 4; y++) {
      const [r, g, , a] = [column[y * 4] as number, column[y * 4 + 1] as number, column[y * 4 + 2] as number, column[y * 4 + 3] as number]
      if (a > 127 && g > r + 40) return y / image.height
    }
    throw new Error('the top edge of the first group is not in the picture')
  }, picture.toString('base64'))
}

/**
 * The ground of a group is one color in the picture. Looks at the flat places inside each group, away from the cards, and
 * throws when some of them have a color of their own: a faint box that the capture left.
 */
async function oneGround(page: Page, picture: Buffer, view: Rect, boxes: readonly (Rect & { id: string })[], name: string) {
  const groups = boxes.filter((b) => b.id.startsWith('group:'))
  const cards = boxes.filter((b) => !b.id.startsWith('group:'))
  const odd = await page.evaluate(
    async ([data, box, areas, parts]) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/webp' }))
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
      canvas.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg')
      canvas.fillRect(0, 0, image.width, image.height)
      canvas.drawImage(image, 0, 0)
      const pixels = canvas.getImageData(0, 0, image.width, image.height).data
      const scale = image.width / box.width
      /** The color at a place, as one number. */
      const at = (x: number, y: number) => new DataView(pixels.buffer).getUint32((y * image.width + x) * 4)
      const channels = (color: number) => [color >>> 24, (color >>> 16) & 255, (color >>> 8) & 255]
      const found: string[] = []
      for (const group of areas) {
        const colors = new Map<number, number>()
        const [left, top] = [Math.ceil((group.x - box.x + 8) * scale), Math.ceil((group.y - box.y + 8) * scale)]
        const [right, bottom] = [Math.floor((group.x - box.x + group.width - 8) * scale), Math.floor((group.y - box.y + group.height - 8) * scale)]
        const near = parts.map((c) => ({
          left: (c.x - box.x - 6) * scale,
          top: (c.y - box.y - 6) * scale,
          right: (c.x - box.x + c.width + 6) * scale,
          bottom: (c.y - box.y + c.height + 6) * scale,
        }))
        for (let y = top; y < bottom; y += 2)
          for (let x = left; x < right; x += 2) {
            if (near.some((card) => x > card.left && x < card.right && y > card.top && y < card.bottom)) continue
            const color = at(x, y)
            // A flat place, and dark as a ground is: no line, no word, no pen.
            if (Math.max(...channels(color)) > 45) continue
            if (at(x - 2, y) !== color || at(x + 2, y) !== color || at(x, y - 2) !== color || at(x, y + 2) !== color) continue
            colors.set(color, (colors.get(color) ?? 0) + 1)
          }
        const main = channels([...colors].reduce((most, next) => (next[1] > most[1] ? next : most), [0, 0])[0])
        for (const [color, count] of colors)
          if (count > 200 && channels(color).some((v, k) => Math.abs(v - (main[k] ?? 0)) > 1))
            found.push(`${group.id}: ${channels(color).join(',')} on ${main.join(',')} (${count})`)
      }
      return found
    },
    [picture.toString('base64'), view, groups, cards] as const,
  )
  if (odd.length > 0) throw new Error(`${name} has a group ground of more than one color: ${odd.join('; ')}`)
}

/** The map and each step of the walkthrough, with what the page needs to know about them. */
async function mapPictures(browser: Browser, baseURL: string, outside: string[], write: (name: string, data: Buffer | string) => void) {
  const context = await newContext(browser, baseURL, WIDE_WINDOW, outside)
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('button', { name: EXAMPLE }).click()
  await page.locator('.react-flow__node-card').first().waitFor()
  await page.addStyleTag({ content: MAP_ALONE })
  const session = await context.newCDPSession(page)
  await rest(page)

  const boxes = await boardRects(page, '.react-flow__node')
  const x = Math.floor(Math.min(...boxes.map((b) => b.x)) - MARGIN)
  const y = Math.floor(Math.min(...boxes.map((b) => b.y)) - MARGIN)
  const view = {
    x,
    y,
    width: Math.ceil(Math.max(...boxes.map((b) => b.x + b.width)) + MARGIN) - x,
    height: Math.ceil(Math.max(...boxes.map((b) => b.y + b.height)) + MARGIN) - y,
  }
  const group = boxes.find((b) => b.id === FIRST_GROUP)
  if (!group || group.y - view.y > MARGIN + 1) throw new Error(`${FIRST_GROUP} is not the top of the map`)

  await frame(page, view, WIDE_ZOOM)
  await markUp(page)
  await rest(page)
  const wide = await mapPicture(page, session, view, WIDE_ZOOM, 2)
  await oneGround(page, wide, view, boxes, 'the map')
  write('pictures/map-2780.webp', wide)
  write('pictures/map-1390.webp', await mapPicture(page, session, view, WIDE_ZOOM, 1))
  const line = await greenLine(page, wide)
  await page.setViewportSize(NARROW_WINDOW)
  await rest(page)
  await frame(page, view, NARROW_ZOOM)
  await rest(page)
  write('pictures/map-1890.webp', await mapPicture(page, session, view, NARROW_ZOOM, 2))
  write('pictures/map-945.webp', await mapPicture(page, session, view, NARROW_ZOOM, 1))
  await page.setViewportSize(WIDE_WINDOW)
  await rest(page)

  // The walkthrough, from the command menu, as a person starts it.
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill(`Play ${WALKTHROUGH}`)
  await page.keyboard.press('Enter')
  const bar = page.getByRole('region', { name: `Walkthrough: ${WALKTHROUGH}` })
  await bar.waitFor()
  // Each step twice, at the two zooms of the map, so a step lies exactly on the map of each layout.
  const layouts = [
    { window: WIDE_WINDOW, zoom: WIDE_ZOOM, suffix: '' },
    { window: NARROW_WINDOW, zoom: NARROW_ZOOM, suffix: '-narrow' },
  ]
  let lowest = Infinity
  for (let step = 1; step <= 6; step++) {
    for (const { window, zoom, suffix } of layouts) {
      await page.setViewportSize(window)
      await rest(page)
      await frame(page, view, zoom)
      await rest(page)
      lowest = Math.min(lowest, await fadedContrast(page))
      const picture = await mapPicture(page, session, view, zoom, 2)
      await oneGround(page, picture, view, boxes, `step ${step}${suffix}`)
      write(`pictures/step-${step}${suffix}.webp`, picture)
    }
    if (step < 6) await page.keyboard.press('ArrowRight')
  }
  if (lowest < CONTRAST) throw new Error(`a faded card has words at ${lowest.toFixed(2)} to 1, under ${CONTRAST}`)

  const parts = Object.fromEntries(
    boxes.filter((b) => !b.id.startsWith('group:')).map((b) => [b.id, [b.x - view.x, b.y - view.y, b.width, b.height].map(Math.round)]),
  )
  write('pictures/frame.json', `${JSON.stringify({ width: view.width, height: view.height, parts }, null, 2)}\n`)
  write(
    'pictures/frame.css',
    `/* Written by \`npm run shots -- --site\` from the pictures beside it. */
:root {
  /* The size of the map in each picture, in board units. */
  --view-width: ${view.width};
  --view-height: ${view.height};
  /* How far down a picture the top edge of the green group is drawn, as a share of its height. */
  --green-line: ${line.toFixed(5)};
}
`,
  )
  console.log(`green group line: ${(line * 100).toFixed(3)}% of the picture's height; faded words: ${lowest.toFixed(2)} to 1 at the least`)
  await context.close()
}

/**
 * A rectangle of the window around the words and buttons of all of these, as a lossless WebP at twice the pixels. The box of
 * a title or a paragraph is as wide as its column, so for those the words are measured.
 */
async function cutOut(page: Page, session: CDPSession, selectors: readonly string[], room: { x: number; top: number; bottom: number }) {
  const rects = await Promise.all(
    selectors.map((selector) =>
      page
        .locator(selector)
        .first()
        .evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const { x, y, right, bottom } = (el.tagName === 'BUTTON' ? el : range).getBoundingClientRect()
          return { x, y, right, bottom }
        }),
    ),
  )
  const x = Math.floor(Math.min(...rects.map((r) => r.x)) - room.x)
  const y = Math.floor(Math.min(...rects.map((r) => r.y)) - room.top)
  const width = Math.ceil(Math.max(...rects.map((r) => r.right)) + room.x) - x
  const height = Math.ceil(Math.max(...rects.map((r) => r.bottom)) + room.bottom) - y
  const { data } = await session.send('Page.captureScreenshot', { format: 'webp', quality: 100, clip: { x, y, width, height, scale: 2 } })
  return { data: Buffer.from(data, 'base64'), size: `${width}x${height}` }
}

/**
 * The note and the answer to it on the notes page, from the name of the part to what the agent changed, and no wider than
 * the words.
 */
async function cutAnswer(page: Page, session: CDPSession) {
  const box = await page
    .locator('[aria-label="Sidebar"]')
    .getByText(STORY.answer)
    .evaluate((answer, note) => {
      // The smallest box around the note, the answer, and the name of the part above them.
      const holds = (el: Element) => [note, 'Manager approval'].every((words) => el.textContent?.includes(words))
      let entry: Element = answer
      while (!holds(entry)) entry = entry.parentElement as Element
      const rects: DOMRect[] = []
      const words = document.createTreeWalker(entry, NodeFilter.SHOW_TEXT)
      for (let node = words.nextNode(); node; node = words.nextNode()) {
        if (!node.textContent?.trim() || node.parentElement?.closest('button')?.textContent?.includes('Restore')) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        rects.push(...range.getClientRects())
      }
      const icons = [...entry.querySelectorAll('svg')].map((icon) => icon.getBoundingClientRect())
      const all = [...rects, ...icons].filter((r) => r.width > 1 && r.height > 1)
      return {
        x: Math.min(...all.map((r) => r.left)),
        y: Math.min(...all.map((r) => r.top)),
        right: Math.max(...all.map((r) => r.right)),
        bottom: Math.max(...all.map((r) => r.bottom)),
      }
    }, STORY.note)
  const room = 8
  const [x, y] = [Math.floor(box.x - room), Math.floor(box.y - room)]
  const [width, height] = [Math.ceil(box.right + room) - x, Math.ceil(box.bottom + room) - y]
  const { data } = await session.send('Page.captureScreenshot', { format: 'webp', quality: 100, clip: { x, y, width, height, scale: 2 } })
  return { data: Buffer.from(data, 'base64'), size: `${width}x${height}` }
}

/**
 * The two pictures under the first screen, from a project folder that the app really opens: the page of a folder with no board,
 * and the notes page with a note that the agent has answered. The agent is the script, which answers with the board tool.
 */
async function storyPictures(browser: Browser, baseURL: string, root: string, home: string, outside: string[], write: (name: string, data: Buffer) => void) {
  const scratch = mkdtempSync(join(tmpdir(), 'anatomy-story-'))
  const folder = join(scratch, STORY.folder)
  mkdirSync(folder)
  try {
    const context = await newContext(browser, baseURL, { width: 1200, height: 800 }, outside)
    const page = await context.newPage()
    const session = await context.newCDPSession(page)
    await page.goto(`/#open=${await ticketStore(home).issue(folder)}`)
    const copy = page.getByRole('button', { name: 'Copy prompt' })
    await copy.waitFor()
    await rest(page)
    const empty = await cutOut(
      page,
      session,
      ['h1', 'text=Copy the prompt for your agent', 'text=Watching', 'button:has-text("Copy prompt")', 'button:has-text("How to make a board")'],
      { x: 16, top: 16, bottom: 16 },
    )
    write('pictures/empty.webp', empty.data)

    // The press writes the files of the agent into the folder, and the board appears as an agent would write it.
    await copy.click()
    await page.waitForTimeout(1000)
    copyFileSync(join(root, STORY.board), join(folder, '.anatomy/board.json'))
    await page.locator(`.react-flow__node[data-id="${STORY.part}"]`).click({ timeout: 20_000 })
    const note = page.getByRole('textbox', { name: /note/i }).first()
    await note.fill(STORY.note)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page
      .getByRole('button', { name: /^Notes/ })
      .first()
      .click()
    await page.getByRole('button', { name: 'Send 1 to agent' }).click()
    await page.getByText('Sent 1 item').waitFor()

    const tool = (...args: string[]) => execFileSync(process.execPath, ['.anatomy/anatomy.mjs', ...args], { cwd: folder, encoding: 'utf8' })
    const id = /^(note-\S+)/m.exec(tool('feedback'))?.[1]
    if (!id) throw new Error('the note is not in the feedback')
    writeFileSync(
      join(folder, '.anatomy/patch.json'),
      JSON.stringify([
        { op: 'replace', path: `/components/${STORY.part}/summary`, value: STORY.summary, for: id },
        { op: 'respond', for: id, status: 'adopted', text: STORY.answer },
      ]),
    )
    tool('apply')
    await page.getByText(STORY.answer).waitFor({ timeout: 20_000 })
    await rest(page)
    const answered = await cutAnswer(page, session)
    write('pictures/answered.webp', answered.data)
    console.log(`empty.webp ${empty.size}, answered.webp ${answered.size} CSS pixels`)
    await context.close()
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** The picture of a shared link, 1200 by 630: the headline, and the part of the real map that the pen marks. */
async function sharedPicture(browser: Browser, root: string, map: Buffer, view: Frame): Promise<Buffer> {
  const context = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const font = readFileSync(join(root, 'node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')).toString('base64')
  const tokens = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8')
  const mark = /\sd="([^"]+)"/.exec(readFileSync(join(root, 'public/favicon.svg'), 'utf8'))?.[1]
  if (!mark) throw new Error('the mark is not in public/favicon.svg')
  // The loop, with its circle and its question mark, under the headline: from its top and left borders, so nothing starts in
  // mid-air, and off the foot of the picture. Its left border stands under the headline's left side.
  const unit = 1.53
  const [window_, model] = [view.parts['context-window'], view.parts[MARKED]]
  if (!window_ || !model) throw new Error('the loop is not on the map')
  // The loop's box stands 24 units left of its first card and 48 over it.
  const at = { left: -(window_[0] - 24) * unit + 1, top: -(window_[1] - 48) * unit }
  await page.setContent(`<!doctype html>
    <style>
      ${tokens}
      @font-face { font-family: 'Inter Variable'; font-weight: 100 900; src: url(data:font/woff2;base64,${font}); }
      body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative; color: var(--fg); background: var(--bg)
        radial-gradient(circle, color-mix(in srgb, var(--fg) 13%, transparent) 0 1px, transparent 1.6px) 0 0 / 36px 36px; font-family: 'Inter Variable'; }
      .brand { position: absolute; left: 72px; top: 48px; display: flex; align-items: center; gap: 14px; font-size: 34px; font-weight: 600; }
      h1 { position: absolute; left: 72px; top: 112px; margin: 0; font-size: 84px; line-height: 96px; font-weight: 600; letter-spacing: -0.022em; }
      .map { position: absolute; left: 71px; right: 0; top: 340px; bottom: 0; overflow: hidden; }
      img { position: absolute; width: ${view.width * unit}px; left: ${at.left}px; top: ${at.top}px; }
    </style>
    <div class="map"><img src="data:image/webp;base64,${map.toString('base64')}" alt=""></div>
    <div class="brand"><svg width="28" height="34" viewBox="3.36 1.5 17.28 21"><path fill="currentColor" d="${mark}"/></svg>Anatomy</div>
    <h1>See the plan before<br>your agent builds it.</h1>`)
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.locator('img').evaluate((img: HTMLImageElement) => img.decode())
  const picture = await page.screenshot()
  await context.close()
  return picture
}

/** Writes every picture of the website into `site/`. `home` is the app data folder that the server takes its tickets from. */
export async function sitePictures(browser: Browser, baseURL: string, root: string, home: string): Promise<void> {
  const outside: string[] = []
  const written = new Map<string, Buffer>()
  const write = (name: string, data: Buffer | string) => {
    const path = join(root, 'site', name)
    mkdirSync(join(path, '..'), { recursive: true })
    const bytes = Buffer.from(data)
    writeFileSync(path, bytes)
    written.set(name, bytes)
    console.log(`site/${name}: ${bytes.length} bytes`)
  }
  await mapPictures(browser, baseURL, outside, write)
  await storyPictures(browser, baseURL, root, home, outside, write)
  const view = JSON.parse(String(written.get('pictures/frame.json'))) as Frame
  write('public/og.png', await sharedPicture(browser, root, written.get('pictures/map-2780.webp') as Buffer, view))
  if (outside.length > 0) throw new Error(`the app asked for ${outside.join(', ')}`)
}
