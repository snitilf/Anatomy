import { describe, expect, it } from 'vitest'
import { allBoards } from '../layer/testBoards'
import { CARD_SIZE, placeCards } from '../layout/cards'
import type { Point } from '../layout/geometry'
import { computeGeometry } from './mapGeometry'
import { pillHeight, placeLabel, Pills, RunIndex, textArea, wrap, type LabelContext } from './labelPlacement'
import {
  Drawn,
  hitsAnyCard,
  lineHitsCards,
  Obstacles,
  pickSides,
  planEdges,
  resetRouteStats,
  rounded,
  routeConnection,
  routeConnectionSteps,
  routeStats,
  SEARCH_SLICE,
  spreadOffBorders,
  TRACK,
  type Spread,
  type Rect,
} from './routing'
import { groupTitle } from './bands'
import { minParallel } from '../test/lineMetrics'
import { relativeCost } from '../test/timing'

/**
 * The most work the solves on the forty part board may do, counted and not timed, so the check gives the same answer on
 * every machine. Measured today: 48 searches and 7,966 expansions for the full solve, and 10 searches and 98,896
 * expansions for the solve after a move. Each budget is about 1.13 times that, so a change that makes the search work
 * a fifth harder fails, and a change that only moves a few expansions does not.
 */
const FULL_WORK = { searches: 55, expansions: 9_000 }
/** What the full solve does today, and must keep doing: a pass after the search adds no search. */
const FULL_SEARCHES = 47
const FULL_EXPANSIONS = 7_119
const MOVED_WORK = { searches: 12, expansions: 112_000 }
/**
 * A wall-clock check kept as a backstop, in runs of `referenceWork`: it catches a solve that does the same work but
 * costs far more for each step, which a count cannot see. On a quiet machine the full solve takes about 0.8 times the
 * reference and the solve after a move about 1.6 times, so these limits sit at about 3.5 times those. They are far from
 * normal timing noise (a run once measured 1.506 against a limit of 1.5) and still fail a solve that gets several times
 * slower.
 */
const FULL_LIMIT = 3
const MOVED_LIMIT = 6

const CARD_WIDTH = CARD_SIZE.width
const CARD_HEIGHT = CARD_SIZE.height
const at = (x: number, y: number, width = CARD_WIDTH, height = CARD_HEIGHT): Rect => ({ x, y, width, height })
const context = (cards: Rect[], lines: RunIndex = new RunIndex(), taken: Pills = new Pills(), own = -1): LabelContext => ({
  cards,
  areas: cards.map(textArea),
  bands: [],
  taken,
  lines,
  own,
})

