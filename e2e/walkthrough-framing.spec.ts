import { readFileSync, writeFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { dragMap, drawerRested, focusOf, open, openStandInFolder, play, raw, standInFolder, type RawBoard } from './helpers.ts'

const BOARDS = [
  ['how claude code works', 'src/examples/how-claude-code-works.board.json'],
  ['how anatomy works', 'src/examples/how-anatomy-works.board.json'],
  ['how language models work', 'src/examples/how-language-models-work.board.json'],
  ['claude code harness', 'e2e/fixtures/claude-code-harness.board.json'],
  ['anatomy', 'e2e/fixtures/anatomy.board.json'],
  ['large language model', 'e2e/fixtures/how-an-llm-works.board.json'],
  ['refund approval', 'e2e/fixtures/refund-approval.board.json'],
  ['url shortener', 'e2e/fixtures/url-shortener.board.json'],
  ['sixty parts', 'e2e/fixtures/sixty-parts-walkthrough.board.json'],
  ['worst text', 'e2e/fixtures/worst-text.board.json'],
] as const
const SIZES = [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 1024, height: 768 },
  { width: 640, height: 480 },
] as const
const REFUND = 'e2e/fixtures/refund-approval.board.json'
/** Under this zoom cards are tiles with no words of their own, so no step goes below it. */
const STEP_SMALLEST = 0.49

const settled = (page: Page) => expect(page.locator('.react-flow')).toHaveAttribute('data-camera', 'settled')

/**
 * Where each part sits against the walkthrough bar and the rest of the map: how deep it reaches into the box of the
 * bar, wherever the bar stands, as it is laid out (not drawn while it moves in), and whether it shows whole inside the
 * map's sides and below the notices. A clear part has a depth under zero: the gap to the bar. Missing parts are reported
 * as `missing`.
 */
const against = (page: Page, ids: readonly string[]) =>
  page.evaluate((ids: readonly string[]) => {
    const map = document.querySelector('.react-flow')!.getBoundingClientRect()
    // The bar by its name, so a bar that does not say it covers the map is measured all the same.
    const bar = document.querySelector<HTMLElement>('section[aria-label^="Walkthrough:"]')
    const host = bar?.offsetParent as HTMLElement | null | undefined
    const barLeft = bar && host ? host.getBoundingClientRect().left + host.clientLeft + bar.offsetLeft : Number.NaN
    const barTop = bar && host ? host.getBoundingClientRect().top + host.clientTop + bar.offsetTop : Number.NaN
    let top = map.top
    for (const n of document.querySelectorAll('[data-notices] > *')) {
      const r = n.getBoundingClientRect()
      if (r.width > 0 && r.height > 0 && r.bottom > map.top) top = Math.max(top, r.bottom + 8)
    }
    return ids.map((id) => {
      const r = document.querySelector(`.react-flow__node-card[data-id="${id}"]`)?.getBoundingClientRect()
      if (!r || Number.isNaN(barTop)) return { id, missing: true, under: 0, inside: false }
      const across = Math.max(barLeft - r.right, r.left - barLeft - bar!.offsetWidth)
      const down = Math.max(barTop - r.bottom, r.top - barTop - bar!.offsetHeight)
      return { id, missing: false, under: -Math.max(across, down), inside: r.left >= map.left - 1 && r.right <= map.right + 1 && r.top >= top - 1 }
    })
  }, ids)

