/// <reference lib="dom" />
/**
 * The panel: one inset on three sides, a width that follows the window until the user sets one, a first view that says what
 * waits, the words You and Agent in a thread, and a change of view that never moves the panel.
 */
import type { Locator, Page } from '@playwright/test'
import { expect, test } from './test.ts'
import { box, expectNear, fontsReady, textBox } from './geometry.ts'
import { settleMap, showReview } from './helpers.ts'
import { everyState, seedFolder } from './states.ts'

const BOARD_TITLE = 'URL shortener: create and open a short link'
const SIZES = [
  { width: 1440, height: 900, side: 439 },
  { width: 1211, height: 800, side: 384 },
]

const panel = (page: Page) => page.getByTestId('inspector')
const card = (page: Page, id: string) => page.locator(`.react-flow__node-card[data-id="${id}"]`)

/** The url-shortener board with a note in every state, so the panel has a first view with things waiting and a part with a thread. */
async function openStates(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size)
  const { text, layer } = await everyState()
  await seedFolder(page, text, layer)
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  await settleMap(page)
  await fontsReady(page)
}

/** The change of view has ended: nothing in the panel is still arriving or leaving. */
const arrived = (page: Page) =>
  page.waitForFunction(() => {
    const aside = document.querySelector('aside[data-testid="inspector"]')
    return !!aside && aside.getAnimations({ subtree: true }).length === 0 && aside.querySelectorAll('[class*="ghosts"] > *').length === 0
  })

/** Where each of these elements' own text starts. */
const starts = (scope: Locator, selector: string) =>
  scope.locator(selector).evaluateAll((els) =>
    els.map((el) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const first = Array.from(range.getClientRects()).find((r) => r.width > 0)
      return Math.round((first?.left ?? Number.NaN) * 10) / 10
    }),
  )

