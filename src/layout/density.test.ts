import { describe, expect, it } from 'vitest'
import { SIDEBAR } from '../app/ui'
import type { Board } from '../board/schema'
import { parseBoard } from '../board/validate'
import { fitZoomFor } from '../canvas/framing'
import { textWidth } from '../canvas/textMeasure'
import { boardSources, fileName, GENERATED_BOARDS, generatedBoard, unstaged } from '../test/boards'
import { lineGroupOuterRuns, measureBoard } from '../test/lineMetrics'
import { backward, clearGap, coverage, lay, lines, overlapsOf } from '../test/layoutMeasure'
import { autoLayout } from './autoLayout'
import { contentBounds } from '../canvas/camera'
import { contentSize, groupAreas, laidRects } from './cards'
import type { Rect } from './geometry'

/**
 * The free map area of the reference windows, with the sidebar docked at its default width.
 * Measured in the app: the map is the window less the sidebar and 18 px of frame across, and less the 50 px top bar.
 * Fit then keeps 48 px at the bottom for the zoom bar (`CORNER_ROOM` in `camera.ts`), and `fitZoomFor` keeps 32 px on
 * every side.
 */
const WINDOWS = {
  '1440x900': { width: 1440, height: 900 },
  '1280x800': { width: 1280, height: 800 },
  '1024x768': { width: 1024, height: 768 },
} as const
type Window = keyof typeof WINDOWS
const mapArea = (w: Window) => ({ width: WINDOWS[w].width - SIDEBAR.width - 18, height: WINDOWS[w].height - 50 - 48 })

/**
 * The zooms a fitted board must reach.
 *
 * FULL: a card title is 13 px, so it is at least 11 px on screen from 11 / 13 = 0.846. At 0.85 a full card reads whole.
 *
 * MIDDLE: the title-only level. Titles there are drawn so they are 11 px on screen, so what limits the level is
 * the width of the card: at 0.5 a 240 px card is 120 px wide on screen, which holds two lines of about 16 characters of
 * an 11 px title inside its padding. Below about 0.45 a usual title no longer fits in two lines.
 *
 * Up to 8 parts must fit as full cards on a 1440 px laptop window. Up to 12 parts must fit at the middle level or better
 * on 1440 and 1280 px windows. At 1024 px with the sidebar docked the map is too narrow for either, so 1024 px is held by the ratchet below.
 */
const FULL = 0.85
const MIDDLE = 0.5
const THRESHOLDS: { window: Window; parts: number; zoom: number; level: string }[] = [
  { window: '1440x900', parts: 8, zoom: FULL, level: 'full cards' },
  { window: '1440x900', parts: 12, zoom: MIDDLE, level: 'the middle level' },
  { window: '1280x800', parts: 12, zoom: MIDDLE, level: 'the middle level' },
]

/**
 * What each board measured on the layout before this ratchet: the share of the fitted box that cards cover, the fit zoom
 * at the three windows, connections that run right to left, and lines that cross. A board may only get better.
 * The three first examples must cover at least 1.3 times what they did.
 * One baseline moved once, on purpose: the layout opens the gaps its line labels need when the board is fitted (D250), which
 * costs the 13-part board 2 crossings (21 before) for two labels its docked first views no longer leave out.
 * One moved again, on purpose: every group border sits halfway between two lanes (D252), so a group grows by less than a
 * lane on each side across, and by less than a lane down. The 13-part board covers 0.215 (0.222 before) and fits at 0.606
 * and 0.524 on the two wider windows (0.626 and 0.542 before), and its wider groups cost it 2 crossings (23 before).
 * The 13-part board is back at 23 crossings: a line no longer runs in the lane along the border of a group it does not belong to.
 */
