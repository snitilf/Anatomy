import { readFileSync } from 'node:fs'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, openStandInFolder } from './helpers.ts'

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
  for (const part of await against(page, focusOf(board, highlight))) {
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
    test(`at ${size.width} wide it says the step in words, uses two type sizes, and keeps even edges`, async ({ page }) => {
      await page.setViewportSize(size)
      await open(page, REFUND)
      const bar = await play(page, 'Approve and pay')
      // With reduced motion the bar is at rest at once.
      await expect(bar).toHaveCSS('opacity', '1')
      const count = bar.getByText('Step 1 of 5', { exact: true })
      await expect(count).toBeVisible()
      // Shown to everyone, at full size: not a screen reader copy beside a "1 / 5".
      expect((await count.boundingBox())!.width).toBeGreaterThan(40)
      await expect(bar.getByText('1 / 5')).toHaveCount(0)
      await expect(bar.getByText('Teaching sequence. Nothing runs.')).toHaveCount(0)
      const look = await bar.evaluate((el) => {
        const style = getComputedStyle(el)
        const sizes = new Set<string>()
        for (const node of el.querySelectorAll('*')) {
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
      // The caption at 13/20, and everything else at 12/16.
      expect(look.sizes).toEqual(['12px/16px', '13px/20px'])
      await page.keyboard.press('ArrowRight')
      await expect(bar.getByText('Step 2 of 5', { exact: true })).toBeVisible()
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
    // Done keeps the focus Next had. The offer is two stops back, before Previous.
    await expect(bar.getByRole('button', { name: 'Done' })).toBeFocused()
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
    })
  }
})

test.describe('the watched folder', () => {
  test('a board from a folder says quietly which file is watched', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openStandInFolder(page, REFUND)
    const line = page.getByRole('complementary', { name: 'Sidebar' }).getByText('Watching project/.anatomy/board.json', { exact: true })
    await expect(line).toBeVisible()
    // Quiet: the size and ink of the line above it, never the accent.
    const look = await line.evaluate((el) => ({ size: getComputedStyle(el).fontSize, color: getComputedStyle(el).color }))
    expect(look.size).toBe('12px')
    const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim())
    expect(look.color).not.toBe(accent)
  })

  test('a folder with no board yet says it watches for the file', async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem('anatomy:test-folder') === null) localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: 'project', files: {}, remembered: false }))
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
      if (localStorage.getItem('anatomy:test-folder') === null) localStorage.setItem('anatomy:test-folder', JSON.stringify({ name: 'project', files: {}, remembered: false }))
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
