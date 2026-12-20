/// <reference lib="dom" />
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'

/** The color the top bar paints, as hex, so the theme color of the page is held to what the page looks like. */
const frame = (page: Page) =>
  page.evaluate(() => {
    const paint = document.createElement('canvas').getContext('2d')!
    paint.fillStyle = getComputedStyle(document.querySelector('header')!).backgroundColor
    paint.fillRect(0, 0, 1, 1)
    const [r, g, b] = paint.getImageData(0, 0, 1, 1).data
    return `#${[r, g, b].map((channel) => channel!.toString(16).padStart(2, '0')).join('')}`
  })

test.describe('the icon of the page', () => {
  test('is an SVG file that loads, with no rule for the color scheme', async ({ page, request }) => {
    await page.goto('/')
    const href = await page.locator('link[rel="icon"]').getAttribute('href')
    expect(href).toBeTruthy()
    expect(href).not.toMatch(/^data:/)
    const type = await page.locator('link[rel="icon"]').getAttribute('type')
    expect(type).toBe('image/svg+xml')
    const response = await request.get(new URL(href!, page.url()).href)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('image/svg+xml')
    const svg = await response.text()
    expect(svg).not.toContain('prefers-color-scheme')
  })

  test('paints only its coral, on no tile', async ({ page, request }) => {
    await page.goto('/')
    const href = await page.locator('link[rel="icon"]').getAttribute('href')
    const svg = await (await request.get(new URL(href!, page.url()).href)).text()
    // Draw the file itself, as a tab does, and read the colors it paints.
    const result = await page.evaluate(async (svg) => {
      const img = new Image()
      img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(img, 0, 0, 64, 64)
      const seen = new Set<string>()
      const data = ctx.getImageData(0, 0, 64, 64).data
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]}`)
      return { seen: [...seen], corners: [0, 63 * 4, 63 * 64 * 4, (64 * 64 - 1) * 4].map((i) => data[i + 3]) }
    }, svg)
    // One flat color on no tile, which reads on the tab bar of a system that is light or dark: every solid pixel is #cf3f27.
    expect(result.seen).toEqual(['207,63,39'])
    expect(result.corners).toEqual([0, 0, 0, 0])
  })
})

test('the theme color of the page is the color of the top bar', async ({ page }) => {
  await page.goto('/')
  const colors = await page.locator('meta[name="theme-color"]').evaluateAll((metas) => metas.map((m) => (m as HTMLMetaElement).content.toLowerCase()))
  expect(colors).toEqual([await frame(page)])
})

/** The colors the mark is drawn in, as hex, beside the text color. */
const markColors = (mark: Locator) =>
  mark.evaluate((el) => {
    const c = document.createElement('canvas').getContext('2d')!
    const hex = (v: string) => {
      c.fillStyle = v
      return c.fillStyle
    }
    const root = getComputedStyle(document.documentElement)
    const shapes = [...el.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon')]
    return {
      shapes: shapes.map((s) => ({ tag: s.tagName, fill: hex(getComputedStyle(s).fill), stroke: getComputedStyle(s).stroke })),
      fg: hex(root.getPropertyValue('--fg')),
    }
  })

test.describe('the mark beside the word Anatomy', () => {
  test(`sits on the line of the word, left of it`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    const mark = page.getByTestId('brand-mark')
    const word = page.getByRole('banner').getByText('Anatomy', { exact: true })
    await expect(mark).toBeVisible()
    const m = (await mark.boundingBox())!
    const w = (await word.boundingBox())!
    // 16 px on whole pixels: at 18 or 20 px the flat top and the baseline of the drawing fall between pixels.
    expect(m.width).toBe(16)
    expect(m.height).toBe(16)
    expect(m.x).toBe(Math.round(m.x))
    expect(m.y).toBe(Math.round(m.y))
    // Left of the word, 4 px from it (the drawing keeps 2 px of air, so the stem ends 6 px from the word), centred on the line.
    expect(w.x - (m.x + m.width)).toBeCloseTo(4, 0)
    expect(Math.abs(m.y + m.height / 2 - (w.y + w.height / 2))).toBeLessThanOrEqual(1)
    // One flat ink, the text color: never a second part.
    const colors = await markColors(mark)
    expect(colors.shapes).toEqual([{ tag: 'path', fill: colors.fg, stroke: 'none' }])
    // A picture beside a word: the screen reader says "Anatomy" once.
    await expect(mark).toHaveAttribute('aria-hidden', 'true')
  })

  test('is 16 px in the text color inside the Open menu trigger', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await page.getByRole('button', { name: /^Anatomy itself$/ }).click()
    await expect(page.getByRole('navigation', { name: 'Places' })).toBeVisible()
    const mark = page.getByRole('banner').getByTestId('brand-mark')
    await expect(mark).toBeVisible()
    const m = (await mark.boundingBox())!
    expect(m.width).toBe(16)
    expect(m.height).toBe(16)
    const colors = await markColors(mark)
    expect(colors.shapes).toEqual([{ tag: 'path', fill: colors.fg, stroke: 'none' }])
  })

  test('stays visible inside the Open menu trigger once a board is open', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: /^Anatomy itself$/ }).click()
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await expect(page.getByRole('banner').getByTestId('brand-mark')).toBeVisible()
  })
})
