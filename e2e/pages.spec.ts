/// <reference lib="dom" />
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { chromium, type Page } from '@playwright/test'
import { serveUnderSubpath, type Served } from '../scripts/test/subpathServer.ts'
import { expect, test } from './test.ts'
import { watch } from './helpers.ts'

// The hosted copy lives at https://snitilf.github.io/Anatomy/, so every file of it must load from under /Anatomy/ and nothing from the site root.
// This spec builds what the Pages workflow builds (`npm run build:site`): the website, with the normal build of the app, the same
// as the release zip, in demo/. It serves the result under that subpath on loopback.
const SUBPATH = '/Anatomy/'
const DEMO = `${SUBPATH}demo/`
const EXAMPLES = [
  { name: /^How Claude Code works$/, title: 'How Claude Code works' },
  { name: /^How Anatomy works$/, title: 'How Anatomy works' },
  { name: /^How a language model works$/, title: 'How a language model works' },
]
const BUILT = join(process.cwd(), 'dist-pages')

// The tests share one build and one server from `beforeAll`, so they stay in one worker.
test.describe.configure({ mode: 'default' })

let server: Served
let origin: string

const originOf = (served: Served) => `http://127.0.0.1:${(served.address as AddressInfo).port}`

test.beforeAll(async () => {
  test.setTimeout(180_000)
  execFileSync('npm', ['run', 'build:site', '--', '--out', 'dist-pages'], { cwd: process.cwd(), stdio: 'pipe', timeout: 150_000 })
  server = await serveUnderSubpath(BUILT, SUBPATH)
  origin = originOf(server)
})

test.afterAll(async () => {
  await server?.close()
})

test('the server serves the subpath only, so a path that assumes the site root is a miss', async ({ request }) => {
  for (const found of [SUBPATH, DEMO, `${DEMO}favicon.svg`]) expect((await request.get(`${origin}${found}`)).status(), found).toBe(200)
  expect((await request.get(`${origin}/`)).status()).toBe(404)
  expect((await request.get(`${origin}/favicon.svg`)).status()).toBe(404)
})

test('the built page points at its own files under the subpath', async ({ page }) => {
  await page.goto(`${origin}${DEMO}`)
  // The resolved addresses: the page may add links of its own (for the map and the boards) after it loads.
  const urls = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]')].map((el) => ('src' in el ? el.src : el.href)),
  )
  const own = urls.filter((u) => !u.startsWith('data:'))
  expect(own.length).toBeGreaterThan(2)
  expect(own.filter((u) => !u.startsWith(`${origin}${DEMO}`))).toEqual([])
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("connect-src 'none'")
})

test('the hosted copy has no bridge: no token, and a call to its own origin is blocked', async ({ page, violations }) => {
  await page.goto(`${origin}${DEMO}`)
  await expect(page.locator('meta[name="anatomy-bridge"]')).toHaveCount(0)
  const result = await page.evaluate(() =>
    fetch('/').then(
      () => 'sent',
      () => 'blocked',
    ),
  )
  expect(result).toBe('blocked')
  await expect.poll(() => violations.list.length).toBeGreaterThan(0)
  expect(violations.take().map((v) => v.directive)).toContain('connect-src')
})

test('the icon of the page loads from under the subpath', async ({ page, request }) => {
  await page.goto(`${origin}${DEMO}`)
  const href = await page.locator('link[rel="icon"]').evaluate((el: HTMLLinkElement) => el.href)
  expect(href.startsWith(`${origin}${DEMO}`)).toBe(true)
  const response = await request.get(href)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('image/svg+xml')
  // A path from the site root is a miss on the hosted copy, so the page must not ask for one.
  expect((await request.get(`${origin}/favicon.svg`)).status()).toBe(404)
})