async function expectClear(page: Page, board: RawBoard, highlight: readonly string[], where: string) {
  // A step that names nothing is about the whole board, so every part of it must clear the bar.
  const ids = highlight.length === 0 ? board.components.map((c) => c.id) : focusOf(board, highlight)
  let parts = await against(page, ids)
  // A step whose parts cannot all fit where names read stays at its smallest zoom, and the bar never covers the ones it frames.
  const zoom = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a)
  if (highlight.length > 0 && zoom <= STEP_SMALLEST + 1e-3) {
    parts = parts.filter((part) => part.missing || (part.inside && part.under <= 0.5))
    expect(parts.length, `parts framed ${where}`).toBeGreaterThan(0)
  }
  for (const part of parts) {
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
      const board = raw(file)
      for (const scenario of board.scenarios) {
        test(`the walkthrough bar never covers a part a step is about: ${name}, ${scenario.id}`, async ({ page }) => {
          await open(page, file)
          const bar = await play(page, scenario.title)
          for (const [index, step] of scenario.steps.entries()) {
            if (index > 0) await page.keyboard.press('ArrowRight')
            await expect(bar.getByText(`Step ${index + 1} of ${scenario.steps.length}`)).toBeVisible()
            await settled(page)
            await expectClear(page, board, step.highlight, `at step ${index + 1} of "${scenario.title}"`)
          }
          await page.keyboard.press('Escape')
          await expect(bar).toBeHidden()
        })
      }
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

  test('grows with a long caption before it scrolls', async ({ page }, info) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    // The longest caption the format takes.
    const caption = 'The agent reads the file and then writes it back. '.repeat(20).slice(0, 600)
    const walk = { id: 'long', title: 'A long caption', steps: [{ caption, highlight: ['refund-request'] }] }
    const file = info.outputPath('long-caption.board.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(REFUND, 'utf8')), scenarios: [walk] }))
    await open(page, file)
    const bar = await play(page, walk.title)
    await settled(page)
    const text = await bar.getByText(caption.trim()).evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight }))
    expect(text.client).toBeGreaterThan(80)
    expect(text.scroll).toBeLessThanOrEqual(text.client)
  })

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 640, height: 480 },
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

test.describe('parts of a step that are off the screen', () => {
  test.use({ viewport: { width: 1211, height: 800 }, reducedMotion: 'reduce' })

  const FAR_APART = 'e2e/fixtures/sixty-parts-walkthrough.board.json'
  const ENDS = ['c-1', 'c-60']
  const shows = async (page: Page) => (await against(page, ENDS)).map((p) => p.inside && p.under <= 0.5)

  test('the bar counts them, and a click or Enter brings them into view', async ({ page }) => {
    const { title } = raw(FAR_APART).scenarios[0]!
    await open(page, FAR_APART)
    const bar = await play(page, title)
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 2 of 4')).toBeVisible()
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 3 of 4')).toBeVisible()
    const hint = bar.getByRole('button', { name: /more parts?$/ })
    await expect(hint).toHaveText('1 more part')
    await settled(page)
    const [first] = await shows(page)

    // The other end comes into view, and the hint then counts the one that left.
    await hint.click()
    await expect.poll(() => shows(page)).toEqual([!first, first])
    await expect(hint).toHaveText('1 more part')
    await hint.focus()
    await page.keyboard.press('Enter')
    await expect.poll(() => shows(page)).toEqual([first, !first])
    await expect(hint).toBeFocused()

    // Panning both away counts both.
    await dragMap(page, 4000, -4000)
    await expect(hint).toHaveText('2 more parts')
    await hint.click()
    await expect(hint).toHaveText('1 more part')
  })

  test('the hint goes once every part shows, moves nothing in the bar, and gives its focus to Next', async ({ page }) => {
    const { title } = raw(FAR_APART).scenarios[0]!
    await open(page, FAR_APART)
    const bar = await play(page, title)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    const hint = bar.getByRole('button', { name: /more parts?$/ })
    await expect(hint).toBeVisible()
    await settled(page)
    const controls = [bar, bar.getByText(title), bar.getByRole('button', { name: 'Next', exact: true })]
    const places = () => Promise.all(controls.map((c) => c.boundingBox()))
    const before = await places()

    await hint.focus()
    for (let i = 0; i < 12; i++) await page.keyboard.press('-')
    await expect(hint).toBeHidden()
    await expect(bar.getByRole('button', { name: 'Next', exact: true })).toBeFocused()
    expect(await places()).toEqual(before)

    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 4 of 4')).toBeVisible()
    await settled(page)
    await expect(hint).toBeHidden()
  })

  test('a closed drawer covers nothing, so the hint stops counting what was under it', async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 })
    const { title } = raw(FAR_APART).scenarios[0]!
    await open(page, FAR_APART)
    const bar = await play(page, title)
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(bar.getByText('Step 3 of 4')).toBeVisible()
    await page.getByRole('button', { name: 'Show sidebar' }).click()
    await drawerRested(page)
    await settled(page)

    // Drag the map until the last part is under the drawer, well clear of the bar. The board goes on to the left of it, so the map can go there.
    const map = (await page.locator('.react-flow').boundingBox())!
    const drawer = (await page.locator('aside[data-drawer]').boundingBox())!
    const card = (await page.locator('.react-flow__node-card[data-id="c-60"]').boundingBox())!
    await dragMap(page, drawer.x + 20 - card.x, map.y + map.height / 3 - card.y)
    const hint = bar.getByRole('button', { name: /more parts?$/ })
    await expect(hint).toHaveText('2 more parts')

    await page.getByRole('button', { name: 'Hide sidebar' }).click()
    await drawerRested(page)
    expect(await shows(page)).toEqual([false, true])
    await expect(hint).toHaveText('1 more part')
  })
})

