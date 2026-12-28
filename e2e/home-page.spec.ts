/// <reference lib="dom" />
import { spawn, type ChildProcess } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual, stripVTControlCharacters } from 'node:util'
import type { Locator, Page } from '@playwright/test'
import { ticketStore } from '../scripts/release/tickets.mjs'
import { holdEach } from './holdEach.ts'
import { expect, test } from './test.ts'

// The home page is the page with no board on it: a wall of the user's maps, or a welcome when there is none.
// It runs against a server of its own that takes tickets, as recent-folders.spec.ts does, so the folders are real ones.
const FIXTURE = 'e2e/fixtures/url-shortener.board.json'
const WELCOME = 'See your project as a map.'
const WALL = 'Your maps'

// Each test starts a server with a home of its own, so no test sees the folders of another.
let server: ChildProcess
let origin: string
let home: string
let code: string

test.beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'anatomy-page-home-'))
  code = await realpath(await mkdtemp(join(tmpdir(), 'anatomy-page-code-')))
  // The lock of Vite keeps one preview server for a project, which the shared one is.
  server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', '0', '--strictPort', '--bypass-lock'], {
    env: { ...process.env, ANATOMY_HOME: home },
  })
  let out = ''
  origin = await new Promise<string>((resolve, reject) => {
    server.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString()
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(stripVTControlCharacters(out))
      if (found) resolve(found[0])
    })
    server.stderr?.on('data', (chunk: Buffer) => (out += chunk.toString()))
    server.once('exit', () => reject(new Error(`the server stopped: ${out}`)))
  })
})

test.afterEach(async () => {
  server?.kill()
  for (const folder of [home, code]) await rm(folder, { recursive: true, force: true, maxRetries: 5 })
})

/** A project folder with the fixture board under a title of its own, with a board that is not one, or with no board. */
async function project(name: string, board: 'map' | 'none' | 'broken' = 'map'): Promise<string> {
  const path = join(code, name)
  await mkdir(join(path, '.anatomy'), { recursive: true })
  const file = join(path, '.anatomy', 'board.json')
  if (board === 'broken') await writeFile(file, '{ "not": "a board" }')
  if (board !== 'map') return path
  await cp(FIXTURE, file)
  const id = name.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
  await writeFile(file, JSON.stringify({ ...(JSON.parse(await readFile(FIXTURE, 'utf8')) as object), id, title: `The map of ${name}` }))
  return path
}

const issue = (path: string) => ticketStore(home).issue(path)
const main = (page: Page) => page.getByRole('main')
const title = (page: Page, name: string) => main(page).getByRole('heading', { level: 1, name })
const cards = (page: Page) => main(page).locator('[data-card]')
const card = (page: Page, name: string) => main(page).getByRole('button', { name: `Open ${name}`, exact: true })
/** The picture on a card. Its parts are drawn as one path. */
const drawn = (of: Locator) => of.locator('svg path[data-outline-cards]')

/** Opens a folder the way the command does, and waits for what the page shows of it. */
async function launch(page: Page, path: string, shows: 'map' | 'none' | 'broken' = 'map') {
  await page.goto(`${origin}/#open=${await issue(path)}`)
  if (shows === 'map') await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  else await expect(title(page, shows === 'none' ? `${name(path)} has no board yet.` : `The board of ${name(path)} cannot be read.`)).toBeVisible()
  // The list is written beside the load, so a page that leaves at once may not be on it.
  await expect.poll(() => listed(page)).toContain(JSON.stringify(path))
  await page.goto('about:blank')
}

/** The list of recent folders, as the browser keeps it. */
const listed = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const request = indexedDB.open('anatomy')
        request.onsuccess = () => {
          const read = request.result.transaction('meta').objectStore('meta').get('recentFolders')
          read.onsuccess = () => {
            request.result.close()
            resolve(JSON.stringify(read.result ?? []))
          }
        }
      }),
  )