describe('pickSides', () => {
  it('uses right and left for cards side by side', () => {
    expect(pickSides(at(0, 0), at(320, 0))).toEqual({ out: 'right', in: 'left' })
    expect(pickSides(at(320, 0), at(0, 0))).toEqual({ out: 'left', in: 'right' })
  })

  it('uses bottom and top for cards in one column', () => {
    expect(pickSides(at(0, 0), at(0, 180))).toEqual({ out: 'bottom', in: 'top' })
    expect(pickSides(at(0, 180), at(0, 0))).toEqual({ out: 'top', in: 'bottom' })
  })

  describe('to a card behind and on another row', () => {
    const upper = at(640, 0)
    const lower = at(0, 400)
    const underUpper = at(640, 400)
    const overLower = at(0, 0)

    it('takes one bend from the bottom or the top when that bend is free', () => {
      const obstacles = new Obstacles([upper, lower])
      expect(pickSides(upper, lower, obstacles)).toEqual({ out: 'bottom', in: 'right' })
      expect(pickSides(at(640, 400), at(0, 0), new Obstacles([at(640, 400), at(0, 0)]))).toEqual({ out: 'top', in: 'right' })
    })

    it('takes the bend at the other corner when a card stands in the first one', () => {
      expect(pickSides(upper, lower, new Obstacles([upper, lower, underUpper]))).toEqual({ out: 'left', in: 'top' })
      expect(pickSides(underUpper, overLower, new Obstacles([underUpper, overLower, upper]))).toEqual({ out: 'left', in: 'bottom' })
    })

    it('stays side to side when a card stands in both corners', () => {
      expect(pickSides(upper, lower, new Obstacles([upper, lower, underUpper, overLower]))).toEqual({ out: 'left', in: 'right' })
    })

    it('stays side to side when the bend goes through a group of neither card', () => {
      const other = { x: 648, y: 264, width: 304, height: 304, label: 'Other' }
      const both = { x: 8, y: 328, width: 304, height: 304, label: 'Other' }
      expect(pickSides(upper, lower, new Obstacles([upper, lower, overLower], [other]))).toEqual({ out: 'left', in: 'right' })
      // The group of the card it arrives at is its own.
      expect(pickSides(upper, lower, new Obstacles([upper, lower], [{ ...both, x: -24, y: 360, height: 240 }]))).toEqual({ out: 'bottom', in: 'right' })
    })

    it('stays side to side when the bend runs along the border of a group', () => {
      // The drop from the middle of the upper card runs 4 outside the left border of this group.
      const beside = { x: 640 + CARD_WIDTH / 2 + 4, y: 200, width: 304, height: 160, label: 'Other' }
      expect(pickSides(upper, lower, new Obstacles([upper, lower, overLower], [beside]))).toEqual({ out: 'left', in: 'right' })
      expect(pickSides(upper, lower, new Obstacles([upper, lower, overLower], [{ ...beside, x: beside.x + 8 }]))).toEqual({ out: 'bottom', in: 'right' })
    })

    it('keeps the sides it had in the build before, so a card that moves elsewhere does not turn the line', () => {
      // The bend was blocked, and the card in its way has gone: the line stays side to side.
      expect(pickSides(upper, lower, new Obstacles([upper, lower]), { out: 'left', in: 'right' })).toEqual({ out: 'left', in: 'right' })
      // The bend was free, and a card now stands elsewhere: the line keeps its bend.
      expect(pickSides(upper, lower, new Obstacles([upper, lower, overLower]), { out: 'left', in: 'top' })).toEqual({ out: 'left', in: 'top' })
      // Sides that the two cards no longer allow are not kept.
      expect(pickSides(upper, lower, new Obstacles([upper, lower]), { out: 'top', in: 'right' })).toEqual({ out: 'bottom', in: 'right' })
      expect(pickSides(at(0, 0), at(320, 0), new Obstacles([]), { out: 'left', in: 'right' })).toEqual({ out: 'right', in: 'left' })
    })

    it('stays side to side without the obstacles of the map, as the bundles of the far view do', () => {
      expect(pickSides(upper, lower)).toEqual({ out: 'left', in: 'right' })
    })

    it('draws two connections to it side by side: they do not cross at the bend', () => {
      for (const [from, to] of [
        [upper, lower],
        [at(640, 400), at(0, 0)],
        [underUpper, overLower],
      ] as const) {
        const cards = from === underUpper ? [from, to, upper] : [from, to]
        const obstacles = new Obstacles(cards)
        const ends = ['one', 'two'].map((id) => ({ id, from: 'from', to: 'to' }))
        const plans = planEdges({ from, to }, ends, obstacles)
        const drawn = new Drawn()
        const one = routeConnection(plans.get('one')!, cards, drawn, obstacles)
        drawn.add(one.runs!)
        const two = routeConnection(plans.get('two')!, cards, drawn, obstacles)
        expect(one.runs).toHaveLength(2)
        expect(two.runs).toHaveLength(2)
        expect(two.runs!.reduce((sum, [p, q]) => sum + drawn.crossings(p, q), 0)).toBe(0)
      }
    })

    it('keeps its one bend where it crosses other lines, rather than go round them with more bends', () => {
      const obstacles = new Obstacles([upper, lower])
      const [plan] = [...planEdges({ upper, lower }, [{ id: 'e', from: 'upper', to: 'lower' }], obstacles).values()]
      const drawn = new Drawn()
      // Three lines already cross the way down from the upper card.
      for (const y of [208, 240, 272])
        drawn.add([
          [
            { x: 400, y },
            { x: 1200, y },
          ],
        ])
      const route = routeConnection(plan!, [upper, lower], drawn, obstacles)
      expect(route.runs).toHaveLength(2)
      expect(route.crowded).toBeUndefined()
    })

    it('is drawn as one bend', () => {
      const obstacles = new Obstacles([upper, lower])
      const [plan] = [...planEdges({ upper, lower }, [{ id: 'e', from: 'upper', to: 'lower' }], obstacles).values()]
      const route = routeConnection(plan!, [upper, lower], new Drawn(), obstacles)
      expect(route.runs).toHaveLength(2)
      expect(route.runs![0]![0]).toEqual({ x: 640 + CARD_WIDTH / 2, y: CARD_HEIGHT })
      expect(route.runs![1]![1]).toEqual({ x: CARD_WIDTH, y: 400 + CARD_HEIGHT / 2 })
    })
  })
})

