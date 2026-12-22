import { mkdirSync, readFileSync } from 'node:fs'
import { open } from './helpers.ts'
import { expect, test } from './test.ts'
import type { Page } from '@playwright/test'

const SIXTY = 'e2e/fixtures/sixty-parts.board.json'
const SHORTENER = 'e2e/fixtures/url-shortener.board.json'
const SHOTS = process.env.CSP_SHOTS
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

const policy = async (page: Page) => page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')

test('the served page carries the policy, and it names no frame-ancestors', async ({ page }) => {
  await page.goto('/')
  const content = await policy(page)
  expect(content).toBe(
    "default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
  )
  expect(content).not.toContain('frame-ancestors')
})

test('a request to another origin from the page is blocked', async ({ page, violations }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    try {
      await fetch('http://127.0.0.1:9/ping', { mode: 'no-cors' })
      return 'sent'
    } catch {
      return 'blocked'
    }
  })
  expect(result).toBe('blocked')
  await expect.poll(() => violations.list.length).toBeGreaterThan(0)
  expect(violations.take().map((v) => v.directive)).toContain('connect-src')
})

test("the built file keeps connect-src 'none'", () => {
  const built = readFileSync('dist/index.html', 'utf8')
  expect(built).toContain('connect-src &#39;none&#39;')
  expect(built).not.toContain('anatomy-bridge')
})

test('a bridge call with no token is refused', async ({ page }) => {
  await page.goto('/')
  expect(await page.evaluate(() => fetch('/__anatomy/bridge').then((r) => r.status))).toBe(403)
})

test('the bridge sends no cross-origin permission, and the server of the page does not either', async ({ page, request }) => {
  await page.goto('/')
  const token = await page.locator('meta[name="anatomy-bridge"]').getAttribute('content')
  expect(token).toMatch(/^[0-9a-f]{64}$/)
  const origin = { origin: 'http://localhost:9' }
  for (const reply of [
    await request.fetch('/__anatomy/bridge', { method: 'OPTIONS', headers: origin }),
    await request.fetch('/__anatomy/bridge', { headers: origin }),
    await request.fetch('/', { headers: origin }),
  ]) {
    expect(Object.keys(reply.headers()).filter((name) => name.startsWith('access-control-'))).toEqual([])
  }
  expect((await request.fetch('/__anatomy/bridge', { method: 'OPTIONS', headers: origin })).status()).toBe(405)
  expect((await request.fetch('/__anatomy/bridge', { headers: { ...origin, 'x-anatomy-bridge': token ?? '' } })).status()).toBe(403)
  expect((await request.fetch('/')).headers()['x-frame-options']).toBe('DENY')
})

test('an inline script is blocked', async ({ page, violations }) => {
  await page.goto('/')
  const ran = await page.evaluate(() => {
    const s = document.createElement('script')
    s.textContent = 'window.__inline = true'
    document.head.append(s)
    return (window as unknown as { __inline?: boolean }).__inline === true
  })
  expect(ran).toBe(false)
  await expect.poll(() => violations.list.length).toBeGreaterThan(0)
  expect(violations.take().map((v) => v.directive)).toContain('script-src-elem')
})

test('the icon of the page loads under the policy, as an image of the origin of the page', async ({ page }) => {
  await page.goto('/')
  const loaded = await page.evaluate(async () => {
    const img = new Image()
    img.src = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href
    await img.decode()
    return img.naturalWidth > 0
  })
  expect(loaded).toBe(true)
  // The recorder of the suite fails this test at its end if loading the icon was a violation.
})

test('the violation recorder sees a violation', async ({ page, violations }) => {
  await page.goto('/')
  await page.evaluate(() => fetch('http://127.0.0.1:9/', { mode: 'no-cors' }).catch(() => undefined))
  await expect.poll(() => violations.list.length).toBeGreaterThan(0)
  violations.take()
})

test('the page has no inline script', async ({ page }) => {
  await page.goto('/')
  expect(await page.evaluate(() => [...document.scripts].filter((s) => !s.src).length)).toBe(0)
})

test('toasts, hover, and bundle highlights still render', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  // A toast: Tidy layout on a board that is laid out already says so in one.
  await open(page, SHORTENER)
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill('Tidy layout')
  await page.keyboard.press('Enter')
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: 'The layout is already tidy' })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveAttribute('data-mounted', 'true')
  await toast.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  // The injected sheet of the toast library is applied: the toast is a positioned, rounded box.
  const look = await toast.evaluate((el) => {
    const s = getComputedStyle(el)
    return { position: s.position, radius: Number.parseFloat(s.borderTopLeftRadius) }
  })
  expect(look.position).toBe('absolute')
  expect(look.radius).toBeGreaterThan(0)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/toast.png` })

  // The hover of a card: the style rule of the canvas steps the other lines back and lifts its own.
  await open(page, SHORTENER)
  const card = page.locator('.react-flow__node-card').first()
  await card.hover()
  const rules = await page
    .locator('[data-hover-scope] > style')
    .first()
    .evaluate((el) => el.textContent ?? '')
  expect(rules).toContain('[data-ends~=')
  // The step back is a short transition, so wait until the other lines have moved.
  await expect
    .poll(async () => new Set(await page.locator('[data-hover-scope] [data-ends]').evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity))).size)
    .toBeGreaterThan(1)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/hover.png` })
})

test('a bundle highlight renders', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, SIXTY)
  const unit = page.locator('[data-unit]:has(button[aria-label$="Show them."])').first()
  const at = await unit.locator('path[data-hit]').evaluate((path: SVGPathElement) => {
    const m = path.getScreenCTM()!
    const owner = path.closest('[data-unit]')!
    const total = path.getTotalLength()
    for (const t of [0.25, 0.75, 0.4, 0.6, 0.1, 0.9, 0.5]) {
      const p = path.getPointAtLength(total * t)
      const x = p.x * m.a + m.e
      const y = p.y * m.d + m.f
      if (owner.contains(document.elementFromPoint(x, y))) return { x, y }
    }
    return undefined
  })
  expect(at).toBeDefined()
  const before = await unit.locator('path[data-bundle]').evaluate((p) => Number.parseFloat(getComputedStyle(p).strokeWidth))
  await page.mouse.move(at!.x, at!.y)
  await expect(page.locator('[data-bundle-tip][data-show]')).toBeVisible()
  // The width eases, so it is read until it is there.
  const after = () => unit.locator('path[data-bundle]').evaluate((p) => Number.parseFloat(getComputedStyle(p).strokeWidth))
  await expect.poll(after).toBeGreaterThan(before)
  await page.mouse.click(at!.x, at!.y)
  // The selected bundle is lifted by the style rule of the canvas.
  await expect(page.locator('[data-hover-scope] > style').nth(1)).toBeAttached()
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/bundle.png` })
})