const name = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** The home page as a new tab gets it: no folder of its own, only what the browser kept. */
async function homePage(page: Page, heading = WALL) {
  await page.goto(`${origin}/favicon.svg`)
  await page.evaluate(() => sessionStorage.clear())
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const request = indexedDB.open('anatomy')
        request.onsuccess = () => {
          const tx = request.result.transaction('meta', 'readwrite')
          tx.objectStore('meta').delete('lastOpened')
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
        }
      }),
  )
  await page.goto(`${origin}/`)
  await expect(title(page, heading)).toBeVisible()
}

/** Nothing of the page may leave the window sideways, and no control may be cut. */
async function fits(page: Page) {
  const wide = await page.evaluate(() => {
    const window_ = document.documentElement.clientWidth
    const page_ = document.querySelector('main[data-empty]') as HTMLElement
    const cut = [...page_.querySelectorAll('button, a')]
      .filter((control) => {
        const box = control.getBoundingClientRect()
        // The scroll width also counts the unseen area around an icon that takes the click, so what the control holds has to stick out too.
        const range = document.createRange()
        range.selectNodeContents(control)
        const spills = control.scrollWidth > control.clientWidth + 1 && range.getBoundingClientRect().right > box.right + 1
        return box.width > 0 && (box.left < 0 || box.right > window_ || spills)
      })
      .map((control) => control.getAttribute('aria-label') ?? control.textContent)
    return { sideways: Math.max(document.documentElement.scrollWidth - window_, page_.scrollWidth - page_.clientWidth), cut }
  })
  expect(wide).toEqual({ sideways: 0, cut: [] })
}

const SIZES = [
  [720, 450],
  [1211, 800],
  [1440, 900],
  [1750, 1000],
  [2200, 1200],
] as const

async function fitsEverySize(page: Page) {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height })
    await fits(page)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
}

const widthOf = async (of: Locator) => Math.round(((await of.boundingBox()) ?? { width: 0 }).width)

test.beforeEach(async ({ page }) => page.setViewportSize({ width: 1440, height: 900 }))

test('with no map, the page welcomes: the examples first, then how to map a project', async ({ page }) => {
  // A new browser, with nothing kept.
  await page.goto(`${origin}/`)
  await expect(title(page, WELCOME)).toBeVisible()
  await expect(main(page)).toContainText('Your agent draws it. You explore it, question it, and mark it up.')
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveCount(1)
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(['Examples', 'Map your own project'])
  await expect(main(page).getByRole('button', { name: /^Play the first walkthrough of / })).toHaveCount(3)
  const steps = page.getByTestId('start-steps').getByRole('listitem')
  await expect(steps).toHaveCount(3)
  await expect(steps.nth(0).getByRole('button', { name: 'Copy command' })).toBeVisible()
  await expect(cards(page)).toHaveCount(0)
  await fitsEverySize(page)
})

test('with one map, the page is a wall: the command beside the title, one card as wide as the wall, then the examples', async ({ page }) => {
  await launch(page, await project('shop'))
  await homePage(page)
  await expect(main(page)).toContainText('To add one, run')
  await expect(main(page).getByRole('button', { name: 'Copy command' })).toBeVisible()
  await expect(page.getByTestId('start-steps')).toHaveCount(0)
  await expect(cards(page)).toHaveCount(1)
  await expect(drawn(cards(page).first())).toBeVisible()
  await expect.poll(() => widthOf(cards(page).first())).toBe(960)
  // It is a map to pick, and not a poster: the examples are on the screen with it.
  const whole = (await cards(page).first().boundingBox())!
  const picture = (await cards(page).first().locator('svg').first().locator('..').boundingBox())!
  expect(whole.height).toBeLessThan(450)
  // It has the shape of every other card: the drawing across the whole width, and the words in a strip under it.
  expect(picture.width).toBeGreaterThanOrEqual(whole.width - 2)
  expect(whole.y + whole.height - picture.y - picture.height).toBeLessThan(100)
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(['Examples'])
  // The examples step back: a row each that opens one, and no Play beside it.
  await expect(main(page).getByRole('region', { name: 'Examples' }).getByRole('button')).toHaveCount(3)
  await expect(main(page).getByRole('button', { name: /^Play / })).toHaveCount(0)
  await fitsEverySize(page)
})

