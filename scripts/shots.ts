/// <reference lib="dom" />
// Takes a picture of each main screen of the app, to look at after a visual change. On demand only; CI never runs it.
//
//   npm run shots
//
// It builds the app, serves the build on the loopback interface, and opens the built-in Claude Code harness example in Chrome.
// For light and dark, at 1440x900 and 1024x768, it writes one picture per screen into `shots/` (ignored by git), named
// `<theme>-<width>x<height>-<screen>.png`. Pass `--out <folder>` to write somewhere else.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium, type Page } from '@playwright/test'
import { build, preview } from 'vite'

const SIZES = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
] as const
const SCHEMES = ['light', 'dark'] as const
const EXAMPLE = /^How the Claude Code harness works$/
const WALKTHROUGH = 'Fix a failing test'
/** The key that the first-run hint on the map sets once it has been seen. */
const HINT_KEY = 'anatomy:map-hint-seen'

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

async function main() {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: 'string' } } })
  const outDir = resolve(root, values.out ?? 'shots')
  const dist = mkdtempSync(join(tmpdir(), 'anatomy-shots-'))
  let server: Awaited<ReturnType<typeof preview>> | undefined
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
  let count = 0
  try {
    mkdirSync(outDir, { recursive: true })
    browser = await chromium.launch({ channel: 'chrome' })
    await build({ root, logLevel: 'warn', build: { outDir: dist, emptyOutDir: true } })
    server = await preview({ root, logLevel: 'warn', build: { outDir: dist }, preview: { host: '127.0.0.1', port: 0, strictPort: false } })
    const address = server.httpServer.address()
    const port = typeof address === 'object' && address ? address.port : 0
    for (const colorScheme of SCHEMES) {
      for (const { width, height } of SIZES) {
        const context = await browser.newContext({
          baseURL: `http://127.0.0.1:${port}`,
          viewport: { width, height },
          deviceScaleFactor: 1,
          colorScheme,
          reducedMotion: 'reduce',
        })
        await context.addInitScript((key) => window.localStorage.setItem(key, '1'), HINT_KEY)
        // Nothing stored means dark, so each picture chooses its theme.
        await context.addInitScript((theme) => window.localStorage.setItem('anatomy:theme', theme), colorScheme)
        const page = await context.newPage()
        await visit(page, async (screen) => {
          await settle(page, width, height)
          await page.screenshot({ path: join(outDir, `${colorScheme}-${width}x${height}-${screen}.png`) })
          count++
        })
        await context.close()
      }
    }
    console.log(`${count} pictures in ${outDir}`)
  } finally {
    await Promise.allSettled([browser?.close(), server?.close()])
    rmSync(dist, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
