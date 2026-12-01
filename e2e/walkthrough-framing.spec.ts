import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, openStandInFolder, showSidebar } from './helpers.ts'

const BOARDS = [
  ['claude code harness', 'src/examples/claude-code-harness.board.json'],
  ['anatomy', 'src/examples/anatomy.board.json'],
  ['large language model', 'src/examples/how-an-llm-works.board.json'],
  ['refund approval', 'e2e/fixtures/refund-approval.board.json'],
  ['url shortener', 'e2e/fixtures/url-shortener.board.json'],
  ['sixty parts', 'e2e/fixtures/sixty-parts-walkthrough.board.json'],
  ['worst text', 'e2e/fixtures/worst-text.board.json'],
] as const
const SIZES = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
] as const
const REFUND = 'e2e/fixtures/refund-approval.board.json'

interface RawBoard {
  components: { id: string }[]
  relationships: { id: string; from: string; to: string }[]
  scenarios: { id: string; title: string; steps: { caption: string; highlight: string[] }[] }[]
}
const raw = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as RawBoard

/** The parts a step is about: what it names, and both ends of every line it follows. */
function focusOf(board: RawBoard, highlight: readonly string[]): string[] {
  const ids = new Set<string>()
  for (const id of highlight) {
    ids.add(id)
    const r = board.relationships.find((x) => x.id === id)
    if (r) {
      ids.add(r.from)
      ids.add(r.to)
    }
  }
  return [...ids].filter((id) => board.components.some((c) => c.id === id))
}

const settled = (page: Page) => expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')

/** Starts a walkthrough with the keyboard: the command menu, then Enter. */
async function play(page: Page, title: string): Promise<Locator> {
  await page.keyboard.press('ControlOrMeta+k')
  const menu = page.getByRole('dialog', { name: 'Command menu' })
  await menu.getByRole('combobox').fill(`Play ${title}`)
  await page.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  const bar = page.getByRole('region', { name: `Walkthrough: ${title}` })
  await expect(bar).toBeVisible()
  return bar
}

/**
 * Where each part sits against the walkthrough bar and the rest of the map: how far its bottom edge reaches past the
 * top of the bar, as the bar is laid out (not drawn while it moves in), and whether it shows whole inside the map's
 * sides and below the notices. Missing parts are reported as `missing`.
 */
const against = (page: Page, ids: readonly string[]) =>
  page.evaluate((ids: readonly string[]) => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    // The bar by its name, so a bar that does not say it covers the map is measured all the same.
    const bar = document.querySelector<HTMLElement>('section[aria-label^="Walkthrough:"]')
    const host = bar?.offsetParent as HTMLElement | null | undefined
    const barTop = bar && host ? host.getBoundingClientRect().top + host.clientTop + bar.offsetTop : Number.NaN
    let top = map.top
    for (const n of document.querySelectorAll('[data-notices] > *')) {
      const r = n.getBoundingClientRect()
      if (r.width > 0 && r.height > 0 && r.bottom > map.top) top = Math.max(top, r.bottom + 8)
    }
    return ids.map((id) => {
      const r = document.querySelector(`.react-flow__node-card[data-id="${id}"]`)?.getBoundingClientRect()
      if (!r || Number.isNaN(barTop)) return { id, missing: true, under: 0, inside: false }
      return { id, missing: false, under: r.bottom - barTop, inside: r.left >= map.left - 1 && r.right <= map.right + 1 && r.top >= top - 1 }
    })
  }, ids)

async function expectClear(page: Page, board: RawBoard, highlight: readonly string[], where: string) {
  // A step that names nothing is about the whole board, so every part of it must clear the bar.
  const ids = highlight.length === 0 ? board.components.map((c) => c.id) : focusOf(board, highlight)
  for (const part of await against(page, ids)) {
    expect(part.missing, `${part.id} is on the map ${where}`).toBe(false)
    // The bar never covers a part the step is about, not by a pixel.
    expect(part.under, `${part.id} is clear of the walkthrough bar ${where}`).toBeLessThanOrEqual(0.5)
    expect(part.inside, `${part.id} shows whole inside the map ${where}`).toBe(true)
  }
}