test('the cards leave no hole beside them, and the way to add a map ends where they end', async ({ page }) => {
  for (const [i, folder] of ['one', 'two', 'three', 'four'].entries()) {
    await launch(page, await project(folder))
    await homePage(page)
    await expect(cards(page)).toHaveCount(i + 1)
    for (const width of [1211, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      const ends = await main(page).evaluate((el) => {
        const right = (of: Element) => of.getBoundingClientRect().right
        const add = [...el.querySelectorAll('p')].find((p) => p.textContent?.startsWith('To add one'))!
        const top = el.querySelector('[data-card]')!.getBoundingClientRect().top
        const row = [...el.querySelectorAll('[data-card]')].filter((c) => c.getBoundingClientRect().top === top)
        return { add: right(add), wall: right(el.querySelector('[data-card]')!.parentElement!), last: right(row.at(-1)!) }
      })
      expect(Math.abs(ends.last - ends.wall), `${i + 1} maps at ${width}: the first row fills the wall`).toBeLessThanOrEqual(1)
      expect(Math.abs(ends.add - ends.wall), `${i + 1} maps at ${width}: the line ends with the wall`).toBeLessThanOrEqual(1)
    }
  }
})

test('the drawing of a small example has the same room on every side', async ({ page }) => {
  await launch(page, await project('shop'))
  await homePage(page)
  const pictures = main(page).getByRole('region', { name: 'Examples' }).locator('[data-testid^="example-preview-"]')
  await expect(pictures).toHaveCount(3)
  for (const width of [1211, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    for (let i = 0; i < 3; i++) {
      const picture = pictures.nth(i)
      await expect(picture.locator('svg')).toBeVisible()
      const room = await picture.evaluate((el) => {
        const [out, inside] = [el.getBoundingClientRect(), el.querySelector('svg')!.getBoundingClientRect()]
        const style = getComputedStyle(el)
        return {
          left: inside.left - out.left - parseFloat(style.borderLeftWidth),
          right: out.right - inside.right - parseFloat(style.borderRightWidth),
          top: inside.top - out.top - parseFloat(style.borderTopWidth),
          bottom: out.bottom - inside.bottom - parseFloat(style.borderBottomWidth),
          width: inside.width,
        }
      })
      for (const side of ['left', 'right', 'top', 'bottom'] as const) expect(Math.abs(room[side] - 12), `${side} at ${width}`).toBeLessThanOrEqual(1)
      expect(room.width, `the drawing at ${width}`).toBeGreaterThan(100)
    }
  }
})

test('a card says which map it is, and Tab goes from the first to the last, where Enter opens one', async ({ page }) => {
  const paths = [await project('one'), await project('two'), await project('three')]
  for (const path of paths) await launch(page, path)
  await homePage(page)
  await expect(cards(page)).toHaveCount(3)
  const newestFirst = ['three', 'two', 'one']
  for (const [i, folder] of newestFirst.entries()) {
    const button = cards(page).nth(i).getByRole('button')
    await expect(button).toHaveCount(1)
    await expect(button).toHaveAccessibleName(`Open ${folder}`)
    await expect(button).toHaveAccessibleDescription(`${join(code, folder)} Opened just now`)
    await expect(drawn(button)).toBeVisible()
    await expect.poll(() => widthOf(cards(page).nth(i))).toBe(304)
  }
  await card(page, 'three').focus()
  for (const folder of newestFirst.slice(1)) {
    await page.keyboard.press('Tab')
    await expect(card(page, folder)).toBeFocused()
  }
  await fitsEverySize(page)
  await card(page, 'one').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 2, name: 'The map of one' })).toBeVisible()
})

test('a map, an example and the command answer a press, and let go when the pointer slides off', async ({ page }) => {
  await launch(page, await project('shop'))
  await homePage(page)
  await expect(drawn(card(page, 'shop'))).toBeVisible()
  await holdEach(page)
})

