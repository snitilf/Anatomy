/// <reference lib="dom" />
import { readFile, writeFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { nextFrame, open, pickPart } from './helpers.ts'

/* The top bar is one quiet surface: no box inside a box, Search is a quiet button, and where you are is a dot and two names. */

const REFUND = 'e2e/fixtures/refund-approval.board.json'
const where = (page: Page) => page.getByRole('navigation', { name: 'Where you are' })
const CLEAR = 'rgba(0, 0, 0, 0)'

test('Search has no line and no fill at rest, and its shortcut is plain text', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const search = page.getByRole('banner').getByRole('button', { name: /^Search/ })
  const look = await search.evaluate((el) => {
    const s = getComputedStyle(el)
    return { border: s.borderTopWidth, borderColor: s.borderTopColor, background: s.backgroundColor, keys: el.querySelectorAll('kbd').length }
  })
  expect(look.background).toBe(CLEAR)
  expect(look.borderColor === CLEAR || look.border === '0px').toBe(true)
  expect(look.keys).toBe(0)
  const hint = await search
    .locator('span')
    .last()
    .evaluate((el) => ({ text: el.textContent, background: getComputedStyle(el).backgroundColor, border: getComputedStyle(el).borderTopWidth }))
  expect(hint.text).toMatch(/K$/)
  expect(hint.background).toBe(CLEAR)
  expect(hint.border).toBe('0px')
})

test('Send to agent is only as wide as its words, with the inset of a button on each side', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  const send = page.getByRole('banner').getByRole('button', { name: /^Send to agent/ })
  const fit = await send.evaluate((el) => {
    const s = getComputedStyle(el)
    const range = document.createRange()
    range.selectNodeContents(el)
    const words = range.getBoundingClientRect()
    return {
      width: el.getBoundingClientRect().width,
      words: words.width,
      inset: parseFloat(s.paddingLeft) + parseFloat(s.paddingRight),
      border: parseFloat(s.borderLeftWidth) + parseFloat(s.borderRightWidth),
    }
  })
  expect(fit.inset).toBe(24)
  expect(Math.abs(fit.width - (fit.words + fit.inset + fit.border))).toBeLessThanOrEqual(1)
})

test('nothing in the bar is a box inside a box', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await page.locator('.react-flow__node-card').first().click()
  await expect(where(page)).toBeVisible()
  const found = await page.getByRole('banner').evaluate((header) => {
    const clear = 'rgba(0, 0, 0, 0)'
    const own = (el: Element) => {
      const s = getComputedStyle(el)
      const line = (['top', 'right', 'bottom', 'left'] as const).some(
        (side) => parseFloat(s.getPropertyValue(`border-${side}-width`)) > 0 && s.getPropertyValue(`border-${side}-color`) !== clear,
      )
      return line || s.backgroundColor !== clear
    }
    const out: string[] = []
    for (const el of header.querySelectorAll('*')) {
      if (!own(el) || el.getBoundingClientRect().width === 0) continue
      for (let up = el.parentElement; up && up !== header; up = up.parentElement) if (own(up)) out.push(`${el.className} in ${up.className}`)
    }
    return out
  })
  expect(found).toEqual([])
})

test('a part selection shows the dot of its group and both names, and the dot is a mark fill', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, REFUND)
  await pickPart(page, 'policy-check')
  await expect(where(page).getByRole('button', { name: 'Refund logic' })).toBeVisible()
  await expect(where(page).getByRole('button', { name: 'Policy check' })).toBeVisible()
  const dot = await where(page).evaluate((nav) => {
    const el = nav.querySelector('[data-group-dot]')!
    const hue = el.getAttribute('data-hue')!
    const paint = (token: string) => {
      const probe = document.createElement('span')
      probe.style.backgroundColor = `var(${token})`
      document.body.appendChild(probe)
      const value = getComputedStyle(probe).backgroundColor
      probe.remove()
      return value
    }
    const r = el.getBoundingClientRect()
    return {
      background: getComputedStyle(el).backgroundColor,
      mark: paint(`--group-mark-${hue}`),
      line: paint(`--group-line-${hue}`),
      size: [r.width, r.height],
    }
  })
  expect(dot.background).toBe(dot.mark)
  expect(dot.size).toEqual([8, 8])
})

for (const width of [1440, 1211, 720]) {
  test(`very long names fit the bar at ${width}px and nothing overlaps or spills`, async ({ page }, testInfo) => {
    const long = 'The longest name of a thing that the schema will allow, wide'
    const board = JSON.parse(await readFile(REFUND, 'utf8')) as { title: string; groups: { label: string }[]; components: { id: string; label: string }[] }
    board.title = long
    for (const g of board.groups) g.label = long
    for (const c of board.components) if (c.id === 'policy-check') c.label = long
    const file = testInfo.outputPath('long.board.json')
    await writeFile(file, JSON.stringify(board))
    await page.setViewportSize({ width, height: 800 })
    await open(page, file)
    await pickPart(page, 'policy-check')
    await nextFrame(page)
    await nextFrame(page)
    const found = await page.getByRole('banner').evaluate((header) => {
      const items = [...header.querySelectorAll<HTMLElement>('button, [data-group-dot]')].filter((el) => el.getBoundingClientRect().width > 0)
      const rects = items.map((el) => ({ name: el.getAttribute('aria-label') ?? el.textContent?.trim().slice(0, 12) ?? '', r: el.getBoundingClientRect() }))
      const out: string[] = []
      for (const [i, a] of rects.entries())
        for (const b of rects.slice(i + 1))
          if (a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 0.5 && b.r.top < a.r.bottom - 0.5)
            out.push(`${a.name} / ${b.name}`)
      for (const { name, r } of rects) if (r.right > window.innerWidth + 0.5 || r.left < -0.5) out.push(`${name} is out of the window`)
      if (header.scrollWidth > header.clientWidth) out.push('the bar scrolls sideways')
      return out
    })
    expect(found).toEqual([])
  })
}
