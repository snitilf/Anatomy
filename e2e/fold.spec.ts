/// <reference lib="dom" />
/**
 * The one way to open (src/app/Fold.tsx), held in the browser on the walkthroughs of the panel and of the Overview, and on a
 * part's group in the panel.
 * Every frame of a click is sampled: the list stays under its heading, nothing scrolls, rows glide without a jump, and the
 * end is the right state. A turn around halfway starts from the height it has. Closing content is out of reach at once.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { open, openKept, pickPart, showSidebar } from './helpers.ts'
import { readFile } from 'node:fs/promises'

const REFUND = 'e2e/fixtures/refund-approval.board.json'

test.use({ viewport: { width: 1440, height: 900 } })

type Where = 'panel' | 'overview'
const WHERE: Where[] = ['panel', 'overview']

const inspector = (page: Page) => page.getByTestId('inspector')
const overview = (page: Page) => page.getByTestId('overview')

/** Opens a board and shows the place that holds the list of walkthroughs. Returns that place. */
async function show(page: Page, where: Where, text?: string): Promise<Locator> {
  if (text === undefined) await open(page, REFUND)
  else await openKept(page, text)
  // A board opens on the map or on the Overview, by what it holds: go to the place that is asked for.
  const places = page.getByRole('navigation', { name: 'Places' })
  await places.getByRole('button', { name: where === 'panel' ? 'Map' : 'Overview' }).click()
  if (where === 'panel') {
    await showSidebar(page)
    return inspector(page)
  }
  await expect(overview(page)).toBeVisible()
  await overview(page).getByRole('navigation', { name: 'Overview' }).getByRole('button', { name: 'Walkthroughs' }).click()
  return overview(page)
}

const list = (scope: Locator) =>
  scope
    .getByRole('list')
    .filter({ has: scope.page().locator('button[data-row^="walk:"]') })
    .first()
const names = (scope: Locator) => scope.locator('button[data-row^="walk:"]')
const heading = (scope: Locator) => scope.getByRole('heading', { name: /Walkthroughs|Start here/ }).first()

/** The board of the file with `count` walkthroughs: the first one copied, each with its own id and a title of its own. */
async function withWalkthroughs(count: number, title = (n: number) => `Walkthrough number ${n}`): Promise<string> {
  const board = JSON.parse(await readFile(REFUND, 'utf8')) as { scenarios?: { id: string; title: string }[] }
  const first = board.scenarios?.[0]
  if (!first) throw new Error('the board has no walkthrough to copy')
  board.scenarios = Array.from({ length: count }, (_, n) => ({ ...structuredClone(first), id: `copy-${n}`, title: title(n + 1) }))
  return JSON.stringify(board)
}

interface Frame {
  /** The time of the animations in this frame, in ms. */
  at: number
  head: number
  scroll: number[]
  tops: number[]
  fold: number[]
  moving: boolean
}

/** Starts the log of every animation frame: the heading, each scroller, each row, each fold. `stop` ends it and hands the frames over. */
function startLog(scope: Locator) {
  return scope.evaluate((root) => {
    const w = window as unknown as { __frames: Frame[]; __run: boolean }
    w.__frames = []
    w.__run = true
    const sample = () => {
      if (!w.__run) return
      const h = [...root.querySelectorAll('h2, h3')].find((el) => /Walkthroughs|Start here/.test(el.textContent ?? ''))
      const rows = [...root.querySelectorAll<HTMLElement>('button[aria-expanded][data-row^="walk:"]')]
      const folds = [...root.querySelectorAll<HTMLElement>('[data-state]')]
      const scrollers = [root, ...root.querySelectorAll<HTMLElement>('[data-scroll]')]
      w.__frames.push({
        at: Number(document.timeline.currentTime),
        head: h?.getBoundingClientRect().bottom ?? NaN,
        scroll: scrollers.map((s) => s.scrollTop),
        tops: rows.map((r) => r.getBoundingClientRect().top),
        fold: folds.map((f) => f.getBoundingClientRect().height),
        moving: folds.some((f) => f.dataset.state === 'opening' || f.dataset.state === 'closing'),
      })
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
}

async function stopLog(page: Page): Promise<Frame[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[]; __run: boolean }
    w.__run = false
    return w.__frames
  })
}

const settled = (scope: Locator) => expect(scope.locator('[data-state="opening"], [data-state="closing"]')).toHaveCount(0)

/**
 * The most that something may move between two frames: what the motion covers at its fastest in the time between them, and
 * 2px for rounding. `--ease-out` is steepest at its start (1 / 0.23), and a closing room takes `--dur-base`, 160ms. A slow machine
 * draws fewer frames, so the limit follows the time and not the count.
 */
function allowance(travel: number, ms: number) {
  return Math.min(1, ms / 160 / 0.23) * travel + 2
}

