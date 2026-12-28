/// <reference lib="dom" />
// Takes a picture of each main screen of the app, to look at after a visual change. On demand only; CI never runs it.
//
//   npm run shots
//
// It builds the app, serves the build on the loopback interface, and opens the built-in Claude Code harness example in Chrome.
// At 1440x900 and 1024x768, it writes one picture per screen into `shots/` (ignored by git), named
// `<width>x<height>-<screen>.png`. Pass `--out <folder>` to write somewhere else.
//
//   npm run shots -- --readme
//
// It takes only the picture in the README and writes it to `docs/images/anatomy-map.webp`, 2880 by 1800 pixels.
// Run it after a change to the look of the map or the side panel, look at the picture, and commit it.
//
//   npm run shots -- --site
//
// It takes the pictures of the website (`site/`) and writes them into `site/pictures/`. The picture of a shared link,
// `site/public/og.png`, is a drawing and not a picture of the app, so this leaves it alone.
// Run it after the same kind of change, look at the pictures, and commit them.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Browser, type Page } from '@playwright/test'
import { build, preview } from 'vite'
import { sitePictures } from './lib/sitePictures.ts'

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
] as const
const EXAMPLE = /^How Claude Code works$/
const WALKTHROUGH = 'Fix a failing test'
/** The key that the first-run hint on the map sets once it has been seen. */
const HINT_KEY = 'anatomy:map-hint-seen'

/** The picture in the README. The test in `scripts/readme.test.ts` holds its format, its pixel size, and its size in bytes. */
const README_PICTURE = {
  path: 'docs/images/anatomy-map.webp',
  width: 1440,
  height: 900,
  maxBytes: 400 * 1000,
  /** The part whose page is open. Every line that it lights up ends on a card inside the frame. */
  part: 'model',
  /** The group that fills the map, and the zoom that leaves every card and label outside it wholly off the screen. */
  group: 'group:loop',
  zoom: 1.4,
  /** Where the group sits, in pixels from the left edge: close to it, so the labels of the lines left of the group are off screen. */
  groupLeft: 6,
  /** Where the bottom edge of the group sits, in pixels from the top: above the tool bars, with the line labels below it off screen. */
  groupBottom: 838,
}

const root = resolve(import.meta.dirname, '..')

/** Lets the camera, the fonts, and the lit lines come to rest, with the pointer off the map and no focus ring in the picture. */
async function settle(page: Page, width: number, height: number) {
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  await page.mouse.move(width - 2, height - 2)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.waitForTimeout(500)
}

/** Every screen, in the order a person meets it. Each one picks up where the one before it stopped. */
async function visit(page: Page, shoot: (screen: string) => Promise<void>) {
  await page.goto('/')
  await page.getByRole('button', { name: EXAMPLE }).waitFor()
  await shoot('start')

  await page.getByRole('button', { name: EXAMPLE }).click()
  await page.locator('.react-flow__node-card').first().waitFor()
  await shoot('map')

  await page.locator('.react-flow__node-card').first().click()
  await shoot('part')
  await page.keyboard.press('Escape')

  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.waitFor()
  await shoot('commands')
  await menu.getByRole('combobox').fill(`Play ${WALKTHROUGH}`)
  await page.keyboard.press('Enter')
  await page.getByRole('region', { name: `Walkthrough: ${WALKTHROUGH}` }).waitFor()
  await page.keyboard.press('ArrowRight')
  await shoot('walkthrough')
}

/**
 * Brings the group to its place in the README picture with one zoom about one point, as a pinch on a trackpad does. The
 * point is the one that stays still while the group grows to its zoom and its bottom left corner moves to where it belongs.
 */
async function frameGroup(page: Page) {
  const { group, zoom, groupLeft, groupBottom } = README_PICTURE
  const box = await page.locator(`.react-flow__node[data-id="${group}"]`).boundingBox()
  const now = () => page.locator('.react-flow__viewport').evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a)
  const factor = zoom / (await now())
  if (!box || factor === 1) throw new Error('the map is not there to frame')
  const still = (from: number, to: number) => (from * factor - to) / (factor - 1)
  await page.mouse.move(still(box.x, groupLeft), still(box.y + box.height, groupBottom))
  await page.keyboard.down('Control')
  // One event zooms by a limited step, so it takes a few. A wheel delta of 500 is one doubling.
  for (let i = 0; i < 20; i++) {
    const left = Math.log2(zoom / (await now()))
    if (Math.abs(left) < 0.001) break
    await page.mouse.wheel(0, -500 * left)
    await page.waitForTimeout(150)
  }
  await page.keyboard.up('Control')
  if (Math.abs((await now()) - zoom) > 0.01) throw new Error(`the map did not reach a zoom of ${zoom}`)
}