for (const size of SIZES) {
  test.describe(`at ${size.width}`, () => {
    test('the panel has one inset of 24px on the left, the right and the top of its first page, with or without a scrollbar', async ({ page }) => {
      await openStates(page, size)
      const side = panel(page)
      const scroll = side.locator('[data-scroll]')
      const edges = async () => {
        const area = await box(scroll)
        const title = await box(side.locator('[data-scroll] h3').first().locator('xpath=ancestor::section[1]'))
        // The goal of the board stands over the first section.
        const goal = await box(side.locator('[data-scroll] p').first())
        // The top is the panel's: it is above the part that scrolls.
        const top = goal.top - (await box(side)).top
        return { left: title.left - area.left, right: area.right - title.right, top, goalLeft: goal.left - area.left }
      }
      // The first view: the goal starts at the top inset, on the edge of the sections.
      const first = await edges()
      expectNear(first.left, 24, 'left inset, first view')
      expectNear(first.right, 24, 'right inset, first view')
      expectNear(first.goalLeft, 24, 'left inset of the goal')
      expectNear(first.top, 24, 'top inset, first view')
      // A part with a long explanation scrolls, and its edges stay where they were.
      await card(page, 'create-endpoint').click()
      const title = side.getByRole('heading', { level: 2 })
      await expect(title).toHaveText('Create endpoint')
      await arrived(page)
      const bar = await box(title.locator('xpath=..'))
      const area = await box(scroll)
      expectNear(bar.left - area.left, 24, 'left inset, part')
      expectNear(area.right - bar.right, 24, 'right inset, part')
      // Back and the cross stand on one line of 32px in a head of 40px, and the title starts under it.
      const [back, close] = [await box(side.getByRole('button', { name: /^Back to / })), await box(side.getByRole('button', { name: 'Close', exact: true }))]
      expectNear(bar.top - (await box(side)).top, 40, 'the head over the title, part')
      expectNear((back.top + back.bottom) / 2, (close.top + close.bottom) / 2, 'the middle of Back against the middle of the cross')
      const [scrolls, atTop] = await scroll.evaluate((el) => [el.scrollHeight > el.clientHeight, el.scrollTop === 0] as const)
      expect(atTop).toBe(true)
      // Make the content longer than the panel, whatever the board gives, so the scrollbar is there.
      await scroll.evaluate((el) => {
        const filler = document.createElement('div')
        filler.style.height = '3000px'
        el.firstElementChild!.append(filler)
      })
      expect(scrolls || (await scroll.evaluate((el) => el.scrollHeight > el.clientHeight))).toBe(true)
      const withBar = await box(title.locator('xpath=..'))
      expectNear(withBar.right, bar.right, 'right edge of the text when a scrollbar shows')
      expectNear(withBar.left, bar.left, 'left edge of the text when a scrollbar shows')
    })

    test('every heading, label, paragraph and row of a view starts on one left edge', async ({ page }) => {
      await openStates(page, size)
      const side = panel(page)
      const edge = (await box(side.locator('[data-scroll]'))).left + 24
      // The first view: labels of the sections, the rows and the empty line.
      const first = [
        ...(await starts(side, '[data-scroll] section > div:first-child h3 > button > span:first-child')),
        ...(await starts(side, '[data-scroll] section li button > span > span:first-child')),
      ]
      expect(first.length).toBeGreaterThan(2)
      for (const x of first) expectNear(x, edge, 'first view')
      // A part: the title, the summary, the labels, the rows of its connections and the line of its counts.
      await card(page, 'create-endpoint').click()
      await expect(side.getByRole('heading', { level: 2 })).toHaveText('Create endpoint')
      await arrived(page)
      const part = [
        ...(await starts(side, '[data-scroll] h2')),
        ...(await starts(side, '[data-scroll] section > div:first-child h3 > button > span:first-child')),
        ...(await starts(side, '[data-scroll] section li button > span > span:first-child')),
        ...(await starts(side, '[data-scroll] [data-overview-count]:first-child')),
      ]
      expect(part.length).toBeGreaterThan(3)
      for (const x of part) expectNear(x, edge, 'part')
    })

    test('the width follows the window, and the width the user sets is kept', async ({ page }) => {
      await openStates(page, size)
      const side = panel(page)
      const handle = page.getByRole('separator', { name: 'Sidebar width' })
      expectNear((await box(side)).width, size.side, 'default width')
      await expect(handle).toHaveAttribute('aria-valuenow', String(size.side))
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('anatomy:sidebar') ?? '{}').width)).toBeUndefined()
      // A key moves it from the shown width, and the number says the width that is shown.
      await handle.focus()
      await page.keyboard.press('ArrowLeft')
      await expect(handle).toHaveAttribute('aria-valuenow', String(size.side + 16))
      expectNear((await box(side)).width, size.side + 16, 'width after a key')
      // A drag too, and it is still there after a reload.
      const at = await box(handle)
      await page.mouse.move(at.left + 4, 400)
      await page.mouse.down()
      await page.mouse.move(at.left - 36, 400, { steps: 6 })
      await page.mouse.up()
      const set = Number(await handle.getAttribute('aria-valuenow'))
      expect(set).toBeGreaterThan(size.side + 16)
      await page.reload()
      await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
      expectNear((await box(panel(page))).width, set, 'width after a reload')
      // A double press on the edge goes back to the default and forgets the width.
      await page.getByRole('separator', { name: 'Sidebar width' }).dblclick()
      expectNear((await box(panel(page))).width, size.side, 'width after a double press')
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('anatomy:sidebar') ?? '{}').width)).toBeUndefined()
    })
  })
}

test('a width of 320, which an older version stored for everyone, counts as not set', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('anatomy:sidebar', JSON.stringify({ open: true, width: 320, groups: {} })))
  await openStates(page, SIZES[0]!)
  expectNear((await box(panel(page))).width, 439, 'width')
})

test('a width that the window cannot follow stays inside the least and the most', async ({ page }) => {
  await openStates(page, { width: 1100, height: 800 })
  expectNear((await box(panel(page))).width, 384, 'at the narrow end')
  await page.setViewportSize({ width: 2400, height: 900 })
  await expect.poll(async () => Math.round((await box(panel(page))).width)).toBe(640)
})

test('the first view says what waits and lists the walkthroughs, with no outline of parts', async ({ page }) => {
  await openStates(page, SIZES[0]!)
  const side = panel(page)
  await expect(side.getByRole('region', { name: 'Waiting for you' })).toBeVisible()
  await expect(side.getByRole('region', { name: 'Walkthroughs' })).toBeVisible()
  await expect(side.getByRole('region', { name: 'Parts' })).toHaveCount(0)
  await expect(side.getByRole('region', { name: 'Yours' })).toHaveCount(0)
  const row = side.getByRole('region', { name: 'Waiting for you' }).getByRole('button', { name: /Note that has not been sent/ })
  await expect(row).toContainText('You')
  await expect(row).toContainText('Not sent')
  const answers = side.getByRole('region', { name: 'Waiting for you' }).getByRole('button', { name: /answer/ })
  await expect(answers).toContainText('Agent')
  // A row that is in Review goes to Review.
  await answers.click()
  await expect(side.getByRole('heading', { level: 2, name: 'Review' })).toBeVisible()
  await side.getByRole('button', { name: 'Close review' }).click()
  await expect(side.getByRole('region', { name: 'Waiting for you' })).toBeVisible()
})