for (const size of SIZES) {
  test.describe(`at ${size.width}x${size.height}`, () => {
    test.use({ viewport: size, reducedMotion: 'reduce' })

    for (const [name, file] of BOARDS) {
      test(`the walkthrough bar never covers a part a step is about: ${name}`, async ({ page }) => {
        const board = raw(file)
        await open(page, file)
        for (const scenario of board.scenarios) {
          const bar = await play(page, scenario.title)
          for (const [index, step] of scenario.steps.entries()) {
            if (index > 0) await page.keyboard.press('ArrowRight')
            await expect(bar.getByText(`Step ${index + 1} of ${scenario.steps.length}`)).toBeVisible()
            await settled(page)
            await expectClear(page, board, step.highlight, `at step ${index + 1} of "${scenario.title}"`)
          }
          await page.keyboard.press('Escape')
          await expect(bar).toBeHidden()
        }
      })
    }
  })
}

test.describe('with motion', () => {
  test.use({ reducedMotion: 'no-preference' })

  test('step 5 of the refund walkthrough glides the simulated payout clear of the bar at 1280x720', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    const board = raw(REFUND)
    const scenario = board.scenarios.find((s) => s.id === 'approve-and-pay')!
    await open(page, REFUND)
    const bar = await play(page, scenario.title)
    for (let index = 1; index < scenario.steps.length; index++) {
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText(`Step ${index + 1} of ${scenario.steps.length}`)).toBeVisible()
      await settled(page)
    }
    await expectClear(page, board, scenario.steps[4]!.highlight, 'at step 5')
    expect((await against(page, ['simulated-payout']))[0]!.under).toBeLessThanOrEqual(-16 + 0.5)
  })
})

test.describe('the bar', () => {
  test.use({ reducedMotion: 'reduce' })

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 390, height: 844 },
  ]) {
    test(`at ${size.width} wide it shows the step beside the title, uses two type sizes, and keeps even edges`, async ({ page }) => {
      await page.setViewportSize(size)
      await open(page, REFUND)
      const bar = await play(page, 'Approve and pay')
      // With reduced motion the bar is at rest at once.
      await expect(bar).toHaveCSS('opacity', '1')
      const count = bar.getByText('1 / 5', { exact: true })
      await expect(count).toBeVisible()
      // The words are for a screen reader. The step sits beside the title, not beside the buttons.
      await expect(bar.getByText('Step 1 of 5', { exact: true })).toHaveClass('sr-only')
      await expect(bar.getByText('Teaching sequence. Nothing runs.')).toHaveCount(0)
      const look = await bar.evaluate((el) => {
        const style = getComputedStyle(el)
        const sizes = new Set<string>()
        // A key cap is drawn by Kbd, with its own size.
        for (const node of el.querySelectorAll('*:not(kbd, kbd *)')) {
          const own = [...node.childNodes].some((c) => c.nodeType === Node.TEXT_NODE && (c.textContent ?? '').trim() !== '')
          const box = node.getBoundingClientRect()
          if (own && box.width > 1 && box.height > 1) sizes.add(`${getComputedStyle(node).fontSize}/${getComputedStyle(node).lineHeight}`)
        }
        const controls = el.querySelector('button')!.closest('div')!
        return {
          padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
          controls: [getComputedStyle(controls).marginTop, getComputedStyle(controls).marginBottom],
          sizes: [...sizes].sort(),
        }
      })
      expect(look.padding).toEqual(['12px', '12px', '12px', '12px'])
      expect(look.controls).toEqual(['-2px', '-2px'])
      // The caption at 13/20, and everything else at 12/16, apart from the key cap.
      expect(look.sizes).toEqual(['12px/16px', '13px/20px'])
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText('2 / 5', { exact: true })).toBeVisible()
    })
  }
})