test('the install manifest and its icons load from under the subpath, with the right types', async ({ page, request }) => {
  await page.goto(`${origin}${DEMO}`)
  const href = await page.locator('link[rel="manifest"]').evaluate((el: HTMLLinkElement) => el.href)
  expect(href).toBe(`${origin}${DEMO}manifest.webmanifest`)
  const response = await request.get(href)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('application/manifest+json')
  const manifest = (await response.json()) as { start_url: string; scope: string; icons: { src: string }[] }
  // Both are resolved against the manifest, so under the subpath they land on the subpath and not on the site root.
  expect(new URL(manifest.start_url, href).href).toBe(`${origin}${DEMO}`)
  expect(new URL(manifest.scope, href).href).toBe(`${origin}${DEMO}`)
  expect(manifest.icons.length).toBeGreaterThanOrEqual(2)
  for (const icon of manifest.icons) {
    const file = await request.get(new URL(icon.src, href).href)
    expect(file.status(), icon.src).toBe(200)
    expect(file.headers()['content-type']).toBe('image/png')
  }
})

for (const example of EXAMPLES) {
  test(`opens ${example.title} under the subpath with no error, no violation, and no request outside it`, async ({ page }) => {
    const seen = watch(page)
    await page.goto(`${origin}${DEMO}`)
    await page.getByRole('button', { name: example.name }).click()
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { level: 2, name: example.title })).toBeVisible()
    // The font file is part of the page, so it has to come from the subpath too.
    await page.evaluate(() => document.fonts.ready)
    await page.waitForLoadState('networkidle')

    expect(seen.errors).toEqual([])
    expect(seen.failed).toEqual([])
    // The lazy chunks (the map and the board) were requested, and each came from the subpath of the same origin.
    expect(seen.requests.some((u) => /\/Canvas-[^/]*\.js$/.test(u))).toBe(true)
    expect(seen.requests.some((u) => /\/[^/]*\.board-[^/]*\.js$/.test(u))).toBe(true)
    // Apple devices draw with their system font and never ask for Inter.
    expect(seen.requests.some((u) => /\.woff2$/.test(u))).toBe(process.platform !== 'darwin')
    const outside = seen.requests.filter((u) => !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith(`${origin}${DEMO}`))
    expect(outside).toEqual([])
    // The violation fixture of `test.ts` fails the test at its end if the policy was broken at any point.
  })
}

test('the website loads its own files only, from under the subpath, and one picture of the map before Play', async ({ page }) => {
  const seen = watch(page)
  await page.goto(`${origin}${SUBPATH}`)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForLoadState('networkidle')
  await expect(page.getByRole('heading', { level: 1, name: 'See the plan before your agent builds it.' })).toBeVisible()
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("default-src 'none'")
  expect(seen.requests.filter((u) => !u.startsWith(`${origin}${SUBPATH}`))).toEqual([])
  expect(seen.requests.filter((u) => /\/(?:map|step)-[^/]*\.webp$/.test(u))).toHaveLength(1)
  expect(seen.errors).toEqual([])
  expect(seen.failed).toEqual([])
  expect(await page.context().cookies()).toEqual([])
})

test('a link into the app goes on from the root to the demo with all the address holds', async ({ page }) => {
  await page.goto(`${origin}${SUBPATH}#overview`)
  await expect(page).toHaveURL(`${origin}${DEMO}#overview`)

  // A launch ticket, which the app takes out of its address: what reaches the demo is what was asked for.
  const ticket = `#open=${'0123456789abcdef'.repeat(2)}`
  const asked = page.waitForRequest((request) => request.isNavigationRequest() && request.url().startsWith(`${origin}${DEMO}`))
  await page.goto(`${origin}${SUBPATH}?from=a-link${ticket}`)
  expect((await asked).url()).toBe(`${origin}${DEMO}?from=a-link`)
  await expect(page).toHaveURL(`${origin}${DEMO}?from=a-link`)

  // An address with no part of the app in it stays.
  await page.goto(`${origin}${SUBPATH}#after-title`)
  await expect(page.getByRole('navigation', { name: 'Links' }).getByRole('link', { name: 'Open the full demo' })).toBeVisible()
  expect(page.url()).toBe(`${origin}${SUBPATH}#after-title`)
})

