import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseBoard } from '../board/validate'
import { emptyLayer } from '../layer/model'
import { placeCards } from '../layout/cards'
import type { Point, Rect } from '../layout/geometry'
import { computeGeometry } from './mapGeometry'
import { Drawn, LaneRuns, Obstacles, routeConnection, routeConnectionSteps, routeStats, TRACK, type Plan } from './routing'
import { zero } from '../test/zero'

/**
 * What the search of each board does, counted before the search read its runs by lane. Less work or more work is another search.
 * Cards are drawn as tall as their text and stay where they were placed, so there is more open room between them to search.
 */
const WORK = {
  'sixteen-parts': { searches: 11, expansions: 3_352 },
  'forty-parts': { searches: 47, expansions: 9_830 },
  'sixty-parts': { searches: 154, expansions: 68_219 },
}

/** A fixed row of numbers from 0 up to 1, the same on every machine. */
function numbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

type Run = [Point, Point]
const span = (p: number, q: number) => [Math.min(p, q), Math.max(p, q)] as const

/** The rules of `Drawn` with no index: every run is looked at. */
function plainly(runs: readonly Run[], [p, q]: Run) {
  const flat = p.y === q.y
  const at = flat ? p.y : p.x
  const [lo, hi] = flat ? span(p.x, q.x) : span(p.y, q.y)
  let shared = 0
  let tight = false
  let crossings = 0
  for (const [u, v] of runs) {
    if (u.x === v.x && u.y === v.y) continue
    const runFlat = u.y === v.y
    if (!runFlat && u.x !== v.x) continue
    const runAt = runFlat ? u.y : u.x
    const [from, to] = runFlat ? span(u.x, v.x) : span(u.y, v.y)
    if (flat === runFlat) {
      const common = Math.min(hi, to) - Math.max(lo, from)
      if (Math.abs(runAt - at) <= 4) shared += Math.max(0, common)
      if (Math.abs(runAt - at) <= TRACK - 0.5 && common > 0) tight = true
    } else if (runAt > lo && runAt < hi && at > from && at < to) crossings++
  }
  return { shared, tight, crossings }
}

/** Runs on whole and half pixels, some of them of no length and some slanted, left and right of zero. */
function manyRuns(next: () => number, count: number): Run[] {
  const value = () => Math.round((next() * 1200 - 600) * 2) / 2
  return Array.from({ length: count }, (_, n): Run => {
    const u = { x: value(), y: value() }
    if (n % 23 === 0) return [u, { ...u }]
    if (n % 29 === 0) return [u, { x: value(), y: value() }]
    return n % 2 ? [u, { x: value(), y: u.y }] : [u, { x: u.x, y: value() }]
  })
}

describe('the runs drawn so far', () => {
  it('answers as a look at every run does', () => {
    const next = numbers(7)
    const runs = manyRuns(next, 160)
    const drawn = new Drawn()
    drawn.add(runs)
    const asked = [...manyRuns(next, 600), ...runs].filter(([p, q]) => (p.x === q.x) !== (p.y === q.y))
    for (const [p, q] of asked) {
      const want = plainly(runs, [p, q])
      expect({ shared: drawn.shared(p, q), tight: drawn.tight(p, q), crossings: drawn.crossings(p, q) }).toEqual(want)
    }
  })

  it('answers the same for a step on a lane of a grid, whichever step of the lane comes first', () => {
    const next = numbers(11)
    const drawn = new Drawn()
    drawn.add(manyRuns(next, 160))
    const lanes = () => [...new Set(Array.from({ length: 60 }, () => Math.round((next() * 1300 - 650) * 2) / 2))].sort((a, b) => a - b)
    const xs = lanes()
    const ys = lanes()
    const runs = new LaneRuns(drawn, xs, ys)
    let tight = 0
    let dear = 0
    for (let n = 0; n < 6000; n++) {
      const i = Math.floor(next() * (xs.length - 1))
      const j = Math.floor(next() * (ys.length - 1))
      const flat = next() < 0.5
      const p = { x: xs[i]!, y: ys[j]! }
      const q = flat ? { x: xs[i + 1]!, y: p.y } : { x: p.x, y: ys[j + 1]! }
      const [lo, hi] = flat ? span(p.x, q.x) : span(p.y, q.y)
      const lane = flat ? j : i
      expect(runs.tight(flat, lane, lo, hi)).toBe(drawn.tight(p, q))
      expect(runs.cost(flat, lane, lo, hi)).toBe(drawn.cost(p, q))
      if (drawn.tight(p, q)) tight++
      if (drawn.cost(p, q) > 0) dear++
    }
    // The steps are of every sort, or the comparison says nothing.
    expect(tight).toBeGreaterThan(100)
    expect(tight).toBeLessThan(5900)
    expect(dear).toBeGreaterThan(100)
  })
})

describe('the work of the line search', () => {
  for (const [name, work] of Object.entries(WORK)) {
    it(`is the same as it was on ${name}`, () => {
      const read = parseBoard(readFileSync(resolve(process.cwd(), `e2e/fixtures/${name}.board.json`), 'utf8'))
      if (!read.ok) throw new Error(name)
      const rects: Record<string, Rect> = placeCards(read.board, emptyLayer(read.board.id))
      zero(routeStats)
      computeGeometry(read.board, rects)
      expect({ searches: routeStats.searches, expansions: routeStats.expansions }).toEqual(work)
    })
  }
})

describe('searches that share the arrays of one build', () => {
  const card = (x: number, y: number): Rect => ({ x, y, width: 200, height: 90 })
  // A wall of cards between the two ends, so each line needs a search.
  const cards = [card(0, 0), card(900, 0), ...Array.from({ length: 24 }, (_, n) => card(300 + (n % 2) * 280, -1200 + Math.floor(n / 2) * 200))]
  const plan = (dy: number): Plan => ({ out: 'right', in: 'left', a: { x: 200, y: 45 + dy }, b: { x: 900, y: 45 + dy } })

  it('finds the same line after other searches, and for two that are under way at once', () => {
    const alone = [plan(0), plan(16)].map((p) => routeConnection(p, cards, new Drawn(), new Obstacles(cards)))
    expect(alone[0]!.points.length).toBeGreaterThan(2)

    const grid = new Obstacles(cards)
    for (let again = 0; again < 2; again++) expect([plan(0), plan(16)].map((p) => routeConnection(p, cards, new Drawn(), grid))).toEqual(alone)

    const steps = [plan(0), plan(16)].map((p) => routeConnectionSteps(p, cards, new Drawn(), grid))
    const found = steps.map((s) => s.next())
    while (found.some((f) => !f.done)) steps.forEach((s, n) => (found[n] = found[n]!.done ? found[n]! : s.next()))
    expect(found.map((f) => f.value)).toEqual(alone)
  })
})
