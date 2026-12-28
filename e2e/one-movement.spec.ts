/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { boardName, boardsOfRun } from './helpers.ts'
import { SHORTENER } from './states.ts'
import { expect, test } from './test.ts'
import { click, lit, openStand, rest, standOf, STATES, WAYS, type Stand } from './ways.ts'

/** The longest that a way from the Overview to the map may move, from the frame that shows the map. */
const MOVES_MS = 400
/** One frame of the screen. A busy machine draws fewer, so what the app does is counted in frames, and not by the clock of the machine. */
const FRAME_MS = 1000 / 60

/** How long nothing moves before a film ends: longer than any wait in the app before a second movement. */
const STILL_MS = 400

/** What one frame shows, read after it was painted. */
interface Frame {
  at: number
  view: string
  camera: string
  /** What is lit on the map, what the panel is about, and the words in the box of the walkthrough. */
  shows: string
  /** When the last animation that runs now ends. */
  until: number
  /** How long that animation takes. */
  takes: number
  /** That animation. */
  who: string
}

/** Films every frame of what `act` does, until nothing has moved for a while. The first frame is the one before it. */
async function film(page: Page, act: () => Promise<unknown>): Promise<Frame[]> {
  await page.evaluate(() => {
    const frames: unknown[] = []
    const { port1, port2 } = new MessageChannel()
    const text = (selector: string) => document.querySelector<HTMLElement>(selector)?.innerText ?? ''
    const ids = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].map((el) => el.dataset.id ?? el.dataset.mark).sort()
    // A message is read after the frame that asked for it is painted, so this is what the reader sees and nothing before it.
    port1.onmessage = () => {
      const ends = document
        .getAnimations()
        .map((a) => {
          const { target } = a.effect as KeyframeEffect
          const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'slide'
          const takes = Number(a.effect?.getComputedTiming().endTime ?? 0)
          return { takes, end: takes + Number(a.startTime ?? 0), who: `${name} of ${target?.getAttribute('class')}` }
        })
        .filter(({ end }) => Number.isFinite(end))
        .sort((a, b) => b.end - a.end)
      frames.push({
        at: performance.now(),
        view: document.querySelector('main')?.dataset.view ?? '',
        camera: document.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '',
        shows: JSON.stringify([
          ids('.react-flow__node-card.selected, .react-flow__node-card [data-selected], .react-flow__edge.selected, [data-mark][data-selected]'),
          ids('.react-flow [data-highlighted]'),
          text('aside[data-testid="inspector"]:not([inert]) h2'),
          text('main [data-covers-map]'),
        ]),
        until: ends[0]?.end ?? 0,
        takes: ends[0]?.takes ?? 0,
        who: ends[0]?.who ?? '',
      })
      if ((window as unknown as { filming: boolean }).filming) requestAnimationFrame(() => port2.postMessage(0))
    }
    Object.assign(window, { filming: true, frames })
    requestAnimationFrame(() => port2.postMessage(0))
  })
  await rest(page)
  await act()
  await page.waitForFunction((ms) => {
    const all = (window as unknown as { frames: Frame[] }).frames
    const last = all.at(-1)!
    const change = all.findLast((f, i) => i > 0 && (f.view !== all[i - 1]!.view || f.camera !== all[i - 1]!.camera || f.shows !== all[i - 1]!.shows))
    return change !== undefined && last.at - Math.max(change.at, ...all.map((f) => f.until)) > ms
  }, STILL_MS)
  return page.evaluate(() => {
    const made = window as unknown as { filming: boolean; frames: Frame[] }
    made.filming = false
    return made.frames
  })
}

/** The frames that show the map, after the Overview. */
const arrival = (frames: Frame[]) => frames.slice(frames.findIndex((f) => f.view === 'overview')).filter((f) => f.view === 'map')

const distinct = <T>(values: T[]) => values.filter((v, i) => i === 0 || v !== values[i - 1])