interface Recorded {
  coverage: number
  fit: Record<Window, number>
  backward: number
  crossings: number
}
const RECORDED: Record<string, Recorded> = {
  'anatomy.board.json': { coverage: 0.144, fit: { '1440x900': 0.518, '1280x800': 0.435, '1024x768': 0.302 }, backward: 4, crossings: 15 },
  'claude-code-harness.board.json': { coverage: 0.129, fit: { '1440x900': 0.562, '1280x800': 0.486, '1024x768': 0.367 }, backward: 4, crossings: 12 },
  'how-an-llm-works.board.json': { coverage: 0.16, fit: { '1440x900': 0.625, '1280x800': 0.524, '1024x768': 0.364 }, backward: 1, crossings: 0 },
  // Cards are drawn as tall as their text, so the lines run through a little more open room: 4 crossings here (3 before).
  // The built-in examples are staged by hand, so that no line crosses another.
  'how-anatomy-works.board.json': {
    coverage: 0.256,
    fit: { '1440x900': 0.976, '1280x800': 0.825, '1024x768': 0.585 },
    backward: 2,
    crossings: 0,
  },
  'how-claude-code-works.board.json': {
    coverage: 0.342,
    fit: { '1440x900': 0.94, '1280x800': 0.795, '1024x768': 0.563 },
    backward: 4,
    crossings: 0,
  },
  'how-language-models-work.board.json': {
    coverage: 0.257,
    fit: { '1440x900': 0.887, '1280x800': 0.767, '1024x768': 0.572 },
    backward: 1,
    crossings: 0,
  },
  'agent-loop-hub.board.json': {
    coverage: 0.22,
    fit: { '1440x900': 0.72, '1280x800': 0.609, '1024x768': 0.431 },
    backward: 4,
    crossings: 4,
  },
  'forty-parts.board.json': {
    coverage: 0.138,
    fit: { '1440x900': 0.295, '1280x800': 0.255, '1024x768': 0.186 },
    backward: 15,
    crossings: 352,
  },
  'refund-approval.board.json': {
    coverage: 0.175,
    fit: { '1440x900': 0.815, '1280x800': 0.685, '1024x768': 0.475 },
    backward: 2,
    crossings: 6,
  },
  'one-part.board.json': {
    coverage: 1,
    fit: { '1440x900': 4.325, '1280x800': 3.658, '1024x768': 2.592 },
    backward: 0,
    crossings: 0,
  },
  'six-parts.board.json': {
    coverage: 0.381,
    fit: { '1440x900': 1.153, '1280x800': 0.997, '1024x768': 0.947 },
    backward: 1,
    crossings: 0,
  },
  'sixteen-parts.board.json': { coverage: 0.155, fit: { '1440x900': 0.453, '1280x800': 0.391, '1024x768': 0.342 }, backward: 5, crossings: 45 },
  'sixty-parts-walkthrough.board.json': { coverage: 0.077, fit: { '1440x900': 0.181, '1280x800': 0.152, '1024x768': 0.106 }, backward: 22, crossings: 840 },
  'sixty-parts.board.json': { coverage: 0.077, fit: { '1440x900': 0.181, '1280x800': 0.152, '1024x768': 0.106 }, backward: 22, crossings: 840 },
  'thirteen-parts.board.json': { coverage: 0.215, fit: { '1440x900': 0.606, '1280x800': 0.524, '1024x768': 0.463 }, backward: 5, crossings: 23 },
  'url-shortener.board.json': { coverage: 0.166, fit: { '1440x900': 0.689, '1280x800': 0.596, '1024x768': 0.482 }, backward: 1, crossings: 9 },
  'worst-text.board.json': { coverage: 0.219, fit: { '1440x900': 0.584, '1280x800': 0.49, '1024x768': 0.34 }, backward: 1, crossings: 0 },
  'rp-group-loop.board.json': { coverage: 0.437, fit: { '1440x900': 0.985, '1280x800': 0.827, '1024x768': 0.575 }, backward: 1, crossings: 1 },
  'rp-loop.board.json': { coverage: 0.376, fit: { '1440x900': 1.105, '1280x800': 0.955, '1024x768': 0.907 }, backward: 3, crossings: 0 },
  'rp-ring3.board.json': { coverage: 0.359, fit: { '1440x900': 1.641, '1280x800': 1.378, '1024x768': 0.957 }, backward: 1, crossings: 0 },
  'rp-two-groups.board.json': { coverage: 0.251, fit: { '1440x900': 1.418, '1280x800': 1.19, '1024x768': 0.827 }, backward: 1, crossings: 0 },
}
/** The first examples, kept as fixtures. */
const FIRST = ['anatomy.board.json', 'claude-code-harness.board.json', 'how-an-llm-works.board.json']
/**
 * A label that a card drawn as tall as its text leaves without a place. The label would sit beside its line, past the end of the
 * line's cards, and the cards no longer reach as far as the frame that Fit shows, which no label may leave.
 */
const UNPLACED: Record<string, string[]> = {
  'rp-ring3.board.json': ['r2: label not placed'],
  'six-parts.board.json': ['approval-to-payout: label not placed'],
}
/** Rounding in the recorded values. */
const SLACK = 0.002

/** The clear room between two cards: one track of lines and the margin that keeps it off each card. */
const MIN_GAP = 48

const boards: [string, Board][] = Object.entries(boardSources).flatMap(([path, text]) => {
  const parsed = parseBoard(text)
  return parsed.ok ? [[fileName(path), parsed.board] as [string, Board]] : []
})

/** Routing every line is the slow part, so each board's lines are solved once. */
const solved = new WeakMap<Board, ReturnType<typeof lines>>()
const linesOf = (board: Board) => {
  const known = solved.get(board)
  if (known) return known
  const out = lines(board, lay(board))
  solved.set(board, out)
  return out
}