describe('planEdges', () => {
  it('keeps two connections between the same pair apart and parallel', () => {
    const positions = { a: at(0, 0), b: at(320, 0) }
    const plans = planEdges(positions, [
      { id: 'one', from: 'a', to: 'b' },
      { id: 'two', from: 'b', to: 'a' },
    ])
    const one = plans.get('one')!
    const two = plans.get('two')!
    expect(one.a.x).toBe(CARD_WIDTH)
    expect(two.b.x).toBe(CARD_WIDTH)
    expect(Math.abs(one.a.y - two.b.y)).toBeGreaterThanOrEqual(20)
    expect(Math.abs(one.b.y - two.a.y)).toBeGreaterThanOrEqual(20)
  })

  it('leaves a lone connection at the middle of the side', () => {
    const plans = planEdges({ a: at(0, 0), b: at(0, 180) }, [{ id: 'e', from: 'a', to: 'b' }])
    expect(plans.get('e')?.a).toEqual({ x: CARD_WIDTH / 2, y: CARD_HEIGHT })
    expect(plans.get('e')?.b).toEqual({ x: CARD_WIDTH / 2, y: 180 })
  })

  it('meets each card at the middle of its own side when the cards differ in size', () => {
    const plans = planEdges({ a: at(0, 0, 400, 300), b: at(600, 40) }, [{ id: 'e', from: 'a', to: 'b' }])
    expect(plans.get('e')?.a).toEqual({ x: 400, y: 150 })
    expect(plans.get('e')?.b).toEqual({ x: 600, y: 40 + CARD_HEIGHT / 2 })
  })

  it('takes the side by the real width: a wide card next to another leaves from its right edge', () => {
    expect(pickSides(at(0, 0, 400, 150), at(380, 0))).toEqual({ out: 'bottom', in: 'top' })
    expect(pickSides(at(0, 0, 400, 150), at(420, 0))).toEqual({ out: 'right', in: 'left' })
  })
})

describe('routeConnection', () => {
  it('draws a straight run when the two ends line up', () => {
    const a = at(0, 0)
    const b = at(320, 0)
    const [plan] = [...planEdges({ a, b }, [{ id: 'e', from: 'a', to: 'b' }]).values()]
    const route = routeConnection(plan!, [a, b])
    expect(route.d).not.toContain('C')
    expect(route.runs).toHaveLength(1)
  })

  it('draws an elbow with right angles when the ends do not line up', () => {
    const a = at(0, 0)
    const b = at(400, 200)
    const [plan] = [...planEdges({ a, b }, [{ id: 'e', from: 'a', to: 'b' }]).values()]
    const route = routeConnection(plan!, [a, b])
    expect(route.d).not.toContain('C')
    expect(route.runs).toHaveLength(3)
    for (const [p, q] of route.runs!) expect(p.x === q.x || p.y === q.y).toBe(true)
    expect(route.runs![1]![0].x).toBe((CARD_WIDTH + 400) / 2)
  })

  it('goes around a card that sits between two others', () => {
    const a = at(0, 360)
    const middle = at(320, 180)
    const b = at(640, 0)
    const [plan] = [...planEdges({ a, middle, b }, [{ id: 'e', from: 'a', to: 'b' }]).values()]
    const route = routeConnection(plan!, [a, middle, b])
    expect(route.runs).toBeDefined()
    expect(hitsAnyCard(route, [middle])).toBe(false)
  })

  it('takes another track when the middle of the gap is taken', () => {
    const a = at(0, 0)
    const b = at(400, 200)
    const [plan] = [...planEdges({ a, b }, [{ id: 'e', from: 'a', to: 'b' }]).values()]
    const first = routeConnection(plan!, [a, b])
    const drawn = new Drawn()
    drawn.add(first.runs!)
    const second = routeConnection(plan!, [a, b], drawn)
    expect(second.runs![1]![0].x).not.toBe(first.runs![1]![0].x)
    expect(Math.abs(second.runs![1]![0].x - first.runs![1]![0].x)).toBeGreaterThanOrEqual(TRACK)
  })

  it('never crosses a card on any board when a path exists, and draws only right angles', () => {
    for (const board of allBoards()) {
      const rects = placeCards(board, { positions: {}, sizes: {} })
      const geometry = computeGeometry(board, rects)
      for (const r of board.relationships) {
        const shape = geometry.edges.get(r.id)!
        expect(shape.path, `${board.title}: ${r.id}`).not.toContain('C')
        const others = board.components.filter((c) => c.id !== r.from && c.id !== r.to).map((c) => rects[c.id]!)
        expect(lineHitsCards(shape.points, others), `${board.title}: ${r.id}`).toBe(false)
      }
    }
  })

  it('solves the forty part board quickly, in full and after one card moves', () => {
    const board = allBoards().find((b) => b.components.length === 40)!
    const rects = placeCards(board, { positions: {}, sizes: {} })
    const id = board.components[5]!.id
    const moved = { ...rects, [id]: { ...rects[id]!, x: rects[id]!.x + 40, y: rects[id]!.y + 300 } }
    const full = computeGeometry(board, rects)
    // The work is counted first: the same board always gives the same counts, so this part cannot flake.
    resetRouteStats()
    computeGeometry(board, rects)
    expect(routeStats.searches).toBeLessThanOrEqual(FULL_WORK.searches)
    expect(routeStats.expansions).toBeLessThanOrEqual(FULL_WORK.expansions)
    // The pass that moves runs off group borders does no search, so it adds none (D256).
    expect(routeStats.searches).toBe(FULL_SEARCHES)
    expect(routeStats.expansions).toBe(FULL_EXPANSIONS)
    resetRouteStats()
    computeGeometry(board, moved, [], full)
    expect(routeStats.searches).toBeLessThanOrEqual(MOVED_WORK.searches)
    expect(routeStats.expansions).toBeLessThanOrEqual(MOVED_WORK.expansions)
    // Then the time, against a fixed path search in the same process, so a busy machine slows both alike.
    expect(relativeCost(() => computeGeometry(board, rects), FULL_LIMIT)).toBeLessThan(FULL_LIMIT)
    expect(relativeCost(() => computeGeometry(board, moved, [], full), MOVED_LIMIT)).toBeLessThan(MOVED_LIMIT)
    // The ratio holds on a busy machine, but the time to measure it does not: a loaded run can take a second window, so
    // the case gets more than the default time.
  }, 120_000)
})