/** The labels of the lines, the cards, and the group titles that the picture would cut: partly on the map and partly off it. */
function cutOff(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const map = document.querySelector('.react-flow')?.getBoundingClientRect()
    if (!map) return ['the whole map']
    const pieces = document.querySelectorAll('.react-flow__node-card, .react-flow__edgelabel-renderer > *')
    return [...pieces].flatMap((piece) => {
      const r = piece.getBoundingClientRect()
      const seen = r.right > map.left && r.left < map.right && r.bottom > map.top && r.top < map.bottom
      const whole = r.left >= map.left && r.right <= map.right && r.top >= map.top && r.bottom <= map.bottom
      return seen && !whole ? [piece.textContent ?? ''] : []
    })
  })
}

/** The still of the app in the README: the Claude Code example with one part chosen and its page in the side panel. */
async function readmePicture(browser: Browser, baseURL: string) {
  const { path, width, height, maxBytes, part } = README_PICTURE
  const context = await browser.newContext({ baseURL, viewport: { width, height }, deviceScaleFactor: 2, colorScheme: 'dark', reducedMotion: 'reduce' })
  const outside: string[] = []
  await context.route(
    (url) => url.hostname !== '127.0.0.1',
    (route) => {
      outside.push(route.request().url())
      return route.abort()
    },
  )
  await context.addInitScript((key) => {
    window.localStorage.setItem(key, '1')
    // The map measures and draws its text as on Linux and Windows, and the keys read Ctrl, whatever machine runs this.
    Object.defineProperty(navigator, 'platform', { get: () => 'Linux x86_64' })
  }, HINT_KEY)
  const page = await context.newPage()
  await page.goto('/')
  await page.getByRole('button', { name: EXAMPLE }).click()
  await page.locator(`.react-flow__node[data-id="${part}"]`).click()
  await settle(page, width, height)
  await frameGroup(page)
  await settle(page, width, height)
  const cut = await cutOff(page)
  if (cut.length > 0) throw new Error(`cut off in the picture: ${cut.join(', ')}`)
  const session = await context.newCDPSession(page)
  // Playwright writes no WebP, and the protocol counts in CSS pixels, so the clip asks for the two device pixels of each one.
  const { data } = await session.send('Page.captureScreenshot', { format: 'webp', quality: 95, clip: { x: 0, y: 0, width, height, scale: 2 } })
  const bytes = Buffer.from(data, 'base64')
  if (outside.length > 0) throw new Error(`the app asked for ${outside.join(', ')}`)
  if (bytes.length >= maxBytes) throw new Error(`${path} would be ${bytes.length} bytes, and the limit is ${maxBytes}`)
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), bytes)
  await context.close()
  console.log(`${path}: ${bytes.length} bytes`)
}

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: 'string' }, readme: { type: 'boolean' }, site: { type: 'boolean' } } })
  const outDir = resolve(root, values.out ?? 'shots')
  const dist = mkdtempSync(join(tmpdir(), 'anatomy-shots-'))
  // An app data folder of this run, so the server never reads the one of the user. It is set before the server reads its config.
  const home = mkdtempSync(join(tmpdir(), 'anatomy-shots-home-'))
  process.env.ANATOMY_HOME = home
  let server: Awaited<ReturnType<typeof preview>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  let count = 0
  try {
    browser = await chromium.launch({ channel: 'chrome' })
    await build({ root, logLevel: 'warn', build: { outDir: dist, emptyOutDir: true } })
    server = await preview({ root, logLevel: 'warn', build: { outDir: dist }, preview: { host: '127.0.0.1', port: 0, strictPort: false } })
    const address = server.httpServer.address()
    const port = typeof address === 'object' && address ? address.port : 0
    if (values.readme) return await readmePicture(browser, `http://127.0.0.1:${port}`)
    if (values.site) return await sitePictures(browser, `http://127.0.0.1:${port}`, root, home)
    mkdirSync(outDir, { recursive: true })
    for (const { width, height } of SIZES) {
      const context = await browser.newContext({
        baseURL: `http://127.0.0.1:${port}`,
        viewport: { width, height },
        deviceScaleFactor: 1,
        reducedMotion: 'reduce',
      })
      await context.addInitScript((key) => window.localStorage.setItem(key, '1'), HINT_KEY)
      const page = await context.newPage()
      await visit(page, async (screen) => {
        await settle(page, width, height)
        await page.screenshot({ path: join(outDir, `${width}x${height}-${screen}.png`) })
        count++
      })
      await context.close()
    }
    console.log(`${count} pictures in ${outDir}`)
  } finally {
    await Promise.allSettled([browser?.close(), server?.close()])
    rmSync(dist, { recursive: true, force: true })
    rmSync(home, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