test('the title menu lists the other folders, the examples, the copy and Home, each one row to press on one edge', async ({ page }) => {
  for (const folder of ['alpha', 'beta', 'gamma']) await launch(page, await project(folder))
  await homePage(page)
  await card(page, 'gamma').click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  const menu = page.getByRole('dialog', { name: 'Open' })
  // An example that was opened is a board this browser keeps. Its row under Examples is the way back to it.
  await page.locator('[data-board-menu]').click()
  await menu.getByRole('button', { name: 'How Anatomy works' }).click()
  await expect(page.getByRole('complementary').getByRole('heading', { level: 2 })).toContainText('board becomes a map')
  await homePage(page)
  await card(page, 'gamma').click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await page.locator('[data-board-menu]').click()
  await expect(menu.getByRole('heading')).toHaveText(['Recent folders', 'Examples'])
  // The open folder is not in the list, and a row has no button in it: the row is the button.
  const words = await menu.getByRole('button').evaluateAll((all) => all.map((b) => b.querySelector('[data-cut]')?.textContent ?? b.textContent))
  expect(words).toEqual(['beta', 'alpha', ...(await exampleNames(page)), 'Download a copy', 'Home'])

  const rows = await menu.evaluate((panel) =>
    [...panel.querySelectorAll('button')].map((row) => {
      const glyph = row.querySelector('svg')!.getBoundingClientRect()
      const words = document.createRange()
      words.selectNodeContents(row.querySelector('[data-cut]') ?? row.lastChild!)
      const at = words.getBoundingClientRect()
      return `${Math.round(glyph.left)} ${Math.round(at.left)} ${Math.abs(Math.round((glyph.top + glyph.bottom - at.top - at.bottom) / 2))}`
    }),
  )
  expect([...new Set(rows)], 'the glyph, the words and the middle of the two are the same in every row').toHaveLength(1)
  await menu.getByRole('button', { name: 'Open alpha' }).click()
  await expect(page.getByRole('heading', { level: 2, name: 'The map of alpha' })).toBeVisible()
})

/** The names of the examples in the title menu, in its order. */
const exampleNames = (page: Page) =>
  page.getByRole('dialog', { name: 'Open' }).getByRole('region', { name: 'Examples' }).locator('[data-cut]').allTextContents()

test('the way to add a map stands on the baseline of "Your maps", wherever the two share a row', async ({ page }) => {
  await launch(page, await project('alpha'))
  await homePage(page)
  await expect(cards(page)).toHaveCount(1)
  const shared: number[] = []
  for (const width of [1440, 1211, 1024, 900, 800, 720, 640]) {
    await page.setViewportSize({ width, height: 800 })
    const rows = await main(page).evaluate(() => {
      // An empty inline box stands on the baseline of the line it is in, so its bottom is that baseline.
      const baseline = (of: Node) => {
        const probe = document.createElement('span')
        probe.style.cssText = 'display:inline-block;width:0;height:0'
        const line = document.createElement('span')
        of.parentNode!.insertBefore(line, of)
        line.append(probe, of)
        const at = probe.getBoundingClientRect().bottom
        line.replaceWith(of)
        return at
      }
      const title = document.querySelector('main h1')!
      const sentence = [...title.parentElement!.querySelectorAll('p')].find((p) => p.textContent?.startsWith('To add one'))!
      const [a, b] = [title.getBoundingClientRect(), sentence.getBoundingClientRect()]
      if (b.top >= a.bottom || a.top >= b.bottom) return undefined
      const words = [...sentence.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE)
      return { title: baseline(title.firstChild!), words: words.map(baseline), command: baseline(sentence.querySelector('code')!.firstChild!) }
    })
    if (!rows) continue
    shared.push(width)
    for (const at of [...rows.words, rows.command]) expect(Math.abs(at - rows.title), `${width} wide`).toBeLessThanOrEqual(0.5)
  }
  expect(shared).toContain(1440)
  expect(shared).toContain(1211)
})