test.describe('the next walkthrough', () => {
  test.use({ reducedMotion: 'reduce' })

  test('the last step offers the next walkthrough, and the keyboard plays it with its parts clear of the bar', async ({ page }) => {
    const board = raw(REFUND)
    const [first, second] = board.scenarios
    await open(page, REFUND)
    const bar = await play(page, first!.title)
    await expect(bar.getByRole('button', { name: /^Play next/ })).toHaveCount(0)
    for (let i = 1; i < first!.steps.length; i++) await page.keyboard.press('ArrowRight')
    await expect(bar.getByText(`Step ${first!.steps.length} of ${first!.steps.length}`)).toBeVisible()
    const offer = bar.getByRole('button', { name: `Play next: ${second!.title}` })
    await expect(offer).toBeVisible()
    // Done keeps the focus Next had. The offer is three stops back, before Esc and Previous.
    await expect(bar.getByRole('button', { name: 'Done' })).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(offer).toBeFocused()
    await page.keyboard.press('Enter')
    const next = page.getByRole('region', { name: `Walkthrough: ${second!.title}` })
    await expect(next.getByText(`Step 1 of ${second!.steps.length}`)).toBeVisible()
    await expect(next.getByRole('button', { name: 'Next' })).toBeFocused()
    await settled(page)
    await expectClear(page, board, second!.steps[0]!.highlight, 'at step 1 of the next walkthrough')
  })

  for (const size of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`at ${size.width} wide the offer shows the whole title of the next walkthrough, and Done keeps focus`, async ({ page }) => {
      await page.setViewportSize(size)
      const board = raw(REFUND)
      const [first, second] = board.scenarios
      await open(page, REFUND)
      const bar = await play(page, first!.title)
      for (let i = 1; i < first!.steps.length; i++) await page.keyboard.press('ArrowRight')
      const offer = bar.getByRole('button', { name: `Play next: ${second!.title}` })
      await expect(offer).toBeVisible()
      await expect(bar.getByRole('button', { name: 'Done' })).toBeFocused()
      const label = offer.getByText(`Play next: ${second!.title}`, { exact: true })
      const fit = await label.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
      expect(fit.scroll, 'the label is not cut').toBeLessThanOrEqual(fit.client)
      // Esc, Previous, and Done keep the right edge of the bar, Done last.
      const edges = await bar.evaluate((el) => {
        const close = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Done')!.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        return { close: close.right, bar: box.right - parseFloat(getComputedStyle(el).paddingRight) - parseFloat(getComputedStyle(el).borderRightWidth) }
      })
      expect(Math.abs(edges.close - edges.bar)).toBeLessThanOrEqual(1)
      await settled(page)
      await expectClear(page, board, first!.steps[first!.steps.length - 1]!.highlight, 'on the last step')
    })
  }

  test('the last walkthrough of a board offers nothing more', async ({ page }) => {
    const board = raw(REFUND)
    const last = board.scenarios[board.scenarios.length - 1]!
    await open(page, REFUND)
    const bar = await play(page, last.title)
    for (let i = 1; i < last.steps.length; i++) await page.keyboard.press('ArrowRight')
    await expect(bar.getByRole('button', { name: 'Done' })).toBeVisible()
    await expect(bar.getByRole('button', { name: /^Play next/ })).toHaveCount(0)
  })
})

test.describe('the first example', () => {
  test.use({ reducedMotion: 'reduce' })
  const CLAUDE = 'src/examples/claude-code-harness.board.json'

  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    test(`at ${size.width} wide it plays its first walkthrough from the start screen, with the keyboard`, async ({ page }) => {
      await page.setViewportSize(size)
      const board = raw(CLAUDE)
      const walk = board.scenarios[0]!
      await page.goto('/')
      const offer = page.getByRole('button', { name: 'Play the first walkthrough' })
      await expect(offer).toHaveCount(1)
      await offer.focus()
      await expect(offer).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Enter')
      const bar = page.getByRole('region', { name: `Walkthrough: ${walk.title}` })
      await expect(bar.getByText(`Step 1 of ${walk.steps.length}`)).toBeVisible()
      await expect(bar.getByRole('button', { name: 'Next' })).toBeFocused()
      await settled(page)
      await expectClear(page, board, walk.steps[0]!.highlight, 'at step 1 from the start screen')
      if (size.width === 1440) {
        // The step's parts already show in the whole board above the bar, so the first frame is the whole board.
        await expectClear(page, board, [], 'at step 1 from the start screen, the whole board')
      }
    })
  }

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
  ]) {
    test(`at ${size.width} wide Play sits in the first card's counts row, and every card's counts share one line`, async ({ page }) => {
      await page.setViewportSize(size)
      await page.goto('/')
      const main = page.getByRole('main').getByRole('region', { name: 'Examples' })
      const offer = main.getByRole('button', { name: 'Play the first walkthrough' })
      await expect(offer).toHaveText('Play')
      const counts = main.locator('li small')
      await expect(counts).toHaveCount(3)
      for (const one of await counts.all()) await expect(one).toContainText(/\d/)
      const look = await main.evaluate((el) => {
        /** Where the first text of an element sits on screen: its top and bottom, the bottom being its baseline's line. */
        const text = (node: Element) => {
          const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT, {
            acceptNode: (t) => ((t.textContent ?? '').trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
          })
          const first = walker.nextNode()!
          const range = document.createRange()
          range.selectNodeContents(first)
          const r = range.getBoundingClientRect()
          return { top: r.top, bottom: r.bottom, right: r.right }
        }
        const smalls = [...el.querySelectorAll('li small')].map(text)
        const button = [...el.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Play the first walkthrough')!
        const card = button.closest('li')!.querySelector('button')!.getBoundingClientRect()
        const play = button.getBoundingClientRect()
        return { tops: smalls.map((t) => t.top), first: smalls[0]!, offer: text(button), play: { right: play.right, left: play.left }, card: card.right }
      })
      // One counts line in all three cards, whatever else the first card holds.
      expect(Math.max(...look.tops) - Math.min(...look.tops)).toBeLessThanOrEqual(1)
      // Play reads on the counts line, after the counts, inside the card.
      expect(Math.abs(look.offer.bottom - look.first.bottom)).toBeLessThanOrEqual(1)
      expect(look.play.left).toBeGreaterThan(look.first.right)
      expect(look.play.right).toBeLessThanOrEqual(look.card)
      // The keyboard goes from the card to Play.
      await main.getByRole('button', { name: 'How the Claude Code harness works' }).focus()
      await page.keyboard.press('Tab')
      await expect(offer).toBeFocused()
    })
  }

  test('the first-run hint waits while the first walkthrough plays, and shows once it closes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Play the first walkthrough' }).click()
    const bar = page.getByRole('region', { name: /^Walkthrough:/ })
    await expect(bar.getByText(/^Step 1 of/)).toBeVisible()
    const hint = page.locator('[role="note"]')
    await expect(hint).toBeHidden()
    // A click on Next is the reader's first press on the page: it does not use up a hint they have not seen.
    await bar.getByRole('button', { name: 'Next' }).click()
    await expect(bar.getByText(/^Step 2 of/)).toBeVisible()
    await expect(hint).toBeHidden()
    await bar.getByRole('button', { name: 'Close walkthrough' }).click()
    await expect(bar).toBeHidden()
    await expect(page.getByRole('note')).toBeVisible()
  })
})