describe('labels', () => {
  it('wraps a long label onto two lines, and a short one stays on one', () => {
    expect(wrap('exact amount and bank account')?.lines).toBe(2)
    expect(wrap('writes')?.lines).toBe(1)
  })

  it('never breaks a word: a label with a word too long for the widest pill has no wrap', () => {
    expect(wrap('Pneumonoultramicroscopicsilicovolcanoconiosis-and-more-letters-than-any-pill-holds')).toBeUndefined()
  })

  it('keeps a single word wider than the usual pill on one line, up to the widest pill', () => {
    const size = wrap('WWWWWWWWWWWWWWW')!
    expect(size.lines).toBe(1)
    expect(size.width).toBeGreaterThan(150)
    expect(size.width).toBeLessThanOrEqual(220)
  })

  it('never needs a third line: text that does not fit in two lines has no wrap', () => {
    const long = Array.from({ length: 30 }, (_, k) => `word${k}`).join(' ')
    expect(wrap(long)).toBeUndefined()
  })

  it('keeps every line of a wrapped label whole, split at a space', () => {
    const size = wrap('exact amount and bank account')!
    expect(size.width).toBeLessThanOrEqual(220)
    expect(size.lines).toBe(2)
  })

  it('keeps a label off the text of the cards when the line has room elsewhere', () => {
    const a = at(0, 0)
    const b = at(0, 280)
    const [plan] = [...planEdges({ a, b }, [{ id: 'e', from: 'a', to: 'b' }]).values()]
    const route = routeConnection(plan!, [a, b])
    const lines = new RunIndex()
    lines.add(0, route.runs!)
    const spot = placeLabel(route.runs!, 'exact amount and bank account', context([a, b], lines, new Pills(), 0))
    expect(spot.hidden).toBeUndefined()
    const top = spot.y - pillHeight(spot.lines) / 2
    const bottom = spot.y + pillHeight(spot.lines) / 2
    expect(top).toBeGreaterThan(a.y + CARD_HEIGHT + 4)
    expect(bottom).toBeLessThan(b.y - 4)
  })

  it('puts a label on a free stretch of a long run, far from its middle, before it puts it beside its line', () => {
    // A long straight run with its middle taken by another label, then a short run up to the target, with another line close
    // beside it, so the label fits on neither short side of that run, only off the line to its right.
    const own: (readonly [Point, Point])[] = [
      [
        { x: 0, y: 0 },
        { x: 900, y: 0 },
      ],
      [
        { x: 900, y: 0 },
        { x: 900, y: -200 },
      ],
    ]
    const other: (readonly [Point, Point])[] = [
      [
        { x: 885, y: 30 },
        { x: 885, y: -200 },
      ],
    ]
    const lines = new RunIndex()
    lines.add(0, own)
    lines.add(1, other)
    const taken = new Pills()
    taken.add({ x: 200, y: -20, width: 500, height: 40 })
    const spot = placeLabel(own, 'was this already paid?', context([], lines, taken, 0))
    expect(spot.hidden).toBeUndefined()
    expect(spot.y === 0 || spot.x === 900).toBe(true)
  })

  it('holds a label back, rather than cut or misplace it, when no run has room', () => {
    const a = at(0, 0)
    const b = at(CARD_WIDTH + 40, 0)
    const [plan] = [...planEdges({ a, b }, [{ id: 'e', from: 'a', to: 'b' }]).values()]
    const route = routeConnection(plan!, [a, b])
    const lines = new RunIndex()
    lines.add(0, route.runs!)
    const spot = placeLabel(route.runs!, 'exact amount and bank account', context([a, b], lines, new Pills(), 0))
    expect(spot.hidden).toBe(true)
    expect(spot.width).toBe(0)
  })
})