test('the installed app, which starts at the root in a window of its own, goes on to the demo', async () => {
  const app = await chromium.launchPersistentContext('', { channel: 'chrome', args: [`--app=${origin}${SUBPATH}`] })
  try {
    const window = app.pages()[0] ?? (await app.waitForEvent('page'))
    await expect(window).toHaveURL(`${origin}${DEMO}`)
    expect(await window.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true)
  } finally {
    await app.close()
  }
})

test('work that was kept when the app was at the root is there in the demo', async ({ page }) => {
  const words = 'Keep this note.'
  const open = async () => {
    await page.getByRole('button', { name: EXAMPLES[0]!.name }).click()
    await page.locator('.react-flow__node[data-id="model"]').click()
    return page.getByRole('complementary', { name: 'Sidebar' })
  }
  // The app as it was published before: at the root. It is the same build as the one in demo/.
  const before = await serveUnderSubpath(join(BUILT, 'demo'), SUBPATH)
  const { port } = before.address as AddressInfo
  await page.goto(`${originOf(before)}${SUBPATH}`)
  const side = await open()
  await side.getByRole('textbox', { name: 'Add a note' }).fill(words)
  await side.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(side.getByText(words)).toBeVisible()
  // The note is in the database of the browser, and not only on the screen.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const request = indexedDB.open('anatomy')
            request.onsuccess = () => {
              const stores = [...request.result.objectStoreNames]
              const read = request.result.transaction(stores)
              const all = stores.map((name) => read.objectStore(name).getAll())
              read.oncomplete = () => resolve(JSON.stringify(all.map((rows) => rows.result)))
            }
          }),
      ),
    )
    .toContain(words)
  await page.goto('about:blank')
  await before.close()

  // The website takes its place at the same address.
  const after = await serveUnderSubpath(BUILT, SUBPATH, port)
  try {
    await page.goto(`${originOf(after)}${SUBPATH}`)
    await page.getByRole('navigation', { name: 'Links' }).getByRole('link', { name: 'Open the full demo' }).click()
    await expect((await open()).getByText(words)).toBeVisible()
  } finally {
    await page.goto('about:blank')
    await after.close()
  }
})

test('Copy copies the command, and selects it where the browser refuses the clipboard', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto(`${origin}${SUBPATH}`)
  await page.getByRole('button', { name: 'Copy' }).click()
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npx @snitilf/anatomy')

  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('refused')) } })
    document.execCommand = () => false
  })
  await page.getByRole('button', { name: 'Copied' }).click()
  await expect(page.getByRole('button', { name: 'Selected' })).toBeVisible()
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('npx @snitilf/anatomy')
})

/**
 * The lowest contrast between the words of a faded card and its fill, read from the pixels of the picture of the step on
 * the page. `boxes` are the faded cards, in board units from the corner of the picture, which is `width` units wide.
 */
const fadedContrast = (page: Page, boxes: number[][], width: number) =>
  page.evaluate(
    async ([cards, units]) => {
      const image = document.querySelector<HTMLImageElement>('.step')!
      await image.decode()
      const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight).getContext('2d')!
      canvas.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg')
      canvas.fillRect(0, 0, image.naturalWidth, image.naturalHeight)
      canvas.drawImage(image, 0, 0)
      const scale = image.naturalWidth / units
      const luminance = (r: number, g: number, b: number) => {
        const [R, G, B] = [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * R! + 0.7152 * G! + 0.0722 * B!
      }
      let lowest = Infinity
      for (const [x, y, w] of cards) {
        // The name of the card, and the sentence under it, without the edge of the card. The pen's blue is no word of it.
        for (const [top, bottom] of [
          [10, 32],
          [36, 70],
        ]) {
          const data = canvas.getImageData((x! + 12) * scale, (y! + top!) * scale, (w! - 24) * scale, (bottom! - top!) * scale).data
          const seen = new Map<number, number>()
          let ink = 0
          for (let i = 0; i < data.length; i += 4) {
            const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!]
            if (b - r > 40) continue
            const light = luminance(r, g, b)
            seen.set(light, (seen.get(light) ?? 0) + 1)
            ink = Math.max(ink, light)
          }
          const fill = [...seen].sort((a, b) => b[1] - a[1])[0]![0]
          lowest = Math.min(lowest, (ink + 0.05) / (fill + 0.05))
        }
      }
      return lowest
    },
    [boxes, width] as const,
  )

