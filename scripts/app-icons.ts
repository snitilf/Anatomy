// Draws the install icons of the app, `public/icon-192.png` and `public/icon-512.png`, from `public/favicon.svg`.
//
//   node scripts/app-icons.ts
//
// The mark sits on a light tile with rounded corners, so it reads in a Dock and in a window title bar.
// The color of the tile is the ground of the map in the light theme (`--bg` in src/styles/tokens.css).
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'

const root = resolve(import.meta.dirname, '..')
const SIZES = [192, 512] as const
/** `--bg` of the light theme. */
const GROUND = '#fafafa'
/** The share of the tile that holds the mark. */
const MARK = 0.62
/** The corner radius, as a share of the tile. */
const RADIUS = 0.22

const mark = readFileSync(resolve(root, 'public/favicon.svg'), 'utf8').replace(
  /<svg[^>]*>/,
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="100%" height="100%">',
)

const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const size of SIZES) {
    const page = await browser.newPage({ viewport: { width: size, height: size } })
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}</style>
       <div style="width:${size}px;height:${size}px;background:${GROUND};border-radius:${size * RADIUS}px;display:grid;place-items:center">
         <div style="width:${size * MARK}px;height:${size * MARK}px">${mark}</div>
       </div>`,
    )
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } })
    writeFileSync(resolve(root, `public/icon-${size}.png`), png)
    await page.close()
  }
} finally {
  await browser.close()
}