/** Opens a stand-in folder with this name, with a board in it or none. */
async function openLongFolder(page: Page, name: string, board?: string) {
  await page.addInitScript(
    ([folder, text]) => {
      const files = text === null ? {} : { 'board.json': { text, lastModified: 1 } }
      if (localStorage.getItem('anatomy:test-folder') === null)
        localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: folder, files, remembered: false }))
    },
    [name, board ?? null] as const,
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Open folder' }).click()
  if (board) await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  else await expect(page.getByRole('heading', { name: `${name} has no board yet.` })).toBeVisible()
}

/** The watched line is one 16 px line: the folder name gives way, and the file shows whole at its end. */
async function expectOneLine(line: Locator, folder: string) {
  await expect(line).toBeVisible()
  await expect(line).toHaveText(`Watching ${folder}/.anatomy/board.json`)
  const look = await line.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    let file: Text | undefined
    for (let node = walker.nextNode(); node; node = walker.nextNode()) if ((node.textContent ?? '').endsWith('/.anatomy/board.json')) file = node as Text
    const range = document.createRange()
    const text = file?.textContent ?? ''
    if (file) {
      range.setStart(file, text.length - '/.anatomy/board.json'.length)
      range.setEnd(file, text.length)
    }
    const r = range.getBoundingClientRect()
    // Every box from the file's text up to the line cuts nothing off it.
    let clipped = false
    for (let up = file?.parentElement; up && up !== el.parentElement; up = up.parentElement) {
      const s = getComputedStyle(up)
      if (s.overflow !== 'visible' && up.scrollWidth > up.clientWidth + 0.5 && up.contains(file!)) {
        const u = up.getBoundingClientRect()
        if (r.right > u.right + 0.5 || r.left < u.left - 0.5) clipped = true
      }
    }
    return {
      height: box.height,
      fileWidth: r.width,
      fileRight: r.right,
      right: box.right,
      clipped,
      title: el.querySelector('[title]')?.getAttribute('title') ?? null,
    }
  })
  expect(look.height).toBe(16)
  expect(look.fileWidth).toBeGreaterThan(40)
  expect(look.fileRight).toBeLessThanOrEqual(look.right + 0.5)
  expect(look.clipped).toBe(false)
  // The whole path, for a pointer that rests on it.
  expect(look.title).toBe(`${folder}/.anatomy/board.json`)
}