describe('connections between the same two cards', () => {
  const a = at(0, 0)
  const b = at(400, 300)
  const ends = [
    { id: 'one', from: 'a', to: 'b' },
    { id: 'two', from: 'a', to: 'b' },
    { id: 'back', from: 'b', to: 'a' },
  ]
  const plans = planEdges({ a, b }, ends)
  const drawn = new Drawn()
  const routes = ends.map((e) => {
    const route = routeConnection(plans.get(e.id)!, [a, b], drawn)
    drawn.add(route.runs!)
    return route
  })

  it('run on their own tracks and never closer than a track along each other', () => {
    for (let i = 0; i < routes.length; i++) {
      const others = new Drawn()
      routes.forEach((r, j) => j !== i && others.add(r.runs!))
      for (const [p, q] of routes[i]!.runs!) {
        expect(others.shared(p, q)).toBe(0)
        expect(others.tight(p, q)).toBe(false)
      }
      expect(routes[i]!.crowded).toBeUndefined()
    }
  })

  it('get labels that never overlap each other, nor any line', () => {
    const taken = new Pills()
    const lines = new RunIndex()
    routes.forEach((r, i) => lines.add(i, r.runs!))
    routes.forEach((route, i) => {
      const spot = placeLabel(route.runs!, 'was this already paid?', context([a, b], lines, taken, i))
      if (spot.hidden) return
      const box = { x: spot.x - spot.width / 2, y: spot.y - pillHeight(spot.lines) / 2, width: spot.width, height: pillHeight(spot.lines) }
      for (const t of taken.boxes) {
        const apart = box.x >= t.x + t.width || t.x >= box.x + box.width || box.y >= t.y + t.height || t.y >= box.y + box.height
        expect(apart).toBe(true)
      }
      taken.add(box)
    })
  })
})

describe('spacing', () => {
  it('tells a run alongside another from one that crosses or only touches it', () => {
    const drawn = new Drawn()
    drawn.add([
      [
        { x: 0, y: 100 },
        { x: 200, y: 100 },
      ],
    ])
    expect(drawn.tight({ x: 50, y: 110 }, { x: 150, y: 110 })).toBe(true)
    expect(drawn.tight({ x: 50, y: 100 }, { x: 150, y: 100 })).toBe(true)
    expect(drawn.tight({ x: 50, y: 100 + TRACK }, { x: 150, y: 100 + TRACK })).toBe(false)
    expect(drawn.tight({ x: 200, y: 105 }, { x: 300, y: 105 })).toBe(false)
    expect(drawn.tight({ x: 100, y: 0 }, { x: 100, y: 300 })).toBe(false)
  })

  it('keeps every pair of runs a track apart, or marks the line it could not place', () => {
    const a = at(0, 0, CARD_WIDTH, 400)
    const b = at(CARD_WIDTH + 80, 0, CARD_WIDTH, 400)
    const ends = Array.from({ length: 9 }, (_, k) => ({ id: `e${k}`, from: 'a', to: 'b' }))
    const plans = planEdges({ a, b }, ends)
    const drawn = new Drawn()
    const obstacles = new Obstacles([a, b])
    const shapes = ends.map((e) => {
      const route = routeConnection(plans.get(e.id)!, [a, b], drawn, obstacles)
      drawn.add(route.runs!)
      return { id: e.id, runs: route.runs!, ...(route.crowded ? { crowded: true as const } : {}) }
    })
    const placed = shapes.filter((s) => !s.crowded)
    expect(placed.length).toBeGreaterThanOrEqual(5)
    expect(minParallel(placed).distance).toBeGreaterThanOrEqual(TRACK)
  })

  it('keeps the ends of connections that share a side a track apart', () => {
    const a = at(0, 0)
    const targets = Array.from({ length: 5 }, (_, k) => at(500, k * 200))
    const rects: Record<string, Rect> = { a }
    targets.forEach((t, k) => (rects[`t${k}`] = t))
    const plans = planEdges(
      rects,
      targets.map((_, k) => ({ id: `e${k}`, from: 'a', to: `t${k}` })),
    )
    const ys = [...plans.values()].map((p) => p.a.y).sort((p, q) => p - q)
    for (let k = 1; k < ys.length; k++) expect(ys[k]! - ys[k - 1]!).toBeGreaterThanOrEqual(TRACK)
  })
})

