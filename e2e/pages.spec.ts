import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { serveUnderSubpath, type Served } from '../scripts/lib/subpathServer.ts'
import { expect, test } from './test.ts'
import { watch } from './helpers.ts'

// The hosted copy lives at https://snitilf.github.io/Anatomy/, so every file of it must load from under /Anatomy/ and nothing from the site root.
// This spec builds the app the way the Pages workflow does (`npm run build`, the same build as the release zip) and serves the result under that subpath on loopback.
const SUBPATH = '/Anatomy/'
const EXAMPLES = [
  { name: /^How the Claude Code harness works$/, title: 'How the Claude Code harness works' },
  { name: /^Anatomy itself$/, title: 'Anatomy: how a board becomes a map' },
  { name: /^How a large language model like Opus 5.5 works$/, title: 'How a large language model like Opus 5.5 works' },
]

// The tests share one build and one server from `beforeAll`, so they stay in one worker.
test.describe.configure({ mode: 'default' })

let server: Served
let origin: string

test.beforeAll(async () => {
  test.setTimeout(180_000)
  execFileSync('npm', ['run', 'build', '--', '--outDir', 'dist-pages', '--emptyOutDir'], { cwd: process.cwd(), stdio: 'pipe', timeout: 150_000 })
  server = await serveUnderSubpath(join(process.cwd(), 'dist-pages'), SUBPATH)
  origin = `http://127.0.0.1:${(server.address as AddressInfo).port}`
})

test.afterAll(async () => {
  await server?.close()
})

test('the server serves the subpath only, so a path that assumes the site root is a miss', async ({ request }) => {
  expect((await request.get(`${origin}${SUBPATH}`)).status()).toBe(200)
  expect((await request.get(`${origin}${SUBPATH}theme.js`)).status()).toBe(200)
  expect((await request.get(`${origin}/`)).status()).toBe(404)
  expect((await request.get(`${origin}/theme.js`)).status()).toBe(404)
})

test('the built page points at its own files under the subpath', async ({ page }) => {
  await page.goto(`${origin}${SUBPATH}`)
  // The resolved addresses: the page may add links of its own (for the map and the boards) after it loads.
  const urls = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]')].map((el) => ('src' in el ? el.src : el.href)),
  )
  const own = urls.filter((u) => !u.startsWith('data:'))
  expect(own.length).toBeGreaterThan(2)
  expect(own.filter((u) => !u.startsWith(`${origin}${SUBPATH}`))).toEqual([])
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("connect-src 'none'")
})

test('the hosted copy has no bridge: no token, and a call to its own origin is blocked', async ({ page, violations }) => {
  await page.goto(`${origin}${SUBPATH}`)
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
  await page.goto(`${origin}${SUBPATH}`)
  const href = await page.locator('link[rel="icon"]').evaluate((el: HTMLLinkElement) => el.href)
  expect(href.startsWith(`${origin}${SUBPATH}`)).toBe(true)
  const response = await request.get(href)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('image/svg+xml')
  // A path from the site root is a miss on the hosted copy, so the page must not ask for one.
  expect((await request.get(`${origin}/favicon.svg`)).status()).toBe(404)
})

test('the install manifest and its icons load from under the subpath, with the right types', async ({ page, request }) => {
  await page.goto(`${origin}${SUBPATH}`)
  const href = await page.locator('link[rel="manifest"]').evaluate((el: HTMLLinkElement) => el.href)
  expect(href).toBe(`${origin}${SUBPATH}manifest.webmanifest`)
  const response = await request.get(href)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('application/manifest+json')
  const manifest = (await response.json()) as { start_url: string; scope: string; icons: { src: string }[] }
  // Both are resolved against the manifest, so under the subpath they land on the subpath and not on the site root.
  expect(new URL(manifest.start_url, href).href).toBe(`${origin}${SUBPATH}`)
  expect(new URL(manifest.scope, href).href).toBe(`${origin}${SUBPATH}`)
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
    await page.goto(`${origin}${SUBPATH}`)
    // The theme file in the head loaded from the subpath and set the theme.
    await expect(page.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/)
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
    const outside = seen.requests.filter((u) => !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith(`${origin}${SUBPATH}`))
    expect(outside).toEqual([])
    // The violation fixture of `test.ts` fails the test at its end if the policy was broken at any point.
  })
}
