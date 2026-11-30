/// <reference lib="dom" />
import { readFile } from 'node:fs/promises'
import { expect, test } from './test.ts'
import { open } from './helpers.ts'

const SHORTENER = 'e2e/fixtures/url-shortener.board.json'

test.describe('Save as SVG', () => {
  test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

  test('the command menu saves the map as a standalone SVG named after the board', async ({ page }, testInfo) => {
    await open(page, SHORTENER)
    const board = JSON.parse(await readFile(SHORTENER, 'utf8')) as {
      title: string
      components: { label: string }[]
      groups: { label: string }[]
      relationships: unknown[]
    }
    await page.keyboard.press('ControlOrMeta+k')
    const menu = page.getByRole('dialog', { name: 'Command menu' })
    const download = page.waitForEvent('download')
    await menu.getByRole('option', { name: /Save as SVG/ }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^[a-z0-9-]+\.svg$/)
    const path = testInfo.outputPath('map.svg')
    await file.saveAs(path)
    const svg = await readFile(path, 'utf8')

    // It is a real SVG with every part name, group name, and line, and nothing that leaves the file.
    expect(svg.startsWith('<svg')).toBe(true)
    for (const c of board.components) expect(svg).toContain(c.label.replace(/&/g, '&amp;'))
    for (const g of board.groups) expect(svg).toContain(g.label.replace(/&/g, '&amp;'))
    expect(svg.match(/class="line"/g)?.length).toBe(board.relationships.length)
    expect(svg).not.toMatch(/href|url\(|<script|<image|<foreignObject/i)

    // A browser renders it as a picture of the map.
    const rendered = await page.evaluate(async (text) => {
      const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml' }))
      const image = new Image()
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('The SVG did not load as a picture.'))
        image.src = url
      })
      URL.revokeObjectURL(url)
      return { width: image.naturalWidth, height: image.naturalHeight }
    }, svg)
    expect(rendered.width).toBeGreaterThan(400)
    expect(rendered.height).toBeGreaterThan(300)

    // The menu closes and a toast says it is done.
    await expect(menu).toBeHidden()
    await expect(page.locator('[data-sonner-toast]')).toContainText('Downloaded')
  })

  test('the keyboard finds it by typing and runs it with Enter', async ({ page }) => {
    await open(page, SHORTENER)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill('svg')
    const download = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    expect((await download).suggestedFilename()).toMatch(/\.svg$/)
  })
})