describe('anchors on a crowded side', () => {
  it('keeps every anchor on the card, moving the surplus to another side, and marks a side still too full', () => {
    const a = at(0, 300, CARD_WIDTH, 100)
    const targets = Array.from({ length: 10 }, (_, k) => at(600, k * 200 - 600))
    const rects: Record<string, Rect> = { a }
    targets.forEach((t, k) => (rects[`t${k}`] = t))
    const plans = planEdges(
      rects,
      targets.map((_, k) => ({ id: `e${k}`, from: 'a', to: `t${k}` })),
    )
    for (const p of plans.values()) {
      expect(p.a.y).toBeGreaterThanOrEqual(a.y)
      expect(p.a.y).toBeLessThanOrEqual(a.y + a.height)
      expect(p.a.x).toBeGreaterThanOrEqual(a.x)
      expect(p.a.x).toBeLessThanOrEqual(a.x + a.width)
    }
    expect(new Set([...plans.values()].map((p) => p.out)).size).toBeGreaterThan(1)
  })

  it('draws only right angles when the ends differ by less than half a pixel', () => {
    for (const dy of [0.1, 0.4, 0.49, 0.5, 0.9]) {
      const plan = { out: 'right' as const, in: 'left' as const, a: { x: 0, y: 50 }, b: { x: 500, y: 50 + dy } }
      const route = routeConnection(plan, [])
      for (const [p, q] of route.runs!) expect(p.x === q.x || p.y === q.y, `${dy}: ${JSON.stringify([p, q])}`).toBe(true)
      expect(route.runs![0]![0]).toEqual(plan.a)
      expect(route.runs![route.runs!.length - 1]![1]).toEqual(plan.b)
    }
    const up = { out: 'bottom' as const, in: 'top' as const, a: { x: 50, y: 0 }, b: { x: 50.4, y: 500 } }
    for (const [p, q] of routeConnection(up, []).runs!) expect(p.x === q.x || p.y === q.y).toBe(true)
  })

  it('keeps both ends of a nearly aligned connection', () => {
    const plan = { out: 'right' as const, in: 'left' as const, a: { x: 0, y: 50 }, b: { x: 500, y: 50.6 } }
    const route = routeConnection(plan, [])
    expect(route.runs![0]![0]).toEqual(plan.a)
    expect(route.runs![route.runs!.length - 1]![1]).toEqual(plan.b)
  })
})

describe('group names', () => {
  it('route round the name of a group rather than through it', () => {
    const a = at(0, 100)
    const b = at(900, 100)
    const area = { x: 380, y: 0, width: 300, height: 330, label: 'A rather long group name' }
    const inside = at(area.x + 24, area.y + 46, 252, 112)
    const [plan] = [...planEdges({ a, b }, [{ id: 'e', from: 'a', to: 'b' }]).values()]
    const obstacles = new Obstacles([a, b, inside], [area])
    const route = routeConnection(plan!, [a, b, inside], new Drawn(), obstacles)
    const title = groupTitle(area)
    for (const [p, q] of route.runs!) {
      const hit =
        Math.max(p.x, q.x) > title.x &&
        Math.min(p.x, q.x) < title.x + title.width &&
        Math.max(p.y, q.y) > title.y &&
        Math.min(p.y, q.y) < title.y + title.height
      expect(hit).toBe(false)
    }
    expect(obstacles.blocksBand({ x: title.x - 10, y: title.y + 8 }, { x: title.x + 50, y: title.y + 8 })).toBe(true)
  })
})