test('a thread names who wrote each message with the words You and Agent, in one column', async ({ page }) => {
  await openStates(page, SIZES[0]!)
  const side = panel(page)
  await card(page, 'create-endpoint').click()
  await arrived(page)
  const notes = side.getByRole('region', { name: 'Notes' })
  await expect(notes.locator('span[data-from="you"]')).toHaveText(/^You/)
  await expect(notes.locator('span[data-from="agent"]')).toHaveText(/^Agent/)
  const text = async (words: string) => (await starts(notes, `p:has-text("${words}")`))[0]!
  expectNear(await text('Question the agent answered'), await text('The agent answered it.'), 'the words of the note and of the answer')
  expect((await starts(notes, 'span[data-from]')).length).toBe(2)
  const [a, b] = await starts(notes, 'span[data-from]')
  expectNear(a!, b!, 'the word You and the word Agent')
  // A reader that does not see color hears who wrote it.
  await expect(notes).toContainText('You, question: Question the agent answered')
  await expect(notes).toContainText('Agent, answered: The agent answered it.')
})

test('Review with nothing left says so in one line, and closes with its cross', async ({ page }) => {
  await page.setViewportSize(SIZES[0]!)
  const { text, layer } = await everyState()
  // One answered question and nothing else: settling it leaves Review empty.
  const one = (layer.notes as { id: string }[]).filter((n) => n.id === 'note-state02')
  await seedFolder(page, text, {
    ...layer,
    notes: one,
    answers: (layer.answers as { id: string }[]).filter((a) => a.id === 'note-state02'),
    sent: { ...layer.sent, items: layer.sent.items.filter((i) => i.id === 'note-state02') },
  })
  await page.goto('/')
  await expect(page.locator('.react-flow__node-card').first()).toBeVisible()
  const side = panel(page)
  await showReview(page)
  await side.getByRole('button', { name: 'Keep' }).click()
  await expect(side.getByText('Nothing left to review.')).toBeVisible()
  await expect(side.getByRole('region')).toHaveCount(0)
  // The button in the bar goes when nothing is in Review; the cross in the panel is the way out.
  await expect(page.getByRole('banner').getByRole('button', { name: /^Review/ })).toHaveCount(0)
  await side.getByRole('button', { name: 'Close review' }).click()
  await expect(side.getByRole('region', { name: 'Walkthroughs' })).toBeVisible()
  await expect(side.getByRole('region', { name: 'Waiting for you' })).toHaveCount(0)
})

/** Samples the panel on every frame: where the title and the note field are, and how many pictures of an old view there are. */
async function sample(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: { text: string; top: number; left: number; composer: number; ghosts: number; views: number }[]; __go: boolean }
    w.__frames = []
    w.__go = true
    const tick = () => {
      const aside = document.querySelector('aside[data-testid="inspector"]')!
      const title = aside.querySelector('[data-scroll] h2')
      const r = title?.getBoundingClientRect()
      const composer = aside.querySelector('textarea[name="note-text"]')?.closest('form')?.getBoundingClientRect()
      w.__frames.push({
        text: title?.textContent ?? '',
        top: r?.top ?? Number.NaN,
        left: r?.left ?? Number.NaN,
        composer: composer?.top ?? Number.NaN,
        ghosts: aside.querySelectorAll('[class*="ghosts"] > *').length,
        views: aside.querySelectorAll('[data-scroll] > div').length,
      })
      if (w.__go) requestAnimationFrame(tick)
    }
    tick()
  })
}

const frames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames: { text: string; top: number; left: number; composer: number; ghosts: number; views: number }[]; __go: boolean }
    w.__go = false
    return w.__frames
  })