test('thirty maps stand on one wall, newest first, and the title menu keeps the newest', async ({ page }) => {
  test.slow()
  const names = Array.from({ length: 31 }, (_, i) => `project-${String(i).padStart(2, '0')}`)
  for (const folder of names) await launch(page, await project(folder))
  // The server holds fewer folders open than the wall has, and no picture may ask with one that it let go.
  const lost: string[] = []
  page.on('response', async (response) => {
    if (response.status() === 404 && (await response.text().catch(() => '')).includes('no-root')) lost.push(response.url())
  })
  await homePage(page)
  await expect(cards(page)).toHaveCount(30)
  await expect(cards(page).first()).toContainText('project-30')
  await expect(cards(page).last()).toContainText('project-01')
  await expect(drawn(cards(page).last())).toBeAttached()
  expect(lost).toEqual([])
  await page.setViewportSize({ width: 2200, height: 1200 })
  await expect.poll(() => widthOf(main(page).locator('[data-card]').locator('..').first())).toBe(1600)
  await fitsEverySize(page)
  // The Open menu stands on a board, so one of the maps is opened first.
  await card(page, 'project-30').click()
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await page.locator('[data-board-menu]').click()
  await expect(page.getByRole('dialog', { name: 'Open' }).getByRole('button', { name: /^Open project-/ })).toHaveCount(4)
})

test('a folder with no board yet says so above the maps, and is not a card of its own', async ({ page }) => {
  await launch(page, await project('shop'))
  await page.goto(`${origin}/#open=${await issue(await project('fresh', 'none'))}`)
  await expect(title(page, 'fresh has no board yet.')).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'Copy prompt' })).toBeVisible()
  await expect(main(page).getByRole('button', { name: 'How to make a board' })).toBeVisible()
  await expect(main(page).getByRole('heading', { level: 2, name: WALL })).toBeVisible()
  await expect(cards(page)).toHaveCount(1)
  await expect(card(page, 'shop')).toBeVisible()
  await expect(page.getByTestId('start-steps')).toHaveCount(0)
  await fitsEverySize(page)
})

test('a folder whose board cannot be read says so on its card, and above the maps when it is the open one', async ({ page }) => {
  await launch(page, await project('shop'))
  await page.goto(`${origin}/#open=${await issue(await project('torn', 'broken'))}`)
  await expect(title(page, 'The board of torn cannot be read.')).toBeVisible()
  await expect(card(page, 'torn')).toContainText('This board cannot be read')
  await homePage(page)
  await expect(card(page, 'torn')).toHaveAccessibleDescription(`This board cannot be read ${join(code, 'torn')} Opened just now`)
  await expect(drawn(card(page, 'torn'))).toHaveCount(0)
  await fitsEverySize(page)
})