describe('group areas', () => {
  // The borders lie halfway between two lanes, as the layout puts them (D252).
  const area = { x: 392, y: 152, width: 304, height: 336 }
  const obstacles = new Obstacles([], [area])
  const down = (x: number, own: readonly Rect[] = []) => obstacles.groupCost({ x, y: area.y - 8 }, { x, y: area.y + area.height + 8 }, own)

  it('charges a run along the border of a group the line does not belong to more than one deeper inside', () => {
    const deep = down(area.x + 24)
    expect(deep).toBeGreaterThan(0)
    expect(down(area.x + 8)).toBeGreaterThan(deep * 3)
    expect(down(area.x + area.width - 8)).toBe(down(area.x + 8))
    const level = (y: number) => obstacles.groupCost({ x: area.x - 8, y }, { x: area.x + area.width + 8, y }, [])
    expect(level(area.y + area.height - 8)).toBeCloseTo((down(area.x + 8) / area.height) * area.width)
  })

  it('charges a run that crosses the border the same as one deeper inside', () => {
    const across = obstacles.groupCost({ x: area.x - 8, y: 320 }, { x: area.x + 40, y: 320 }, [])
    expect(across).toBeCloseTo((down(area.x + 24) / area.height) * 40)
  })

  it('charges nothing outside the area, and nothing in the group of the line', () => {
    expect(down(area.x - 8)).toBe(0)
    expect(down(area.x + 8, [area])).toBe(0)
  })
})

describe('right angles', () => {
  it('squares up two points that miss by a pixel without moving the two ends', () => {
    const route = rounded([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
      { x: 41, y: 60 },
      { x: 100, y: 60 },
    ])
    for (const [p, q] of route.runs!) expect(p.x === q.x || p.y === q.y).toBe(true)
    expect(route.runs![0]![0]).toEqual({ x: 0, y: 0 })
    const last = route.runs![route.runs!.length - 1]!
    expect(last[1]).toEqual({ x: 100, y: 60 })
  })
})

describe('the lanes of a search', () => {
  // The lanes are the sorted, thinned values the router may run along, with the two ends of the search kept exactly.
  const cards = Array.from({ length: 24 }, (_, i) => at((i % 6) * 340 + (i % 4) * 7, Math.floor(i / 6) * 230 + (i % 3) * 11))
  const groups = [{ x: 0, y: 0, width: 700, height: 500 }]

  /** The lanes as they were worked out before they were kept: sorted and thinned again for every search. */
  function reference(obstacles: Obstacles, exact: number[], axis: 'rawX' | 'rawY'): number[] {
    const raw = axis === 'rawX' ? obstacles['rawX'] : obstacles['rawY']
    const sorted = [...raw].sort((a, b) => a - b)
    const thinned: number[] = []
    for (const v of sorted) {
      const last = thinned[thinned.length - 1]
      if (last === undefined || v - last > 3) thinned.push(v)
    }
    const kept = thinned.filter((v) => !exact.some((e) => Math.abs(e - v) <= 3))
    return [...new Set([...kept, ...exact])].sort((a, b) => a - b)
  }

  it('gives the same lanes as sorting and thinning them for every search', () => {
    const obstacles = new Obstacles(cards, groups)
    for (const [x, y] of [
      [341, 17],
      [0, 0],
      [1203.5, 233],
      [700, 500],
      [701, 502],
    ] as const) {
      const [xs, ys] = obstacles.lanes([x, x + 40], [y, y])
      expect(xs).toEqual(reference(obstacles, [x, x + 40], 'rawX'))
      expect(ys).toEqual(reference(obstacles, [y, y], 'rawY'))
    }
  })

  it('sorts the lanes of the cards once for each axis, and not again for every search', () => {
    const obstacles = new Obstacles(cards, groups)
    resetRouteStats()
    for (let i = 0; i < 12; i++) obstacles.lanes([i * 37, i * 37 + 40], [i * 11, i * 11 + 60])
    expect(routeStats.laneSorts).toBe(2)
  })
})