/** Every way of the table that starts on the Overview and ends on the map, and the last press of it alone is filmed. */
const LAST: Record<string, (page: Page, stand: Stand) => Promise<unknown>> = {
  'a part on the Overview': (page, s) => click(page, `[data-about-link="${s.a}"]`),
  'an open item on the Overview': (page) => click(page, '[data-testid="overview"] [data-about-link]'),
  'the first walkthrough on the Overview': (page) => click(page, '[data-testid="overview"] button', 'Start the first'),
  'Start on the Overview': (page) => click(page, '[data-walk]:nth-child(2) button'),
  'Continue on the Overview': (page) => click(page, '[data-testid="overview"] button', /^Continue, step/),
  'the link to the notes on the Overview': (page) => click(page, '[data-waiting-for="answers"]'),
  'a part in the search': (page, s) => click(page, '[role="option"]', s.names[s.a]!),
  'the buttons of the Overview and the Map': (page) => click(page, 'nav[aria-label="Places"] button', 'Map'),
  'Back in the browser': (page) => page.evaluate(() => window.history.back()),
}
/** The page of the Overview that each way starts on. */
const PAGE: Record<string, string> = { 'an open item on the Overview': '3', 'Start on the Overview': '2' }

/** A board of one part, one of sixty parts, the shortener and one of long words. `EVERY_PAIR=1` runs every board from every state. */
const BOARDS = ['e2e/fixtures/one-part.board.json', 'e2e/fixtures/sixty-parts-walkthrough.board.json', SHORTENER, 'e2e/fixtures/worst-text.board.json']

/** What the map was on before the Overview. Every board starts from the first, and one board from each. */
const FROM = ['the Overview, over a part over a step', 'the Overview, over a part', 'the Overview, over a step']

test.use({ trace: 'off' })

test.describe('from the Overview to the map is one movement', () => {
  test('every way here is a way of the table', () => {
    expect(WAYS.map((w) => w.name)).toEqual(expect.arrayContaining(Object.keys(LAST)))
  })
  for (const file of boardsOfRun(BOARDS))
    for (const from of process.env.EVERY_PAIR || file === SHORTENER ? FROM : FROM.slice(0, 1))
      test(`${boardName(file)}, from ${from}`, async ({ page }) => {
        test.setTimeout(90_000)
        await page.setViewportSize({ width: 1440, height: 900 })
        const stand = await standOf(file)
        await openStand(page, stand)
        const wrong: string[] = []
        for (const [name, press] of Object.entries(LAST)) {
          await page.reload()
          await page.locator('.react-flow[data-opened]').waitFor({ state: 'attached' })
          await page.locator('[data-notes-button]').waitFor()
          if ((await page.evaluate(() => document.querySelector('main')?.dataset.view)) !== 'map') await click(page, 'nav[aria-label="Places"] button', 'Map')
          await rest(page)
          await STATES.find((s) => s.name === from)!.enter(page, stand)
          // One button of the first page starts the first walkthrough, or goes back to the one that goes on.
          if (WAYS.find((w) => w.name === name)!.closed?.(await lit(page))) continue
          await page.keyboard.press(PAGE[name] ?? '1')
          if (name === 'a part in the search') {
            await page.keyboard.press('ControlOrMeta+k')
            await page.getByRole('dialog', { name: 'Command menu' }).getByRole('combobox').fill(stand.names[stand.a]!)
          }
          await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'))
          const frames = arrival(await film(page, () => press(page, stand)))
          if (frames.length === 0) {
            wrong.push(`${name}: the map never came`)
            continue
          }
          const cameras = distinct(frames.map((f) => f.camera))
          const shows = distinct(frames.map((f) => f.shows))
          const moved = frames.findLastIndex((f, i) => i > 0 && (f.camera !== frames[i - 1]!.camera || f.shows !== frames[i - 1]!.shows))
          // An animation runs from the first frame that has it.
          const last = frames.toSorted((a, b) => b.until - a.until)[0]!
          const ends = Math.round(Math.max(moved * FRAME_MS, frames.findIndex((f) => f.until === last.until) * FRAME_MS + last.takes))
          if (cameras.length > 1)
            wrong.push(`${name}: the map moved after it showed, ${cameras.length - 1} times, until frame ${moved}: ${cameras.slice(0, 4).join(' then ')}`)
          if (shows.length > 1) wrong.push(`${name}: what is lit changed after the map showed: ${shows.join(' then ')}`)
          if (ends >= MOVES_MS) wrong.push(`${name}: it ends after ${ends} ms, with ${last.who}`)
        }
        expect(wrong).toEqual([])
      })
})