test('a change of view does not move the panel: the title and the note field keep their place and at most one picture of the old view shows', async ({
  page,
}) => {
  await openStates(page, SIZES[0]!)
  const side = panel(page)
  await sample(page)
  await card(page, 'create-endpoint').click()
  await expect(side.getByRole('heading', { level: 2 })).toHaveText('Create endpoint')
  await arrived(page)
  await card(page, 'link-store').click()
  await expect(side.getByRole('heading', { level: 2 })).toHaveText('Link store')
  await arrived(page)
  await side.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(side.getByRole('region', { name: 'Waiting for you' })).toBeVisible()
  await arrived(page)
  const log = await frames(page)
  const parts = log.filter((f) => f.text && f.text !== BOARD_TITLE)
  const tops = new Set(parts.map((f) => Math.round(f.top)))
  expect(tops.size, `the title stood at ${[...tops].join(', ')}`).toBe(1)
  const composers = new Set(log.map((f) => Math.round(f.composer)).filter((y) => !Number.isNaN(y)))
  expect(composers.size, `the note field stood at ${[...composers].join(', ')}`).toBe(1)
  for (const text of new Set(parts.map((f) => f.text))) {
    const xs = parts.filter((f) => f.text === text).map((f) => f.left)
    expect(Math.max(...xs) - Math.min(...xs), `the title ${text} moved`).toBeLessThanOrEqual(8.5)
  }
  // The old view was there as a picture, once at a time.
  expect(Math.max(...log.map((f) => f.ghosts))).toBe(1)
  expect(Math.max(...log.map((f) => f.views))).toBe(1)
  expect(log.at(-1)!.ghosts).toBe(0)
})

test('with reduced motion nothing moves across', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openStates(page, SIZES[0]!)
  const side = panel(page)
  await sample(page)
  await card(page, 'create-endpoint').click()
  await expect(side.getByRole('heading', { level: 2 })).toHaveText('Create endpoint')
  await arrived(page)
  await card(page, 'link-store').click()
  await expect(side.getByRole('heading', { level: 2 })).toHaveText('Link store')
  await arrived(page)
  const log = await frames(page)
  for (const text of ['Create endpoint', 'Link store']) {
    const xs = log.filter((f) => f.text === text).map((f) => f.left)
    expect(xs.length).toBeGreaterThan(0)
    expect(Math.max(...xs) - Math.min(...xs), `${text} moved sideways`).toBeLessThanOrEqual(0.5)
  }
  expect(Math.max(...log.map((f) => f.ghosts))).toBe(0)
})

test('the word In and the name of the group sit on one baseline', async ({ page }) => {
  await openStates(page, SIZES[0]!)
  const side = panel(page)
  await card(page, 'link-store').click()
  await arrived(page)
  const bottoms = await side.locator('p', { hasText: /^In/ }).evaluate((p) => {
    const bottom = (node: Node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const rect = Array.from(range.getClientRects()).find((r) => r.width > 0)
      return rect?.bottom ?? Number.NaN
    }
    return { word: bottom(p.firstChild!), name: bottom(p.querySelector('button span')!) }
  })
  expectNear(bottoms.word, bottoms.name, 'the bottom of In against the group name')
})

test('clicking fast between five parts leaves one view and no picture of an old one', async ({ page }) => {
  await openStates(page, SIZES[0]!)
  const side = panel(page)
  await sample(page)
  const ids = ['web-form', 'visitor-browser', 'create-endpoint', 'link-store', 'edge-dns']
  for (const id of ids) await card(page, id).click({ delay: 0 })
  await expect(side.getByRole('heading', { level: 2 })).toHaveText('Domain and routing')
  await arrived(page)
  const log = await frames(page)
  expect(Math.max(...log.map((f) => f.ghosts))).toBeLessThanOrEqual(1)
  const last = log.at(-1)!
  expect(last.ghosts).toBe(0)
  expect(last.views).toBe(1)
  await expect(side.getByRole('heading', { level: 2 })).toHaveCount(1)
})

test('a change of view made with the keyboard does not animate at all', async ({ page }) => {
  await openStates(page, SIZES[0]!)
  const side = panel(page)
  await card(page, 'create-endpoint').click()
  await expect(side.getByRole('heading', { level: 2 })).toHaveText('Create endpoint')
  await arrived(page)
  await side.getByRole('heading', { level: 2 }).focus()
  await sample(page)
  await page.keyboard.press('Escape')
  await arrived(page)
  const log = await frames(page)
  expect(Math.max(...log.map((f) => f.ghosts))).toBe(0)
  await expect(side.getByRole('region', { name: 'Waiting for you' })).toBeVisible()
})

test('the panel takes 30.5 percent of the window from 384 to 640, and the user can drag it to 720', async ({ page }) => {
  await openStates(page, { width: 1280, height: 800 })
  for (const [width, wide] of [
    [1280, 390],
    [1440, 439],
    [1920, 586],
    [2560, 640],
  ] as const) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(async () => (await box(panel(page))).width, { message: `${width} wide` }).toBe(wide)
  }
  const handle = page.getByRole('separator', { name: 'Sidebar width' })
  await expect(handle).toHaveAttribute('aria-valuemax', '720')
  const at = await box(handle)
  await page.mouse.move(at.left + at.width / 2, 400)
  await page.mouse.down()
  await page.mouse.move(at.left - 600, 400, { steps: 5 })
  await page.mouse.up()
  await expect.poll(async () => (await box(panel(page))).width).toBe(720)
  // A width that the user chose stays when the window changes.
  await page.setViewportSize({ width: 1920, height: 900 })
  await expect.poll(async () => (await box(panel(page))).width).toBe(720)
})