test.describe('the watched folder', () => {
  test('a board from a folder says quietly which file is watched', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStandInFolder(page, REFUND)
    const line = page.getByRole('complementary', { name: 'Sidebar' }).getByText('Watching project/.anatomy/board.json', { exact: true })
    await expect(line).toBeVisible()
    // Quiet: the size of the meta line above it and the third ink, never the accent. Tokens resolve the way the line's color does.
    const look = await line.evaluate((el) => {
      const resolve = (token: string) => {
        const probe = document.createElement('span')
        probe.style.color = `var(${token})`
        el.append(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return color
      }
      return { size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color, quiet: resolve('--fg-3'), accent: resolve('--accent') }
    })
    expect(look.size).toBe('12px')
    expect(look.color).toMatch(/^rgb/)
    expect(look.color).toBe(look.quiet)
    expect(look.color).not.toBe(look.accent)
  })

  const LONG = 'quarterly-planning-and-forecasting-service-for-the-northwind-group'

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
  ]) {
    test(`at ${size.width} wide a long folder name keeps the line to one line, cut in the name, never the file`, async ({ page }) => {
      await page.setViewportSize(size)
      await openLongFolder(page, LONG, readFileSync(REFUND, 'utf8'))
      await showSidebar(page)
      await expectOneLine(page.locator('[data-watching]').first(), LONG)
    })
  }

  for (const size of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`at ${size.width} wide a folder with a long name and no board keeps the line to one line`, async ({ page }) => {
      await page.setViewportSize(size)
      await openLongFolder(page, LONG)
      await expectOneLine(page.getByRole('main').locator('[data-watching]'), LONG)
    })
  }

  test('the Overview names the watched file in its Details, and keeps its header to the board', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStandInFolder(page, REFUND)
    await page.getByRole('tab', { name: 'Overview' }).click()
    const overview = page.getByTestId('overview')
    const details = overview.locator('[data-section="details"] dl')
    await expect(details).toBeVisible()
    await expect(overview.locator('header [data-watching]')).toHaveCount(0)
    // The last row of Details, a state fact like Revision and Last sent.
    const row = details.locator(':scope > div').last()
    await expect(row.locator('dt')).toHaveText('Watching')
    await expect(row.locator('dd')).toHaveText('project/.anatomy/board.json')
  })

  test('a folder with no board yet says it watches for the file', async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('anatomy:test-folder') === null)
        localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: 'project', files: {}, remembered: false }))
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Open folder' }).click()
    await expect(page.getByRole('heading', { name: 'project has no board yet.' })).toBeVisible()
    await expect(page.getByRole('main').getByText('Watching project/.anatomy/board.json', { exact: true })).toBeVisible()
  })

  test('a board opened as a file says nothing about watching', async ({ page }) => {
    await open(page, REFUND)
    await expect(page.getByText(/^Watching /)).toHaveCount(0)
  })
})

test.describe('How to make a board', () => {
  test.use({ viewport: { width: 1440, height: 900 } })

  /** The vertical gaps between the blocks of the dialog, from the bottom of one box to the top of the next. */
  const gaps = (dialog: Locator) =>
    dialog.evaluate((el) => {
      const box = (node: Element | null | undefined) => node?.getBoundingClientRect()
      const head = el.querySelector('h2')!.parentElement!
      const steps = el.querySelector('ol')!
      const label = el.querySelector('label')!
      const field = el.querySelector('textarea')!
      const copy = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Copy prompt'))!.parentElement!
      const download = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Download'))?.parentElement
      const order = [head, steps, download, label].filter((n): n is HTMLElement => !!n)
      const between = order.slice(1).map((n, i) => Math.round(box(n)!.top - box(order[i])!.bottom))
      return { between, label: Math.round(box(field)!.top - box(label)!.bottom), field: Math.round(box(copy)!.top - box(field)!.bottom) }
    })

  test('keeps 16 between blocks, 8 from the label to the field, and 12 from the field to its action', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByRole('menuitem', { name: 'How to make a board' }).click()
    const dialog = page.getByRole('dialog', { name: 'How to make a board' })
    await expect(dialog).toBeVisible()
    // With folder access, the last step ends where the start screen's steps end.
    await expect(dialog.getByRole('listitem').last()).toContainText('Open the project folder')
    expect(await gaps(dialog)).toEqual({ between: [16, 16, 16], label: 8, field: 12 })
  })

  test('with a folder open it teaches the folder loop with the same gaps', async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('anatomy:test-folder') === null)
        localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: 'project', files: {}, remembered: false }))
    })
    await page.goto('/')
    await page.getByRole('button', { name: 'Open folder' }).click()
    await page.getByRole('main').getByRole('button', { name: 'How to make a board' }).click()
    const dialog = page.getByRole('dialog', { name: 'How to make a board' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Prompt for your agent' })).toHaveValue(/^Read \.anatomy\/README\.md/)
    await expect(dialog.getByRole('button', { name: /^Download/ })).toHaveCount(0)
    expect(await gaps(dialog)).toEqual({ between: [16, 16], label: 8, field: 12 })
  })
})