function checkFrames(frames: Frame[], label: string) {
  expect(frames.length, `${label}: frames sampled`).toBeGreaterThan(3)
  const first = frames[0]!
  // The heading never moves, nothing scrolls, and the first row keeps its distance to the heading.
  for (const f of frames) {
    expect(Math.abs(f.tops[0]! - f.head - (first.tops[0]! - first.head)), `${label}: the list left its heading`).toBeLessThanOrEqual(0.5)
    expect(Math.abs(f.head - first.head), `${label}: the heading moved`).toBeLessThanOrEqual(0.5)
    expect(f.scroll, `${label}: a scroll position changed`).toEqual(first.scroll)
  }
  const rows = first.tops.length
  for (let r = 0; r < rows; r++) {
    const series = frames.map((f) => f.tops[r]!)
    const travel = Math.max(...series) - Math.min(...series)
    const steps = series.slice(1).map((v, i) => v - series[i]!)
    // Monotonic: a row moves one way only (a turn around is a separate test).
    const up = steps.some((s) => s < -0.5)
    const down = steps.some((s) => s > 0.5)
    expect(up && down, `${label}: row ${r} moves both ways`).toBe(false)
    // No jump bigger than the motion allows.
    for (const [i, s] of steps.entries())
      expect(Math.abs(s), `${label}: row ${r} jumped`).toBeLessThanOrEqual(allowance(travel, frames[i + 1]!.at - frames[i]!.at))
  }
}