test.describe('the next walkthrough', () => {
  test.use({ reducedMotion: 'reduce' })

  test('the last step offers the next walkthrough, and the keyboard plays it with its parts clear of the bar', async ({ page }) => {
    const board = raw(REFUND)
    const [first, second] = board.scenarios
    await open(page, REFUND)
    const bar = await play(page, first!.title)
    await expect(bar.getByRole('button', { name: /^Next: / })).toHaveCount(0)
    for (let i = 1; i < first!.steps.length; i++) await page.keyboard.press('ArrowRight')
    await expect(bar.getByText(`Step ${first!.steps.length} of ${first!.steps.length}`)).toBeVisible()
    const offer = bar.getByRole('button', { name: `Next: ${second!.title}` })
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
    { width: 640, height: 480 },
    { width: 720, height: 450 },
  ]) {
    test(`at ${size.width} wide the offer shows the whole title of the next walkthrough, and Done keeps focus`, async ({ page }) => {
      await page.setViewportSize(size)
      const board = raw(REFUND)
      const [first, second] = board.scenarios
      await open(page, REFUND)
      const bar = await play(page, first!.title)
      for (let i = 1; i < first!.steps.length; i++) await page.keyboard.press('ArrowRight')
      const offer = bar.getByRole('button', { name: `Next: ${second!.title}` })
      await expect(offer).toBeVisible()
      await expect(bar.getByRole('button', { name: 'Done' })).toBeFocused()
      const label = offer.getByText(`Next: ${second!.title}`, { exact: true })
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
    await expect(bar.getByRole('button', { name: /^Next: / })).toHaveCount(0)
  })
})

test.describe('the first example', () => {
  test.use({ reducedMotion: 'reduce' })
  const CLAUDE = 'src/examples/how-claude-code-works.board.json'

  for (const size of [
    { width: 1440, height: 900 },
    { width: 640, height: 480 },
  ]) {
    test(`at ${size.width} wide it plays its first walkthrough from the start screen, with the keyboard`, async ({ page }) => {
      await page.setViewportSize(size)
      const board = raw(CLAUDE)
      const walk = board.scenarios[0]!
      await page.goto('/')
      const offer = page.getByRole('button', { name: 'Play the first walkthrough of How Claude Code works' })
      await expect(offer).toHaveCount(1)
      await offer.focus()
      await expect(offer).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Enter')
      const bar = page.getByRole('region', { name: `Walkthrough: ${walk.title}` })
      await expect(bar.getByText(`Step 1 of ${walk.steps.length}`)).toBeVisible()
      await expect(bar.getByRole('button', { name: 'Next' })).toBeFocused()
      await settled(page)
      await expectClear(page, board, walk.steps[0]!.highlight, 'at step 1 from the start screen')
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
      const offer = main.getByRole('button', { name: 'Play the first walkthrough of How Claude Code works' })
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
        const button = [...el.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Play the first walkthrough of How Claude Code works')!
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
      await main.getByRole('button', { name: 'How Claude Code works', exact: true }).focus()
      await page.keyboard.press('Tab')
      await expect(offer).toBeFocused()
    })
  }

  test('the first-run hint waits while the first walkthrough plays, and shows once it closes', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await page.getByRole('button', { name: 'Play the first walkthrough of How Claude Code works' }).click()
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

/** Opens a stand-in folder with this name and no board in it. */
async function openEmptyFolder(page: Page, name: string) {
  await page.addInitScript((folder) => {
    if (localStorage.getItem('anatomy:test-folder') === null)
      localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: folder, files: {}, remembered: false }))
  }, name)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: `${name} has no board yet.` })).toBeVisible()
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
      title: el.querySelector('[data-full]')?.getAttribute('data-full') ?? null,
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
  test('a folder with no board yet says quietly which file is watched', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openEmptyFolder(page, 'project')
    const line = page.getByRole('main').getByText('Watching project/.anatomy/board.json', { exact: true })
    await expect(line).toBeVisible()
    // Quiet: the small size and the third ink, never the accent. Tokens resolve the way the line's color does.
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
    expect(look.color).toMatch(/^oklch\(/)
    expect(look.color).toBe(look.quiet)
    expect(look.color).not.toBe(look.accent)
  })

  test('beside an open board the sidebar says nothing about watching', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStandInFolder(page, REFUND)
    const sidebar = page.getByRole('complementary', { name: 'Sidebar' })
    await expect(sidebar.getByRole('region', { name: 'Walkthroughs' })).toBeVisible()
    await expect(page.getByText(/^Watching /)).toHaveCount(0)
  })

  const LONG = 'quarterly-planning-and-forecasting-service-for-the-northwind-group'

  for (const size of [
    { width: 1440, height: 900 },
    { width: 1024, height: 768 },
    { width: 720, height: 450 },
    { width: 640, height: 480 },
  ]) {
    test(`at ${size.width} wide a folder with a long name and no board keeps the line to one line, cut in the name, never the file`, async ({ page }) => {
      await page.setViewportSize(size)
      await openEmptyFolder(page, LONG)
      await expectOneLine(page.getByRole('main').locator('[data-watching]'), LONG)
    })
  }

  test('the Overview names the watched file in its last line', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStandInFolder(page, REFUND)
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await page.getByTestId('overview').getByRole('button', { name: 'Scope' }).click()
    await expect(page.getByTestId('overview').locator('p').getByText('project/.anatomy/board.json', { exact: true })).toBeVisible()
  })

  test('the last line of the Overview stays one line, whatever the length of the watched path', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await standInFolder(page, readFileSync(REFUND, 'utf8'), LONG)
    await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
    await page.getByRole('navigation', { name: 'Places' }).getByRole('button', { name: 'Overview' }).click()
    await page.getByTestId('overview').getByRole('button', { name: 'Scope' }).click()
    const line = page.getByTestId('overview').locator('p', { hasText: 'Revision' })
    for (const size of [
      { width: 1211, height: 800 },
      { width: 720, height: 450 },
      { width: 640, height: 480 },
    ]) {
      await page.setViewportSize(size)
      const look = await line.evaluate((el) => {
        const file = el.querySelector('[data-full] > :last-child')!.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const one = Number.parseFloat(getComputedStyle(el).lineHeight)
        return { lines: box.height / one, past: file.right - box.right, file: file.width, title: el.querySelector('[data-full]')!.getAttribute('data-full') }
      })
      // The path gives way in its middle: the file at its end shows whole, and the whole of it is there for a resting pointer.
      expect(look.lines, `${size.width}px`).toBe(1)
      expect(look.past).toBeLessThanOrEqual(0.5)
      expect(look.file).toBeGreaterThan(40)
      expect(look.title).toBe(`${LONG}/.anatomy/board.json`)
    }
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
      const field = el.querySelector('textarea')!
      const copy = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Copy prompt'))!.parentElement!
      const download = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Guide'))?.parentElement
      const order = [head, steps, download, field].filter((n): n is HTMLElement => !!n)
      const between = order.slice(1).map((n, i) => Math.round(box(n)!.top - box(order[i])!.bottom))
      return { between, field: Math.round(box(copy)!.top - box(field)!.bottom) }
    })

  test('keeps 16 between blocks, and 12 from the field to its action', async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Help' }).click()
    await page.getByRole('menuitem', { name: 'How to make a board' }).click()
    const dialog = page.getByRole('dialog', { name: 'How to make a board' })
    await expect(dialog).toBeVisible()
    // With no folder open, the last step ends on the command, as the start screen does.
    await expect(dialog.getByRole('listitem').last()).toContainText('Run npx @snitilf/anatomy in your project to open the map.')
    expect(await gaps(dialog)).toEqual({ between: [16, 16, 16], field: 12 })
  })

  test('with a folder open it teaches the folder loop with the same gaps', async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('anatomy:test-folder') === null)
        localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: 'project', files: {}, remembered: false }))
    })
    await page.goto('/')
    await page.getByRole('main').getByRole('button', { name: 'How to make a board' }).click()
    const dialog = page.getByRole('dialog', { name: 'How to make a board' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('textbox', { name: 'Prompt for your agent' })).toHaveValue(/^Read \.anatomy\/README\.md/)
    await expect(dialog.getByRole('button', { name: /^Download/ })).toHaveCount(0)
    expect(await gaps(dialog)).toEqual({ between: [16, 16], field: 12 })
  })
})