describe('a search that is given in steps', () => {
  // A part walled in on every side: no path exists, so the search goes through everything it is allowed before it gives up.
  const grid: Rect[] = []
  for (let i = 0; i < 12; i++) for (let j = 0; j < 8; j++) grid.push(at(i * 330, j * 200))
  const from = grid[0] as Rect
  const to = grid[grid.length - 1] as Rect
  const cage = [
    at(to.x - 100, to.y - 30, 100, 200),
    at(to.x + to.width, to.y - 30, 100, 200),
    at(to.x - 20, to.y - 60, to.width + 40, 60),
    at(to.x - 20, to.y + to.height, to.width + 40, 60),
  ]
  const cards = [...grid, ...cage]
  const [plan] = [...planEdges({ a: from, b: to }, [{ id: 'e', from: 'a', to: 'b' }]).values()]

  it('gives the way back to the caller while it searches, and the same line as the one-go version', () => {
    resetRouteStats()
    const steps = routeConnectionSteps(plan!, cards, new Drawn(), new Obstacles(cards))
    let yields = 0
    let widest = 0
    let seen = 0
    let step = steps.next()
    while (!step.done) {
      yields++
      widest = Math.max(widest, routeStats.expansions - seen)
      seen = routeStats.expansions
      step = steps.next()
    }
    // The search went on long enough to need many steps, and no step held more than two slices of it (the end of one search and the start of the next share a step).
    expect(routeStats.expansions).toBeGreaterThan(10 * SEARCH_SLICE)
    expect(yields).toBeGreaterThanOrEqual(Math.floor(routeStats.expansions / SEARCH_SLICE) - 1)
    expect(widest).toBeLessThanOrEqual(2 * SEARCH_SLICE)
    expect(step.value).toEqual(routeConnection(plan!, cards, new Drawn(), new Obstacles(cards)))
  })
})

describe('a run beside the border of a group its line does not belong to', () => {
  const group = at(200, 100, 400, 300)
  const obstacles = new Obstacles([], [group])
  /** A line that comes down at x 100, runs along the top of the group 8px above it, and goes on down at x 700. */
  const line = (own: Rect[] = [], fixed = false): Spread => ({
    own,
    fixed,
    points: [
      { x: 100, y: -100 },
      { x: 100, y: 92 },
      { x: 700, y: 92 },
      { x: 700, y: 500 },
    ],
  })

  it('moves one lane out, 24px outside the border, when it runs alongside for more than 24px', () => {
    const lines = [line()]
    expect([...spreadOffBorders(lines, obstacles)]).toEqual([0])
    expect(lines[0]!.points.map((p) => p.y)).toEqual([-100, 76, 76, 500])
    expect(lines[0]!.points.map((p) => p.x)).toEqual([100, 100, 700, 700])
    // The lane is now free of the rule, so a second pass leaves it.
    expect(spreadOffBorders(lines, obstacles).size).toBe(0)
  })

  it('leaves a short run, and a run of a line that belongs to the group', () => {
    const short: Spread = {
      own: [],
      fixed: false,
      points: [
        { x: 100, y: -100 },
        { x: 100, y: 92 },
        { x: 210, y: 92 },
        { x: 210, y: 500 },
      ],
    }
    expect(spreadOffBorders([short], obstacles).size).toBe(0)
    expect(short.points[1]!.y).toBe(92)
    const own = [line([group])]
    expect(spreadOffBorders(own, obstacles).size).toBe(0)
    expect(own[0]!.points[1]!.y).toBe(92)
  })

  it('leaves a fixed line where it is', () => {
    const lines = [line([], true)]
    expect(spreadOffBorders(lines, obstacles).size).toBe(0)
    expect(lines[0]!.points[1]!.y).toBe(92)
  })

  it('leaves the run when the move would add a crossing', () => {
    // A fixed line comes down to y 84 across the lane the run would move to, and not across the lane it is in.
    const crossed: Spread = {
      own: [],
      fixed: true,
      points: [
        { x: 400, y: 40 },
        { x: 400, y: 84 },
      ],
    }
    const lines = [line(), crossed]
    expect(spreadOffBorders(lines, obstacles).size).toBe(0)
    expect(lines[0]!.points[1]!.y).toBe(92)
  })

  it('leaves the run when the lane it moves to is taken by a run that cannot move', () => {
    const taken: Spread = {
      own: [],
      fixed: true,
      points: [
        { x: 300, y: 76 },
        { x: 500, y: 76 },
      ],
    }
    const lines = [line(), taken]
    expect(spreadOffBorders(lines, obstacles).size).toBe(0)
    expect(lines[0]!.points[1]!.y).toBe(92)
  })

  it('moves the run in the lane out of its way first, when that one can move too', () => {
    const inTheWay: Spread = {
      own: [],
      fixed: false,
      points: [
        { x: 300, y: -100 },
        { x: 300, y: 76 },
        { x: 500, y: 76 },
        { x: 500, y: -100 },
      ],
    }
    const lines = [line(), inTheWay]
    expect(spreadOffBorders(lines, obstacles)).toEqual(new Set([0, 1]))
    expect(lines[0]!.points[1]!.y).toBe(76)
    expect(lines[1]!.points[1]!.y).toBe(60)
  })
})