describe('a fitted board is readable on a laptop window', () => {
  it('finds every recorded board', () => {
    expect(boards.map(([name]) => name).sort()).toEqual(Object.keys(RECORDED).sort())
  })

  for (const [name, board] of boards) {
    const parts = board.components.length
    for (const t of THRESHOLDS) {
      if (parts > t.parts) continue
      it(`${name} (${parts} parts) fits ${t.window} at ${t.level}, ${t.zoom} or more`, () => {
        expect(fitZoomFor(lay(board).bounds, mapArea(t.window))).toBeGreaterThanOrEqual(t.zoom)
      })
    }
  }
})

/**
 * The layout as its own ruler sees it: every card at the size the layout gives it, which is the size cards were drawn at before a
 * card was drawn as tall as its text. Coverage is counted there, so drawing cards shorter does not read as a looser layout.
 */
function ruled(board: Board) {
  const drawn = lay(board)
  const cards = laidRects(board, drawn.cards, {}, () => true)
  const groups = groupAreas(board, cards)
  return { cards, groups, bounds: contentBounds(Object.values(cards), Object.values(groups)) as Rect }
}

describe('the layout only gets tighter', () => {
  for (const [name, board] of boards) {
    const was = RECORDED[name] as Recorded
    it(`${name} covers ${FIRST.includes(name) ? 'at least 1.3 times' : 'no less than'} what it did`, () => {
      const factor = FIRST.includes(name) ? 1.3 : 1
      expect(coverage(ruled(board))).toBeGreaterThanOrEqual(was.coverage * factor - SLACK)
    })
    it(`${name} fits each window at no smaller a zoom than it did`, () => {
      const { bounds } = lay(board)
      for (const w of Object.keys(WINDOWS) as Window[]) expect(fitZoomFor(bounds, mapArea(w)), w).toBeGreaterThanOrEqual(was.fit[w] - SLACK)
    })
  }
})

describe('tighter is still clean', () => {
  for (const [name, board] of boards) {
    const was = RECORDED[name] as Recorded
    it(`${name}: every label that fits a pill is placed, on its own line, clear of cards and labels, inside the board`, () => {
      expect(linesOf(board).labelProblems.filter((problem) => !(UNPLACED[name] ?? []).includes(problem))).toEqual([])
    })
    it(`${name}: no more connections run backward, and no more lines cross, than before`, () => {
      expect(backward(board, lay(board).cards)).toBeLessThanOrEqual(was.backward)
      expect(linesOf(board).crossings).toBeLessThanOrEqual(was.crossings)
    })
    it(`${name}: two cards are never closer than ${MIN_GAP} px, and every group has room for its name`, () => {
      const laid = lay(board)
      const rects = Object.entries(laid.cards)
      const close: string[] = []
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const [a, p] = rects[i] as [string, (typeof rects)[number][1]]
          const [b, q] = rects[j] as [string, (typeof rects)[number][1]]
          if (clearGap(p, q) < MIN_GAP) close.push(`${a} and ${b}: ${clearGap(p, q)}`)
        }
      }
      expect(close).toEqual([])
      // The name is drawn 14 px in from the left, and the count after it, with room to the right edge.
      for (const g of board.groups) {
        const area = laid.groups[g.id]
        if (area) expect(textWidth(g.label, 'title') + 48, g.id).toBeLessThanOrEqual(area.width)
      }
    })
  }
})

/** Every test board, and the generated ones. */
const everyBoard: [string, Board][] = [
  ...boards,
  ...Array.from({ length: GENERATED_BOARDS }, (_, i) => [`generated ${i + 1}`, generatedBoard(i + 1)] as [string, Board]),
]

describe('a group reads left to right', () => {
  // A connection that follows the order of the file points right, to a later column, or straight down a stack of single
  // cards. One that runs against the file (a reply, or the connection that closes a loop) may run back.
  it('points every connection inside a group right or straight down, and lines up the cards of a column', () => {
    const problems: string[] = []
    for (const [name, board] of everyBoard) {
      const { cards } = lay(unstaged(board))
      const order = new Map(board.components.map((c, i) => [c.id, i]))
      const groupOf = new Map(board.components.map((c) => [c.id, c.group]))
      for (const r of board.relationships) {
        const g = groupOf.get(r.from)
        if (g === undefined || groupOf.get(r.to) !== g || (order.get(r.from) ?? 0) > (order.get(r.to) ?? 0)) continue
        const a = cards[r.from]
        const b = cards[r.to]
        if (!a || !b) continue
        const right = b.x >= a.x + a.width
        const down = b.x === a.x && b.y >= a.y + a.height
        if (!right && !down) problems.push(`${name}: ${r.id} runs from (${a.x}, ${a.y}) to (${b.x}, ${b.y})`)
      }
      const members = board.components.filter((c) => c.group !== undefined)
      for (const p of members) {
        for (const q of members) {
          const a = cards[p.id]
          const b = cards[q.id]
          if (!a || !b || p.id >= q.id || p.group !== q.group) continue
          const across = a.x < b.x + b.width && b.x < a.x + a.width
          if (across && a.x !== b.x) problems.push(`${name}: ${p.id} and ${q.id} share a column ${Math.abs(a.x - b.x)} px apart`)
        }
      }
    }
    expect(problems.slice(0, 10)).toEqual([])
  }, 120_000)
})