test('a folder that is gone says so in place of its picture, and its removal moves the focus on', async ({ page }) => {
  const paths = [await project('kept'), await project('lost'), await project('also-lost')]
  for (const path of paths) await launch(page, path)
  for (const path of paths.slice(1)) await rm(path, { recursive: true })
  await homePage(page)
  const said = `Anatomy could not find the folder at ${join(code, 'also-lost')}`
  await expect(cards(page).first()).toContainText(said)
  await expect(main(page).getByRole('button', { name: 'Open also-lost' })).toHaveCount(0)
  const remove = cards(page).first().getByRole('button', { name: 'Remove from the list' })
  await expect(remove).toHaveAccessibleDescription(new RegExp(`^${said.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  await fitsEverySize(page)
  await remove.focus()
  await page.keyboard.press('Enter')
  await expect(cards(page)).toHaveCount(2)
  await expect(cards(page).first().getByRole('button', { name: 'Remove from the list' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(cards(page)).toHaveCount(1)
  await expect(card(page, 'kept')).toBeFocused()
})

test('a page with no bridge gives no command to copy, as it could not work from here', async ({ page }) => {
  await page.route(`${origin}/`, async (route) => {
    const response = await route.fetch()
    const html = (await response.text()).replace(/<meta\s+name="anatomy-bridge"[^>]*>/, '')
    await route.fulfill({ response, body: html })
  })
  await page.goto(`${origin}/`)
  await expect(title(page, WELCOME)).toBeVisible()
  const steps = page.getByTestId('start-steps').getByRole('listitem')
  await expect(steps.nth(0)).toContainText('Install Anatomy on your computer, then run anatomy in the project folder.')
  await expect(main(page).getByRole('button', { name: 'Copy command' })).toHaveCount(0)
  await fitsEverySize(page)
})

test('a browser that blocks storage is said right under the title', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      value: {
        open: () => {
          throw new DOMException('blocked', 'SecurityError')
        },
      },
    })
  })
  await page.goto(`${origin}/`)
  await expect(title(page, WELCOME)).toBeVisible()
  const problem = main(page).getByRole('status').filter({ hasText: 'This browser blocks storage here' })
  await expect(problem).toBeVisible()
  const under = await page.evaluate(() => document.querySelector('main h1')?.nextElementSibling?.textContent)
  expect(under).toContain('This browser blocks storage here')
  await fitsEverySize(page)
})

test('at localhost, a browser with work of its own says so first, and lists that work', async ({ page }) => {
  const localhost = origin.replace('127.0.0.1', 'localhost')
  const board = JSON.parse(await readFile(FIXTURE, 'utf8')) as object
  await page.goto(`${localhost}/favicon.svg`)
  await page.evaluate(
    (kept) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('anatomy', 1)
        request.onupgradeneeded = () => {
          for (const store of ['boards', 'layers', 'meta']) request.result.createObjectStore(store)
        }
        request.onsuccess = () => {
          const tx = request.result.transaction(['boards'], 'readwrite')
          tx.objectStore('boards').put({ board: kept, savedAt: '2026-12-01T10:00:00.000Z' }, (kept as { id: string }).id)
          tx.oncomplete = () => {
            request.result.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      }),
    board,
  )
  await page.goto(`${localhost}/`)
  await expect(title(page, 'The address localhost keeps its own work.')).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Go to 127.0.0.1' })).toBeVisible()
  await expect(main(page).getByRole('heading', { level: 2, name: 'Kept in this browser' })).toBeVisible()
  const kept = cards(page)
  await expect(kept).toHaveCount(1)
  await expect(kept.getByRole('button')).toHaveCount(3)
  const [open, download, remove] = [kept.getByRole('button').nth(0), kept.getByRole('button').nth(1), kept.getByRole('button').nth(2)]
  await expect(open).toHaveAccessibleName(/^Open /)
  await expect(download).toHaveAccessibleName(/^Download /)
  await expect(remove).toHaveAccessibleName(/^Delete /)
  // Beside the card, never inside it.
  expect(await open.locator('button').count()).toBe(0)
  await expect(drawn(kept)).toBeVisible()
  await fitsEverySize(page)
})

/** Where the title and the cards stand. */
const boxes = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main h1, main [data-card]')].map((found) => {
      const { x, y, width, height } = found.getBoundingClientRect()
      return [x, y, width, height].map(Math.round)
    }),
  )

test('nothing moves when the pictures arrive', async ({ page }) => {
  for (const folder of ['one', 'two', 'three', 'four']) await launch(page, await project(folder))
  const release = await holdScripts(page)
  await homePage(page)
  await expect(cards(page)).toHaveCount(4)
  await expect(cards(page).first()).toContainText('Opened just now')
  await expect(main(page).locator('[data-card] svg')).toHaveCount(0)
  const before = await boxes(page)
  release()
  await expect(main(page).locator('[data-card] svg path[data-outline-cards]')).toHaveCount(4)
  expect(await boxes(page)).toEqual(before)
})

/** Holds back every script but the one that the page starts with, so no board code and no picture code arrives until it is let through. */
async function holdScripts(page: Page) {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/assets/*.js', async (route) => {
    if (!/\/assets\/index-[^/]+\.js$/.test(route.request().url())) await held
    await route.continue()
  })
  return () => release()
}

test('when the script of the pictures fails, each card still says which map it is, and opens it', async ({ page }) => {
  await launch(page, await project('shop'))
  await page.route('**/assets/mapPreviews-*.js', (route) => route.abort())
  const failed = page.waitForEvent('requestfailed', (request) => request.url().includes('mapPreviews'))
  await homePage(page)
  await failed
  await expect(cards(page)).toContainText('shop')
  await expect(card(page, 'shop')).toHaveAccessibleDescription(`${join(code, 'shop')} Opened just now`)
  await expect(main(page).locator('[data-card] svg')).toHaveCount(0)
  await card(page, 'shop').click()
  await expect(page.getByRole('heading', { level: 2, name: 'The map of shop' })).toBeVisible()
})

test('a click on a card before the board code has arrived opens the map when it does', async ({ page }) => {
  await launch(page, await project('shop'))
  const release = await holdScripts(page)
  await homePage(page)
  await card(page, 'shop').click()
  release()
  await expect(page.getByRole('heading', { level: 2, name: 'The map of shop' })).toBeVisible()
})

test('a picture shows a part where the user moved it', async ({ page }) => {
  const shop = await project('shop')
  const parts = (JSON.parse(await readFile(FIXTURE, 'utf8')) as { components: { id: string }[] }).components.map((c) => c.id)
  const moved = 'link-store'
  const still = 'web-form'
  const to = { x: -2400, y: -1600 }
  const empty = { positions: { [moved]: to }, sizes: {}, notes: [], marks: [], archive: [], answers: [], kept: [] }
  await writeFile(join(shop, '.anatomy', 'layer.json'), JSON.stringify({ format: 'anatomy-layer', schemaVersion: 3, boardId: 'shop', ...empty }))

  await page.goto(`${origin}/#open=${await issue(shop)}`)
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  const onMap = (part: string) =>
    page.locator(`.react-flow__node[data-id="${part}"]`).evaluate((node) => {
      const at = new DOMMatrix(getComputedStyle(node).transform)
      return { x: at.m41, y: at.m42 }
    })
  // The map puts the part where layer.json says.
  expect(await onMap(moved)).toEqual(to)
  const other = await onMap(still)
  await page.goto('about:blank')

  await homePage(page)
  await expect(drawn(card(page, 'shop'))).toBeVisible()
  const d = (await drawn(card(page, 'shop')).getAttribute('d')) ?? ''
  const at = [...d.matchAll(/M(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => ({ x: Number(x), y: Number(y) }))
  expect(at).toHaveLength(parts.length)
  const picture = (part: string) => at[parts.indexOf(part)]!
  // The picture is the map moved to its own corner, in units of 4 px, so the two parts stand as far apart as they do on the map.
  expect((picture(still).x - picture(moved).x) * 4).toBeCloseTo(other.x - to.x, -1)
  expect((picture(still).y - picture(moved).y) * 4).toBeCloseTo(other.y - to.y, -1)
})

/** Every file of a folder with its text and the time it was written. */
async function contents(folder: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    const written = (await stat(path)).mtimeMs
    found[path] = entry.isFile() ? `${written} ${await readFile(path, 'utf8')}` : `${written}`
  }
  return found
}

/**
 * Every file of the folders, once they are at rest. Opening a folder that holds a board writes the agent files, each under a
 * name that ends in .tmp until it is whole. `launch` leaves the page before the last one, so that one is still being written,
 * and the ones after it never come: which files a folder has is not the same in each run, but they stop changing.
 */
async function atRest(paths: string[]) {
  let last: Record<string, string>[] | undefined
  await expect
    .poll(
      async () => {
        const before = last
        // A file that takes its real name while it is read is not found, so nothing is at rest yet.
        last = await Promise.all(paths.map(contents)).catch(() => undefined)
        const unfinished = last?.flatMap((folder) => Object.keys(folder)).filter((file) => file.endsWith('.tmp'))
        return { unfinished, same: isDeepStrictEqual(last, before) }
      },
      { intervals: [250] },
    )
    .toEqual({ unfinished: [], same: true })
  return last!
}

test('the page reads each folder of the wall and writes nothing into any', async ({ page }) => {
  const paths = [await project('one'), await project('two')]
  for (const path of paths) await launch(page, path)
  paths.push(await project('fresh', 'none'), await project('torn', 'broken'))
  await launch(page, paths[2]!, 'none')
  await launch(page, paths[3]!, 'broken')
  const before = await atRest(paths)
  await homePage(page)
  await expect(cards(page)).toHaveCount(4)
  await expect(main(page).locator('[data-card] svg path[data-outline-cards]')).toHaveCount(2)
  await expect(card(page, 'fresh')).toContainText('No map yet')
  await expect(card(page, 'torn')).toContainText('This board cannot be read')
  // A second visit takes the pictures from the cache of the browser, and writes no more.
  await page.reload()
  await expect(main(page).locator('[data-card] svg path[data-outline-cards]')).toHaveCount(2)
  expect(await Promise.all(paths.map(contents))).toEqual(before)
})
