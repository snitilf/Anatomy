import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from './test.ts'
import { watch } from './helpers.ts'

// The release zip is one folder: the build, the server, the command, and `README-run.txt`.
// This spec stages that folder the way the release workflow does, starts the server the way the instructions say, and opens each example.
const EXAMPLES = ['How Claude Code works', 'How Anatomy works', 'How a language model works']
const VERSION = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version
const BUILD = 'dist-release'
const OUT = 'release-test'
const FOLDER = join(OUT, `anatomy-${VERSION}`)

// The tests share one build and one server from `beforeAll`, so they stay in one worker.
test.describe.configure({ mode: 'default' })

let server: ChildProcess
/** The server writes its state and its tickets here, and never into the app data folder of the person who runs the tests. */
let home: string
let origin: string

test.beforeAll(async () => {
  test.setTimeout(180_000)
  rmSync(OUT, { recursive: true, force: true })
  execFileSync('npm', ['run', 'build', '--', '--outDir', BUILD, '--emptyOutDir'], { stdio: 'pipe', timeout: 150_000 })
  execFileSync(process.execPath, ['scripts/package-release.ts', '--dist', BUILD, '--out', OUT], { stdio: 'pipe' })
  // Port 0 lets the system pick a free port. The instructions use the default, 4173.
  home = mkdtempSync(join(tmpdir(), 'anatomy-release-home-'))
  server = spawn(process.execPath, ['serve.mjs', '0'], { cwd: FOLDER, env: { ...process.env, ANATOMY_HOME: home } })
  let out = ''
  origin = await new Promise<string>((resolve, reject) => {
    server.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString()
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(out)
      if (found) resolve(found[0])
    })
    server.once('exit', () => reject(new Error(`the server stopped: ${out}`)))
  })
})

test.afterAll(() => {
  server?.kill()
  if (home) rmSync(home, { recursive: true, force: true })
  rmSync(OUT, { recursive: true, force: true })
  rmSync(BUILD, { recursive: true, force: true })
})

test('the folder holds the build, the server, the command, the instructions, the README, and the license, and nothing else', () => {
  const listing = readdirSync(FOLDER).sort()
  expect(listing).toEqual([
    'LICENSE',
    'README-run.txt',
    'README.md',
    'bridge.mjs',
    'copies.mjs',
    'dist',
    'home.mjs',
    'launch.mjs',
    'lifecycle.mjs',
    'package.json',
    'serve.mjs',
    'tickets.mjs',
  ])
})

test('the page loads from the folder server, with its own files only', async ({ page }) => {
  const seen = watch(page)
  await page.goto(origin)
  await expect(page.getByRole('heading', { level: 1, name: 'See your project as a map.' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("connect-src 'self'")
  expect(seen.errors).toEqual([])
  expect(seen.failed).toEqual([])
  expect(seen.requests.filter((u) => !u.startsWith('data:') && !u.startsWith(`${origin}/`))).toEqual([])
})

test('the page of the folder server has one bridge token, and the bridge answers it', async ({ page, request }) => {
  await page.goto(origin)
  const meta = page.locator('meta[name="anatomy-bridge"]')
  await expect(meta).toHaveCount(1)
  const token = (await meta.getAttribute('content')) ?? ''
  expect(token).toMatch(/^[0-9a-f]{64}$/)
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("connect-src 'self'")
  expect((await request.get(`${origin}/__anatomy/bridge`)).status()).toBe(403)
  expect((await request.get(`${origin}/__anatomy/bridge`, { headers: { 'x-anatomy-bridge': token } })).status()).toBe(204)
  // The file on disk is the build, with no token and the closed policy.
  expect(readFileSync(join(FOLDER, 'dist', 'index.html'), 'utf8')).not.toContain('anatomy-bridge')
})

for (const example of EXAMPLES) {
  test(`${example} opens from the folder server with no error, no violation, and no outside request`, async ({ page }) => {
    const seen = watch(page)
    await page.goto(origin)
    await page.getByRole('button', { name: example, exact: true }).click()
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('heading', { level: 2, name: example })).toBeVisible()
    await page.evaluate(() => document.fonts.ready)
    await page.waitForLoadState('networkidle')
    expect(seen.errors).toEqual([])
    expect(seen.failed).toEqual([])
    // The map and the board load as scripts of their own, relative to the page.
    expect(seen.requests.some((u) => /\/Canvas-[^/]*\.js$/.test(u))).toBe(true)
    expect(seen.requests.some((u) => /\/[^/]*\.board-[^/]*\.js$/.test(u))).toBe(true)
    // Apple devices draw with their system font and never ask for Inter.
    expect(seen.requests.some((u) => /\.woff2$/.test(u))).toBe(process.platform !== 'darwin')
    expect(seen.requests.filter((u) => !u.startsWith('data:') && !u.startsWith('blob:') && !u.startsWith(`${origin}/`))).toEqual([])
  })
}

test('the icon comes from the folder, not from a site root that the zip does not have', async ({ page, request }) => {
  await page.goto(origin)
  const html = await (await request.get(origin)).text()
  expect(html).toContain('href="./favicon.svg"')
  expect((await request.get(`${origin}/favicon.svg`)).status()).toBe(200)
})

test('the install manifest and its icons load from the folder, with the right types', async ({ page, request }) => {
  await page.goto(origin)
  const href = await page.locator('link[rel="manifest"]').evaluate((el: HTMLLinkElement) => el.href)
  expect(href).toBe(`${origin}/manifest.webmanifest`)
  const response = await request.get(href)
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('application/manifest+json')
  const manifest = (await response.json()) as { icons: { src: string }[] }
  expect(manifest.icons.length).toBeGreaterThanOrEqual(2)
  for (const icon of manifest.icons) {
    const file = await request.get(new URL(icon.src, href).href)
    expect(file.status(), icon.src).toBe(200)
    expect(file.headers()['content-type']).toBe('image/png')
  }
})