/** A far-view group name is drawn above its block; at 1280x800 the far view draws it at up to 2.5 times its size. */
const NAME_ROOM = 25 * 2.5

describe('a group has room for its far-view name', () => {
  it('keeps every block a scaled name clear of the group below it', () => {
    const problems: string[] = []
    for (const [name, board] of everyBoard) {
      const { cards, groups } = lay(board)
      const blocks = [
        ...Object.entries(groups).map(([id, r]) => ({ id: `group ${id}`, r })),
        ...board.components.filter((c) => c.group === undefined && cards[c.id]).map((c) => ({ id: c.id, r: cards[c.id]! })),
      ]
      for (const [id, g] of Object.entries(groups)) {
        for (const b of blocks) {
          if (b.id === `group ${id}`) continue
          const across = b.r.x < g.x + g.width && g.x < b.r.x + b.r.width
          const gap = g.y - (b.r.y + b.r.height)
          if (across && gap >= 0 && gap < NAME_ROOM) problems.push(`${name}: ${b.id} sits ${gap} px above group ${id}`)
        }
      }
    }
    expect(problems).toEqual([])
  })
})

describe('the layout is a pure function of the board', () => {
  const all: [string, Board, () => Board][] = [
    ...boards.map(
      ([name]) =>
        [
          name,
          (boards.find(([n]) => n === name) as [string, Board])[1],
          () => {
            const text = boardSources[Object.keys(boardSources).find((p) => fileName(p) === name) as string] as string
            const parsed = parseBoard(text)
            if (!parsed.ok) throw new Error(name)
            return parsed.board
          },
        ] as [string, Board, () => Board],
    ),
    ...Array.from(
      { length: GENERATED_BOARDS },
      (_, i) => [`generated ${i + 1}`, generatedBoard(i + 1), () => generatedBoard(i + 1)] as [string, Board, () => Board],
    ),
  ]

  // The boards in batches of 30, each with a generous timeout, so a busy machine slows a batch and never fails it.
  const BATCH = 30
  for (let first = 0; first < all.length; first += BATCH) {
    const batch = all.slice(first, first + BATCH)
    it(`has no overlaps, keeps cards apart, and gives the same output twice: ${batch[0]?.[0]} to ${batch.at(-1)?.[0]}`, { timeout: 120_000 }, () => {
      const problems: string[] = []
      for (const [name, board, again] of batch) {
        const laid = lay(board)
        // A board read again is a new object, so nothing is taken from the last layout.
        const second = lay(again())
        if (JSON.stringify(laid.cards) !== JSON.stringify(second.cards)) problems.push(`${name}: a second layout differs`)
        for (const o of overlapsOf(board, laid)) problems.push(`${name}: ${o}`)
        const rects = Object.values(laid.cards)
        for (let i = 0; i < rects.length; i++)
          for (let j = i + 1; j < rects.length; j++)
            if (clearGap(rects[i]!, rects[j]!) < MIN_GAP) problems.push(`${name}: two cards ${clearGap(rects[i]!, rects[j]!)} px apart`)
      }
      expect(problems.slice(0, 10)).toEqual([])
    })
  }

  it('never reads the size of the window', () => {
    const [, board] = boards.find(([n]) => n === 'claude-code-harness.board.json') as [string, Board]
    const sizeOf = (id: string) => contentSize(board.components.find((c) => c.id === id) as Board['components'][number])
    const at = (width: number, height: number) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
      return autoLayout(board, sizeOf)
    }
    expect(at(390, 844)).toEqual(at(1440, 900))
  })
})

describe('a run does not hug the outside of a group (D256)', () => {
  it('thirteen-parts has no run in the lane 8px outside a group its line does not belong to, and keeps its 23 crossings', () => {
    const board = boards.find(([name]) => name === 'thirteen-parts.board.json')![1]
    expect(lineGroupOuterRuns(measureBoard(board), board)).toEqual([])
    expect(linesOf(board).crossings).toBe(23)
  })

  it('rp-loop still crosses nothing', () => {
    const board = boards.find(([name]) => name === 'rp-loop.board.json')![1]
    expect(linesOf(board).crossings).toBe(0)
  })
})