for (const where of WHERE) {
  test.describe(`walkthroughs in the ${where}`, () => {
    test('clicking the lowest row: heading, scroll and rows are steady every frame, and the list ends right under its heading', async ({ page }) => {
      const scope = await show(page, where)
      const rows = names(scope)
      const count = await rows.count()
      expect(count).toBeGreaterThan(1)
      const gap = async () => (await rows.first().boundingBox())!.y - (await heading(scope).boundingBox())!.y - (await heading(scope).boundingBox())!.height
      const before = await gap()
      await startLog(scope)
      await rows.nth(count - 1).click()
      await settled(scope)
      const frames = await stopLog(page)
      checkFrames(frames, 'open the lowest')
      await expect(rows.nth(count - 1)).toHaveAttribute('aria-expanded', 'true')
      await expect(rows.first()).toHaveAttribute('aria-expanded', 'false')
      expect(Math.abs((await gap()) - before), 'the first row is still the same distance under the heading').toBeLessThanOrEqual(0.5)
    })

    test('turning round halfway starts from the height it has, and ten fast clicks end in the right state', async ({ page }) => {
      const scope = await show(page, where)
      const rows = names(scope)
      const count = await rows.count()
      await startLog(scope)
      await rows.nth(count - 1).click()
      // Halfway: a fold is opening and has grown to about half of its words.
      // The height is read in the same frame that finds the fold halfway: a slow machine can finish the opening before a second call.
      const halfway = await page.waitForFunction(
        () => {
          const f = document.querySelector<HTMLElement>('[data-state="opening"]')
          const inner = f?.firstElementChild as HTMLElement | null
          const height = f?.getBoundingClientRect().height ?? 0
          return f && inner && height > 0.4 * inner.scrollHeight ? height : false
        },
        undefined,
        { polling: 'raf' },
      )
      const at = (await halfway.jsonValue()) as number
      await rows.nth(count - 1).click()
      await settled(scope)
      const frames = await stopLog(page)
      // No frame jumps: no fold moves faster than the motion allows for the largest height that any fold reached.
      const tallest = Math.max(...frames.flatMap((f) => f.fold))
      const folds = frames[0]!.fold.length
      for (let k = 0; k < folds; k++) {
        const series = frames.map((f) => f.fold[k]!)
        for (const [i, v] of series.slice(1).entries())
          expect(Math.abs(v - series[i]!), `fold ${k} jumped after the turn`).toBeLessThanOrEqual(allowance(tallest, frames[i + 1]!.at - frames[i]!.at))
      }
      expect(at, 'the fold had begun to open').toBeGreaterThan(0)
      await expect(rows.nth(count - 1)).toHaveAttribute('aria-expanded', 'false')

      // Ten fast clicks, alternating: the end is what the picks say, and the folds settle.
      let openIndex: number | null = null
      for (let n = 0; n < 10; n++) {
        const pick = n % 2 === 0 ? 0 : count - 1
        await rows.nth(pick).click()
        openIndex = openIndex === pick ? null : pick
      }
      await settled(scope)
      for (let k = 0; k < count; k++) await expect(rows.nth(k)).toHaveAttribute('aria-expanded', String(k === openIndex))
      const open = list(scope).locator('[data-state="open"]')
      await expect(open).toHaveCount(openIndex === null ? 0 : 1)
      await expect(list(scope).locator('[data-state="closed"]').first()).toBeAttached()
    })

    test('closing content is out of reach of Tab and of the accessibility tree at once', async ({ page }) => {
      const scope = await show(page, where)
      const rows = names(scope)
      const count = await rows.count()
      const opened = rows.first()
      await expect(opened).toHaveAttribute('aria-expanded', 'true')
      // Slow every animation down, so the closing fold stays in the "closing" state while it is looked at.
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Animation.enable')
      await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.02 })
      const title = (await opened.locator('span').first().textContent()) ?? ''
      await rows.nth(count - 1).click()
      const fold = opened.locator('xpath=ancestor::li[1]').locator('[data-state]').first()
      await expect(fold).toHaveAttribute('data-state', 'closing')
      const reach = await fold.evaluate((el) => {
        const button = el.querySelector<HTMLElement>('button')
        if (!button) return { found: false, focused: false, inert: false }
        button.focus()
        return { found: true, focused: document.activeElement === button, inert: button.closest('[inert]') !== null }
      })
      expect(reach.found, 'the closing fold still holds its Start button').toBe(true)
      expect(reach.inert, 'closing content is inert').toBe(true)
      expect(reach.focused, 'closing content takes no focus').toBe(false)
      const tree = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: { ignored?: boolean; name?: { value?: string } }[] }
      const live = tree.nodes.filter((n) => !n.ignored && n.name?.value === `Start ${title}`)
      expect(live, 'closing content is not in the accessibility tree').toHaveLength(0)
      await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 })
    })

    test('keys and reduced motion run no animation', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const scope = await show(page, where)
      const rows = names(scope)
      const count = await rows.count()
      const running = () =>
        scope.evaluate((root) =>
          document
            .getAnimations()
            .map((a) => {
              const effect = a.effect as KeyframeEffect | null
              const target = effect?.target ?? null
              return target && root.contains(target)
                ? `${target.tagName}.${target.className} ${effect?.pseudoElement ?? ''} ${a.constructor.name} ${(a as CSSTransition).transitionProperty ?? (a as CSSAnimation).animationName}`
                : ''
            })
            .filter(Boolean),
        )
      await rows.nth(count - 1).click()
      // Nothing travels; a fade of at most 120ms stays (index.css), so opacity is left out.
      expect(
        (await running()).filter((a) => !a.endsWith(' opacity')),
        'a motion runs with reduced motion',
      ).toEqual([])
      await settled(scope)
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await rows.first().focus()
      await page.keyboard.press('Enter')
      expect(await running(), 'an animation runs after a key').toEqual([])
      await settled(scope)
      await expect(rows.first()).toHaveAttribute('aria-expanded', 'true')
    })

    // The board holds at most 20 walkthroughs, and a title at most 120 characters.
    for (const count of [0, 1, 20]) {
      for (const long of [false, true]) {
        test(`${count} walkthroughs${long ? ' with very long names' : ''} at 200% zoom overflow nowhere sideways`, async ({ page }) => {
          await page.setViewportSize({ width: 720, height: 450 })
          const text = await withWalkthroughs(count, (n) =>
            long ? `Walkthrough ${n} ${'unbroken'.repeat(6)} ${'with a very long name '.repeat(2)}` : `Walkthrough ${n}`,
          )
          const scope = await show(page, where, text)
          await expect(scope).toBeVisible()
          if (count === 0) await expect(names(scope)).toHaveCount(0)
          else await expect(names(scope).first()).toBeVisible()
          const open = names(scope).first()
          if (count > 0 && (await open.getAttribute('aria-expanded')) !== 'true') await open.click()
          await settled(scope)
          const over = await scope.evaluate((root) => {
            const out: string[] = []
            for (const el of [root, ...root.querySelectorAll<HTMLElement>('[data-scroll]')]) {
              if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.tagName} ${el.scrollWidth} > ${el.clientWidth}`)
            }
            const box = root.getBoundingClientRect()
            for (const el of root.querySelectorAll<HTMLElement>('li, button')) {
              const r = el.getBoundingClientRect()
              if (r.width > 0 && r.right > box.right + 1) out.push(`${el.tagName} reaches ${r.right} past ${box.right}`)
            }
            return out.slice(0, 5)
          })
          expect(over).toEqual([])
          if (count > 0) await expect(list(scope)).toBeVisible()
        })
      }
    }
  })
}

test('a draft in a note field of a part that closes and opens again is still there', async ({ page }) => {
  await open(page, REFUND)
  await pickPart(page, 'policy-check')
  const composer = page.locator('[data-composer]')
  await composer.fill('The first note')
  await composer.press('ControlOrMeta+Enter')
  const notes = inspector(page).getByRole('region', { name: 'Notes' })
  await notes.getByRole('button', { name: 'Edit note' }).click()
  const field = inspector(page).getByRole('textbox', { name: 'Edit note' })
  await field.fill('Words that are not saved yet')
  const group = notes.getByRole('button', { name: /^Notes/ })
  await group.click()
  await settled(inspector(page))
  await expect(group).toHaveAttribute('aria-expanded', 'false')
  await group.click()
  await settled(inspector(page))
  await expect(inspector(page).getByRole('textbox', { name: 'Edit note' })).toHaveValue('Words that are not saved yet')
})
