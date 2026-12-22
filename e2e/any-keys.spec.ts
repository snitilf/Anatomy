/// <reference lib="dom" />
import type { Page } from '@playwright/test'
import { open, settleMap } from './helpers.ts'
import { look, start } from './interaction.ts'
import { expect, test } from './test.ts'

/** Walks per board, and presses per walk. `ANY_KEYS_WALKS=80` makes a long run, and `ANY_KEYS_SEED` starts it somewhere else. */
const WALKS = Number(process.env.ANY_KEYS_WALKS ?? 5)
const SEED = Number(process.env.ANY_KEYS_SEED ?? 1)
const PRESSES = 10
/** Escape reaches calm in no more presses than this, from anywhere. */
const LADDER = 6

/** The same numbers for the same seed, so a walk that fails can be walked again. */
function dice(seed: number) {
  let a = seed >>> 0
  return (below: number) => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
  }
}

// Every key the app answers to, but not the ones that end the board, such as Start screen, or open a picker of the system.
const KEYS =
  'Escape Enter Space Tab Tab Shift+Tab ArrowRight ArrowLeft ArrowUp ArrowDown v h p o c m j k ] / ? 1 2 3 g+o g+m ControlOrMeta+k ControlOrMeta+Enter ControlOrMeta+z ControlOrMeta+Shift+z Alt+ArrowRight Alt+ArrowLeft Shift+Digit1 + - Backspace'.split(
    ' ',
  )

/** One press, click, hover, drag or written word, by chance. Says what it did. */
async function anything(page: Page, roll: (below: number) => number, size: { width: number; height: number }): Promise<string> {
  const x = 4 + roll(size.width - 8)
  const y = 4 + roll(size.height - 8)
  const kind = roll(10)
  if (kind < 5) {
    const key = KEYS[roll(KEYS.length)]!
    for (const one of /^g\+/.test(key) ? key.split('+') : [key]) await page.keyboard.press(one)
    return key
  }
  if (kind === 5) {
    await page.keyboard.type('some words')
    return 'types'
  }
  await page.mouse.move(x, y, { steps: 2 })
  if (kind === 6) return `hovers ${x},${y}`
  if (kind === 7) {
    await page.mouse.down()
    await page.mouse.move(x + roll(120) - 60, y + roll(120) - 60, { steps: 3 })
    // Half the time Escape comes while the thing is still in hand.
    if (roll(2) === 0) await page.keyboard.press('Escape')
    await page.mouse.up()
    return `drags from ${x},${y}`
  }
  await page.mouse.click(x, y)
  return `clicks ${x},${y}`
}

/** The words in the note fields that are kept nowhere: not saved, and not as a draft. */
const unkept = (page: Page) =>
  page.evaluate(() => {
    // A line break is written in the kept JSON as one or more backslashes and an n.
    const flat = (text: string) => text.replace(/\\+n|\n/g, ' ')
    const kept = flat(Object.values(localStorage).join(' '))
    return [...document.querySelectorAll<HTMLTextAreaElement>('aside textarea')].map((t) => flat(t.value)).filter((text) => text.trim() && !kept.includes(text))
  })

const BOARDS: readonly [string, (page: Page) => Promise<unknown>][] = [
  ['a board with notes', (page) => start(page)],
  ['six parts', (page) => open(page, 'e2e/fixtures/url-shortener.board.json')],
  ['sixty parts', (page) => open(page, 'e2e/fixtures/sixty-parts.board.json')],
]

for (const [name, begin] of BOARDS)
  for (const [at, size] of [
    ['wide', { width: 1440, height: 900 }],
    ['narrow', { width: 1000, height: 760 }],
  ] as const)
    test(`whatever is pressed, Escape comes back to calm: ${name}, ${at}`, async ({ page }) => {
      test.setTimeout(30_000 + WALKS * 15_000)
      const problems: string[] = []
      page.on('pageerror', (e) => problems.push(e.message))
      page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && problems.push(m.text()))
      await begin(page)
      await page.setViewportSize(size)
      await settleMap(page)
      for (let walk = 0; walk < WALKS; walk++) {
        const roll = dice(SEED * 1000 + walk)
        const did: string[] = []
        for (let i = 0; i < PRESSES; i++) did.push(await anything(page, roll, size))
        const story = `walk ${SEED * 1000 + walk}: ${did.join(', ')}`
        // The draft of a word that was just typed is kept a moment later.
        await expect.poll(() => unkept(page), { message: `${story}: words that are not kept` }).toEqual([])
        const calm = async () => {
          const now = await look(page)
          return (
            now.selected === '-' &&
            // Neither a toast nor a tooltip is a step.
            now.layers.split(' | ').every((layer) => /^(-|toast|tooltip .*)$/.test(layer)) &&
            now.tool !== 'pen' &&
            now.tool !== 'circle' &&
            now.tool !== 'hand' &&
            now.walk === '-' &&
            now.held === '-' &&
            now.drawer !== 'drawer open' &&
            now.panel !== 'Review'
          )
        }
        let presses = 0
        while (!(await calm()) && presses <= LADDER) {
          await page.keyboard.press('Escape')
          await page.waitForTimeout(60)
          presses++
        }
        const now = await look(page)
        expect(presses, `${story}: ${JSON.stringify({ ...now, work: undefined })}`).toBeLessThanOrEqual(LADDER)
        if (presses > 0) expect(now.focusShown, `${story}: focus is on ${now.focus}`).toBe(true)
        expect(problems, story).toEqual([])
      }
    })
