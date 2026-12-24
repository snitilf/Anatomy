import { describe, expect, it } from 'vitest'
import { parseBoard } from '../board/validate'
import { allBoards, hubBoard } from '../test/testBoards'
import type { Rect } from '../layout/geometry'
import { settleMoves } from '../layout/groups'
import { boardSources, fileName, GENERATED_BOARDS, generatedBoard } from '../test/boards'
import {
  labelCollisions,
  layoutAspect,
  lineBandHits,
  lineGroupEdgeRuns,
  lineGroupInnerRuns,
  lineGroupOuterRuns,
  maxLabelGap,
  measureAt,
  measureBoard,
  minParallel,
  pillRect,
  shown,
  slopedRuns,
} from '../test/lineMetrics'
import { TRACK } from './routing'

/** What every board must satisfy: the examples and both e2e fixtures, laid out by the app with no saved positions. */
const boards = allBoards().map((board) => ({ title: board.title, board, measured: measureBoard(board) }))

describe.each(boards)('lines and labels on $title', ({ board, measured }) => {
  it('keeps parallel runs of different lines at least a track apart', () => {
    const { distance, where } = minParallel(measured.edges)
    expect(distance, where).toBeGreaterThanOrEqual(TRACK)
    expect(measured.edges.filter((e) => e.crowded).map((e) => e.id)).toEqual([])
  })

  it('draws only horizontal and vertical runs', () => {
    expect(slopedRuns(measured.edges)).toBe(0)
  })

  it('keeps every run out of the name of every group', () => {
    expect(lineBandHits(measured)).toEqual([])
  })

  it('keeps every run off the border of every group, so no line reads as a group outline (D252)', () => {
    expect(lineGroupEdgeRuns(measured)).toEqual([])
  })

  it('keeps every run off the borders after a card is dropped off the grid or resized', () => {
    const mover = board.components.find((c) => c.group !== undefined)
    if (!mover) return
    const at = measured.rects[mover.id] as Rect
    for (const changed of [
      { ...at, x: at.x + 37, y: at.y + 23 },
      { ...at, width: 480, height: 320 },
    ]) {
      const rects = { ...measured.rects, [mover.id]: changed }
      for (const [id, p] of Object.entries(settleMoves(board, rects, [mover.id]))) rects[id] = { ...(rects[id] as Rect), ...p }
      expect(lineGroupEdgeRuns(measureAt(board, rects))).toEqual([])
    }
  })

  it('puts each shown label within a few pixels of its own line', () => {
    const { gap, where } = maxLabelGap(measured.edges)
    expect(gap, where).toBeLessThanOrEqual(LABEL_REACH)
  })

  it('keeps labels off cards, group name bands, each other, and every other line', () => {
    const hits = labelCollisions(measured)
    expect(hits).toEqual({ band: [], card: [], label: [], line: [] })
  })

  it('shows most labels, and holds back only the ones that have no free place', () => {
    // Connections between the same two parts share one label, so there is one for each pair of parts.
    const labelled = measured.edges.filter((e) => e.labelWidth > 0 || e.labelHidden).length
    expect(labelled).toBe(new Set(board.relationships.map((r) => (r.from < r.to ? `${r.from}|${r.to}` : `${r.to}|${r.from}`))).size)
    expect(shown(measured.edges).length / labelled).toBeGreaterThanOrEqual(0.75)
  })

  it('lays the cards out in a shape that fills the map', () => {
    const aspect = layoutAspect(measured)
    expect(aspect).toBeGreaterThanOrEqual(1)
    expect(aspect).toBeLessThanOrEqual(1.8)
  })
})

/** The longest a label may be from its own line, edge to line. */
const LABEL_REACH = 8

describe('a line keeps out of the lane along the border of a group it does not belong to', () => {
  // The lane is 8px inside the border, which is under 5px on a fitted board: a long run there reads as a second outline.
  it('on every board file', () => {
    const found: string[] = []
    for (const [path, text] of Object.entries(boardSources)) {
      const parsed = parseBoard(text)
      if (!parsed.ok) continue
      for (const id of lineGroupInnerRuns(measureBoard(parsed.board), parsed.board)) found.push(`${fileName(path)}: ${id}`)
    }
    expect(found).toEqual([])
  })

  it('on the generated boards', { timeout: 120_000 }, () => {
    const found: string[] = []
    for (let seed = 1; seed <= GENERATED_BOARDS; seed++) {
      const board = generatedBoard(seed)
      for (const id of lineGroupInnerRuns(measureBoard(board), board)) found.push(`generated ${seed}: ${id}`)
    }
    expect(found).toEqual([])
  })
})

describe('a line keeps out of the lane 8px outside a group it does not belong to (D256)', () => {
  // Runs, not lines. Forty parts keeps three (seven before), where a run cannot move without a new crossing or a taken lane.
  // Forty parts keeps one now that the cards are drawn shorter, with the same places.
  const LEFT: Record<string, number> = { 'forty-parts.board.json': 1 }
  const found = (name: string) => {
    const entry = Object.entries(boardSources).find(([path]) => fileName(path) === name)
    const parsed = parseBoard(entry![1])
    if (!parsed.ok) throw new Error(name)
    return lineGroupOuterRuns(measureBoard(parsed.board), parsed.board)
  }

  it.each(['thirteen-parts.board.json', 'sixteen-parts.board.json', 'sixty-parts.board.json', 'rp-loop.board.json'])('has none on %s', (name) => {
    expect(found(name)).toEqual([])
  })

  it('has one on forty parts', () => {
    expect(found('forty-parts.board.json')).toHaveLength(LEFT['forty-parts.board.json'] as number)
  })
})

describe('a label sits on its own line when the line has a free stretch', () => {
  it('puts "was this already paid?" on its line on the refund board, not beside a short run', () => {
    const entry = Object.entries(boardSources).find(([path]) => fileName(path) === 'refund-approval.board.json')
    const parsed = parseBoard(entry![1])
    if (!parsed.ok) throw new Error('refund-approval')
    const edge = measureBoard(parsed.board).edges.find((e) => e.id === 'payout-reads-ledger')!
    const box = pillRect(edge)
    const across = (edge.runs ?? []).some(([a, b]) => (a.y === b.y ? a.y > box.y && a.y < box.y + box.height : a.x > box.x && a.x < box.x + box.width))
    expect(edge.labelHidden).toBeFalsy()
    expect(across).toBe(true)
  })

  it('takes no more room across to reach its line: "runs hooks around tool calls" on the hub board keeps two lines', () => {
    // As one line it reaches the label of the next line, and a slightly wider font hides that label at the fit of a small window.
    const edge = measureBoard(hubBoard()).edges.find((e) => e.id === 'loop-fires-hooks')!
    expect(edge.labelHidden).toBeFalsy()
    expect(edge.labelLines).toBe(2)
  })
})