test('the notes on the board are closed at first and say what is new, and what the user opened stays open', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const { text, layer } = await everyState()
  const base = { target: { type: 'board' }, targetFingerprint: 'any', createdAt: '2026-11-14T00:00:00.000Z', updatedAt: '2026-11-14T00:00:00.000Z' }
  layer.notes = [
    { id: 'note-board01', kind: 'note', text: 'Not sent yet', ...base },
    { id: 'note-board02', kind: 'question', text: 'Answered already', ...base },
  ]
  layer.answers = [{ id: 'note-board02', response: { respondsTo: 'feedback-state01', status: 'answered', text: 'It is so.', changed: [] } }]
  await seedFolder(page, text, layer)
  await page.goto('/')
  await settleMap(page)
  const notes = panel(page).getByRole('region', { name: 'Notes', exact: true })
  const row = notes.getByRole('button', { name: /^Notes/ })
  await expect(row).toHaveAttribute('aria-expanded', 'false')
  await expect(row).toContainText('2')
  await expect(row).toContainText('1 not sent')
  await expect(row).toContainText('1 answer')
  await expect(notes.getByText('Not sent yet')).toHaveCount(0)
  await expect(
    panel(page)
      .getByRole('region', { name: 'Walkthroughs' })
      .getByRole('button', { name: /^Walkthroughs/ }),
  ).toHaveAttribute('aria-expanded', 'true')
  await row.click()
  await expect(notes.getByText('Not sent yet')).toBeVisible()
  await page.reload()
  await settleMap(page)
  await expect(row).toHaveAttribute('aria-expanded', 'true')
})

test('Show all stands as far below the last row as the rows stand from each other', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { board, layer } = await everyState()
  const full = board as typeof board & { scenarios: { id: string; title: string }[] }
  const [first] = full.scenarios
  full.scenarios = Array.from({ length: 7 }, (_, i) => ({ ...first!, id: `walk-${i}`, title: `Walkthrough ${i}` }))
  await seedFolder(page, JSON.stringify(full), layer)
  await page.goto('/')
  await settleMap(page)
  const walks = panel(page).getByRole('region', { name: 'Walkthroughs' })
  // The open one is taller than a row.
  await walks.getByRole('button', { name: /^Walkthrough 0/ }).click()
  await arrived(page)
  /** Where the words of a row are. */
  const words = async (text: string) => textBox(walks.getByText(text, { exact: true }))
  const [before, last, more] = [await words('Walkthrough 3'), await words('Walkthrough 4'), await words('Show all 7')]
  expectNear(more.top - last.bottom, last.top - before.bottom, 'the room over Show all')
})

test('an answered note says its state on a line of its own, and what changed on the next', async ({ page }) => {
  const { board, text, layer } = await everyState()
  const answer = layer.answers.find((a) => a.id === 'note-state03')!
  for (const parts of [1, 6]) {
    answer.response.changed = board.components.slice(0, parts).map((c) => c.id)
    await page.goto('/favicon.svg')
    await page.evaluate(() => localStorage.clear())
    await page.setViewportSize({ width: 1440, height: 900 })
    await seedFolder(page, text, structuredClone(layer))
    await page.goto('/')
    await settleMap(page)
    await card(page, 'link-store').click()
    await arrived(page)
    const line = panel(page).getByText('Changed:')
    const state = panel(page).locator('p svg[data-state="adopted"]').locator('..')
    const [above, under] = [await box(state), await box(line)]
    expect(under.top, `${parts} parts`).toBeGreaterThanOrEqual(above.bottom - 0.5)
    expectNear(under.left, above.left, `${parts} parts: the left edge`)
    // The names go on after "Changed:" as text does, and what does not fit wraps to its left edge.
    const word = await textBox(line)
    const names = await line.getByRole('button').evaluateAll((all) => all.flatMap((el) => [...el.getClientRects()].map(({ left, top }) => ({ left, top }))))
    expectNear(names[0]!.top, word.top, `${parts} parts: the first name is on the line of "Changed:"`)
    expect(names[0]!.left, `${parts} parts: the first name is after "Changed:"`).toBeGreaterThan(word.left + 40)
    if (parts > 1) expectNear(Math.min(...names.map((n) => n.left)), word.left, `${parts} parts: the next line`)
  }
})