test('Play goes through the six steps by the keyboard, keeps faded words readable, and closes with Escape', async ({ page }) => {
  const read = (file: string) => JSON.parse(readFileSync(join(process.cwd(), file), 'utf8')) as unknown
  const frame = read('site/pictures/frame.json') as { width: number; parts: Record<string, number[]> }
  const board = read('src/examples/how-claude-code-works.board.json') as { scenarios: { steps: { caption: string; highlight: string[] }[] }[] }
  const steps = board.scenarios[0]!.steps
  expect(steps).toHaveLength(6)
  const seen = watch(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${origin}${SUBPATH}`)
  const play = page.getByRole('button', { name: 'Play' })
  await play.press('Enter')
  const player = page.getByRole('region', { name: 'Walkthrough: Fix a failing test' })
  for (const [i, step] of steps.entries()) {
    await expect(player).toContainText(step.caption)
    await expect(player).toContainText(`${i + 1} / 6`)
    await expect(page.locator('.step')).toHaveAttribute('src', new RegExp(`/step-${i + 1}-(?!narrow)[^/]*\\.webp$`))
    // The next picture is on its way, and the map under this one still names its link.
    if (i < 5) await expect.poll(() => seen.requests.some((u) => new RegExp(`/step-${i + 2}-[^/]*\\.webp$`).test(u))).toBe(true)
    await expect(page.getByRole('link', { name: /^The map of How Claude Code works/ })).toBeVisible()
    const faded = Object.entries(frame.parts).flatMap(([id, box]) => (step.highlight.includes(id) ? [] : [box]))
    expect(await fadedContrast(page, faded, frame.width), `step ${i + 1}`).toBeGreaterThanOrEqual(4.5)
    if (i < 5) await page.keyboard.press('Enter')
  }
  await expect(player.getByRole('button', { name: 'Done' })).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(player).toContainText('5 / 6')
  await page.keyboard.press('Escape')
  await expect(player).toBeHidden()
  await expect(play).toBeFocused()
  await expect(page.locator('.base')).toBeVisible()
  expect(seen.errors).toEqual([])
})

test('the Play bar stands on the line of the top edge of the green group, under the links and the command', async ({ page }) => {
  await page.goto(`${origin}${SUBPATH}`)
  for (const [width, height] of [
    [1211, 800],
    [1366, 768],
    [1440, 789],
    [1440, 900],
    [1920, 1000],
    [2200, 1200],
    [720, 450],
  ] as const) {
    await page.setViewportSize({ width, height })
    const places = await page.evaluate(async () => {
      const image = document.querySelector<HTMLImageElement>('.base')!
      // A new size of the window can ask for another file of the picture. It is asked for in a frame, and until it is there the image
      // is not complete.
      const frame = () => new Promise((next) => requestAnimationFrame(next))
      await frame()
      do await frame()
      while (!image.complete)
      // The line is read from the pixels of the file that the page shows: the first green one, a way in from the corner. The file and
      // not the image element, which cannot be read while the browser puts another file in it.
      const bitmap = await createImageBitmap(await (await fetch(image.currentSrc)).blob())
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
      canvas.drawImage(bitmap, 0, 0)
      const column = canvas.getImageData(Math.round(bitmap.width * 0.13), 0, 1, Math.round(bitmap.height * 0.05)).data
      let row = 0
      while (row * 4 < column.length && !(column[row * 4 + 3]! > 127 && column[row * 4 + 1]! > column[row * 4]! + 40)) row++
      const box = image.getBoundingClientRect()
      const pill = document.querySelector('.pill')!.getBoundingClientRect()
      return {
        shown: image.naturalWidth > 0,
        found: row * 4 < column.length,
        line: box.top + (row / bitmap.height) * box.height,
        pill: pill.top,
        command: document.querySelector('.command')!.getBoundingClientRect().bottom,
        links: document.querySelector('nav')!.getBoundingClientRect().bottom,
      }
    })
    expect(places.shown, `the picture does not show at ${width}`).toBe(true)
    expect(places.found, `${width}`).toBe(true)
    expect(Math.abs(places.pill - places.line), `the Play bar is off the line at ${width}`).toBeLessThanOrEqual(1)
    expect(places.pill - places.links, `the Play bar runs into the links at ${width}x${height}`).toBeGreaterThanOrEqual(12)
    // Where the words stand over the map, the bar does not touch the command.
    if (width < 1360) expect(places.pill - places.command, `${width}`).toBeGreaterThanOrEqual(11.5)
  }
})

test('in a small window each step has its cards in the window, and cuts none at a side', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 450 })
  await page.goto(`${origin}${SUBPATH}`)
  await page.getByRole('button', { name: 'Play' }).click()
  const { width, parts } = JSON.parse(readFileSync(join(process.cwd(), 'site/pictures/frame.json'), 'utf8')) as {
    width: number
    parts: Record<string, [number, number, number, number]>
  }
  for (let step = 1; step <= 6; step++) {
    await expect(page.locator('.step')).toHaveAttribute('src', new RegExp(`/step-${step}-narrow-`))
    const map = (await page.locator('.map').boundingBox())!
    const cut = Object.entries(parts).filter(([, [x, , w]]) => {
      const [left, right] = [map.x + (x * map.width) / width, map.x + ((x + w) * map.width) / width]
      return right > 0.5 && left < 719.5 && (left < 15.5 || right > 704.5)
    })
    expect(
      cut.map(([id]) => id),
      `step ${step}`,
    ).toEqual([])
    await page.keyboard.press('ArrowRight')
  }
})

test('scrolling while Play runs does not move the walkthrough, and closing it puts the page back', async ({ page }) => {
  const scrolled = () => page.evaluate(() => scrollY)
  const next = page.getByRole('region', { name: 'Walkthrough: Fix a failing test' }).getByRole('button', { name: 'Next' })

  // The map has room on this page: it stays where it is, and the page scrolls under the bar.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${origin}${SUBPATH}`)
  await page.getByRole('button', { name: 'Play' }).click()
  const width = (await page.locator('.map').boundingBox())!.width
  await page.mouse.wheel(0, 300)
  await expect.poll(scrolled).toBe(300)
  await next.click()
  await expect(page.locator('.step')).toHaveAttribute('src', /\/step-2-/)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  expect((await page.locator('.map').boundingBox())!.width).toBe(width)
  await page.keyboard.press('Escape')
  expect(await scrolled()).toBe(0)

  // It does not have room here: the walkthrough takes the window, with the pictures of this layout, and the page stands still.
  await page.setViewportSize({ width: 1211, height: 800 })
  await page.evaluate(() => scrollTo(0, 40))
  await page.getByRole('button', { name: 'Play' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeHidden()
  await expect(page.locator('.step')).toHaveAttribute('src', /\/step-1-narrow-/)
  await page.mouse.move(600, 300)
  const before = await scrolled()
  await page.mouse.wheel(0, 500)
  await page.keyboard.press('PageDown')
  await next.click()
  await expect(page.locator('.step')).toHaveAttribute('src', /\/step-2-narrow-/)
  expect(await scrolled()).toBe(before)
  await page.keyboard.press('Escape')
  expect(await scrolled()).toBe(40)
  await expect(page.getByRole('button', { name: 'Play' })).toBeInViewport()
})

test('without script the page still shows the words, the command, the map and the links', async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  await page.goto(`${origin}${SUBPATH}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.getByText('npx @snitilf/anatomy')).toBeVisible()
  await expect(page.getByRole('img', { name: /^The map of How Claude Code works/ })).toBeVisible()
  for (const name of ['GitHub', 'Documentation', 'Open the full demo']) await expect(page.getByRole('link', { name }).first()).toBeVisible()
  // A button that would do nothing is not shown.
  await expect(page.getByRole('button')).toHaveCount(0)
  await context.close()
})
