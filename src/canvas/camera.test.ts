import { afterEach, describe, expect, it } from 'vitest'
import {
  aroundFrame,
  backInLimits,
  bannerCover,
  covers,
  boxInView,
  contentBounds,
  bottomRooms,
  coveredBottom,
  dragExtent,
  dragLimits,
  dragStep,
  fitBounds,
  holdingParts,
  freeBottom,
  freeWidth,
  LEGIBLE_ZOOM,
  MAX_ZOOM,
  partsOffScreen,
  revealFrame,
  SELECT_ROOM,
  stepFrame,
  stepZoom,
  toastPlace,
  uncoveredMiddle,
  shiftBesideDrawer,
  zoomAround,
  viewportFor,
  viewportShowing,
  visibleBox,
  zoomLimits,
} from './camera'
import { FAR_ENTER, FAR_EXIT } from './far'
import { boardFitZoom, clampViewport, frameViewport, KEEP_IN_VIEW, uncoveredArea, type MapArea } from './framing'
import type { Viewport } from '@xyflow/react'
import sixtyText from '../../e2e/fixtures/sixty-parts.board.json?raw'
import type { Board } from '../board/schema'
import { placeCards } from '../layout/cards'
import { union, type Rect } from '../layout/geometry'
import { allBoards, refundBoard } from '../test/testBoards'

const map = { width: 1000, height: 700 }
const board = { x: 0, y: 0, width: 2000, height: 1000 }

describe('zoom limits', () => {
  it('lets the map zoom out only until the whole content fits, and never needs more than 100%', () => {
    const limits = zoomLimits(board, map)
    expect(limits.fitZoom).toBeLessThan(0.5)
    expect(limits.minZoom).toBeCloseTo(limits.fitZoom, 6)
    expect(limits.maxZoom).toBe(MAX_ZOOM)
    // A small board fits at more than 100%, so its minimum is 100%.
    expect(zoomLimits({ x: 0, y: 0, width: 300, height: 200 }, map).minZoom).toBe(1)
  })

  it('counts cards, group areas, and marks in the content', () => {
    const bounds = contentBounds(
      [{ x: 0, y: 0, width: 100, height: 100 }],
      [{ x: -20, y: -40, width: 140, height: 160 }],
      [
        {
          id: 'mark-aaaaaa',
          createdAt: '2026-11-14T00:00:00Z',
          kind: 'stroke',
          points: [
            { x: 500, y: 50 },
            { x: 520, y: 400 },
          ],
        },
      ],
    )
    expect(bounds).toEqual({ x: -20, y: -40, width: 540, height: 440 })
  })

  it('leaves a lone dot out of the content, and counts one that has a note', () => {
    const card = { x: 0, y: 0, width: 100, height: 100 }
    const dot = { id: 'mark-aaaaaa', createdAt: '2026-11-14T00:00:00Z', kind: 'stroke' as const, points: [{ x: 5000, y: 50 }] }
    expect(contentBounds([card], [], [dot])).toEqual(card)
    expect(contentBounds([card], [], [{ ...dot, note: 'here' }])?.width).toBe(5000)
  })
})

describe('far-view routes in the fit', () => {
  const cards = [{ x: 0, y: 0, width: 800, height: 600 }]
  const route = { x: 780, y: -40, width: 500, height: 700 }

  it('adds the routes to the box when the fit lands in the far view', () => {
    const narrow = { width: 300, height: 844 }
    expect(fitBounds(cards[0], () => route, narrow)).toEqual({ x: 0, y: -40, width: 1280, height: 700 })
  })

  it('leaves the box alone when the fit stays in the near view', () => {
    const wide = { width: 1440, height: 900 }
    let asked = false
    const box = fitBounds(cards[0], () => ((asked = true), route), wide)
    expect(box).toEqual(cards[0])
    expect(asked).toBe(false)
  })

  it('leaves the box alone when the cards alone fit the near view, even if the routes would not', () => {
    // The cards fit at 0.466, just above the far-view threshold, so the board is drawn in the near view and its routes are never drawn.
    const map = { width: 437, height: 900 }
    let asked = false
    expect(fitBounds(cards[0], () => ((asked = true), route), map)).toEqual(cards[0])
    expect(asked).toBe(false)
  })

  it('adds the routes of a map that is already in the far view while its cards fit below the exit zoom', () => {
    // The cards fit at 0.466, between the enter and the exit zoom, so a map that is in the far view stays there and its lines count.
    const map = { width: 437, height: 900 }
    expect(fitBounds(cards[0], () => route, map, FAR_EXIT)).toEqual({ x: 0, y: -40, width: 1280, height: 700 })
  })

  it('leaves the box alone when the routes lie inside the cards in the far view', () => {
    const map = { width: 300, height: 844 }
    const inside = { x: 10, y: 10, width: 100, height: 100 }
    expect(fitBounds(cards[0], () => inside, map)).toEqual(cards[0])
  })
})

describe('how far the map moves', () => {
  const free = uncoveredArea(map)
  /** How much of the board shows in the free part of the map, across and down, in screen pixels. */
  const shows = (v: Viewport, box: Rect, area = free) => ({
    x: Math.min(area.x + area.width, (box.x + box.width) * v.zoom + v.x) - Math.max(area.x, box.x * v.zoom + v.x),
    y: Math.min(area.y + area.height, (box.y + box.height) * v.zoom + v.y) - Math.max(area.y, box.y * v.zoom + v.y),
  })
  const FAR_AWAY = [-9000, 9000]

  it('keeps the zoom between the limits', () => {
    const limits = zoomLimits(board, map)
    expect(clampViewport({ x: 0, y: 0, zoom: 0.01 }, limits, map).zoom).toBeCloseTo(limits.minZoom, 6)
    expect(clampViewport({ x: 0, y: 0, zoom: 9 }, limits, map).zoom).toBe(MAX_ZOOM)
  })

  it('leaves KEEP_IN_VIEW of the board in the free part of the map on every side, at every zoom', () => {
    const limits = zoomLimits(board, map)
    for (const zoom of [limits.minZoom, 0.8, 1, 2])
      for (const x of FAR_AWAY)
        for (const y of FAR_AWAY) {
          const left = shows(clampViewport({ x, y, zoom }, limits, map), board)
          expect(left.x).toBeCloseTo(KEEP_IN_VIEW, 6)
          expect(left.y).toBeCloseTo(KEEP_IN_VIEW, 6)
        }
  })

  it('leaves all of a board that is smaller than that', () => {
    const small = { x: 300, y: 200, width: 120, height: 40 }
    for (const x of FAR_AWAY) {
      const left = shows(clampViewport({ x, y: x, zoom: 1 }, zoomLimits(small, map), map), small)
      expect(left.x).toBeCloseTo(120, 6)
      expect(left.y).toBeCloseTo(40, 6)
    }
  })

  it('leaves a view alone while enough of the board shows, also when the whole board would fit', () => {
    const small = zoomLimits({ x: 0, y: 0, width: 200, height: 100 }, map)
    for (const view of [
      { x: 40, y: 10, zoom: 1 },
      { x: 790, y: 540, zoom: 1 },
    ])
      expect(clampViewport(view, small, map)).toEqual(view)
    expect(clampViewport({ x: -100, y: -50, zoom: 1 }, zoomLimits(board, map), map)).toEqual({ x: -100, y: -50, zoom: 1 })
  })

  it('counts what notices, the bars and the drawer cover as gone', () => {
    const covered = { ...map, top: 60, bottom: 110, right: 360 }
    for (const x of FAR_AWAY) {
      const left = shows(clampViewport({ x, y: x, zoom: 1 }, zoomLimits(board, covered), covered), board, uncoveredArea(covered))
      expect(left.x).toBeCloseTo(KEEP_IN_VIEW, 6)
      expect(left.y).toBeCloseTo(KEEP_IN_VIEW, 6)
    }
  })

  it('does not count the lines of the far view, which do not show up close', () => {
    const lines = { x: -300, y: -300, width: 2600, height: 1600 }
    const view = clampViewport({ x: 9000, y: 9000, zoom: 1 }, zoomLimits(lines, map, undefined, board), map)
    expect(shows(view, board).x).toBeCloseTo(KEEP_IN_VIEW, 6)
  })

  it('lets a walkthrough bring a part at the edge of the board to the middle of a small free area', () => {
    // 200 px of height are free. The part is at the top of the board, so half of them are above it.
    const low = { width: 600, height: 300, top: 40, bottom: 60, playing: true }
    const part = { x: 0, y: 0, width: 100, height: 40 }
    const framed = frameViewport(zoomLimits(board, low), low, { box: part, maxZoom: 1 })
    expect(framed.y + 20).toBeCloseTo(140, 6)
    // Without the walkthrough more of the board is kept, and the part is still whole in the free area.
    const calm = { ...low, playing: false }
    const view = frameViewport(zoomLimits(board, calm), calm, { box: part, maxZoom: 1 })
    expect(view.y).toBeLessThan(framed.y)
    expect(boxInView(view, calm, part)).toBe(true)
  })

  it("gives React Flow's own drag one view to take", () => {
    const view = { x: -130, y: 45, zoom: 0.8 }
    const [[left, top], [right, bottom]] = dragExtent(view, map)
    expect([-left * view.zoom, -top * view.zoom]).toEqual([view.x, view.y])
    expect([map.width - right * view.zoom, map.height - bottom * view.zoom].map(Math.round)).toEqual([view.x, view.y])
  })
})

describe('a part in sight at every limit', () => {
  /** How much of the part that shows most is in the free area, against the least that has to show. */
  const shows = (view: Viewport, parts: readonly Rect[], area: MapArea) => {
    const free = uncoveredArea(area)
    const axis = (from: number, size: number, start: number, room: number) =>
      (Math.min(start + room, from + size) - Math.max(start, from)) / Math.min(KEEP_IN_VIEW, size, room)
    return Math.max(
      ...parts.map((r) =>
        Math.min(
          axis(r.x * view.zoom + view.x, r.width * view.zoom, free.x, free.width),
          axis(r.y * view.zoom + view.y, r.height * view.zoom, free.y, free.height),
        ),
      ),
    )
  }
  const WAYS = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => [dx, dy] as const)).filter(([dx, dy]) => dx !== 0 || dy !== 0)
  /** Drags a view in steps of 10 px, and gives every view on the way. */
  const drag = (from: Viewport, to: { x: number; y: number }, limit: ReturnType<typeof dragLimits>) => {
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 10)
    const views = [from]
    for (let i = 1; i <= steps; i++)
      views.push(dragStep(views.at(-1)!, { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }, 10, limit))
    return views
  }

  describe.each([...allBoards(), JSON.parse(sixtyText) as Board].map((b) => [b.title, b] as const))('%s', (_, one) => {
    const cards = placeCards(one, { positions: {}, sizes: {} })
    const parts = holdingParts(one, cards)

    it.each([1211, 1440, 1920])('holds one to every side and corner of a fitted map, %i wide', (width) => {
      const area = { width: width - 440, height: 750, top: 0, bottom: 104 }
      const limits = zoomLimits(union(parts), area)
      const fit = frameViewport(limits, area)
      const limit = dragLimits(parts, fit.zoom, area)
      for (const [dx, dy] of WAYS) {
        const end = drag(fit, { x: fit.x + dx * 3000, y: fit.y + dy * 3000 }, limit).at(-1)!
        expect(shows(end, parts, area), `dragged ${dx},${dy}`).toBeGreaterThan(0.999)
      }
    })

    it('goes from any part to any other in one drag, zoomed all the way in, and is never faster than twice the pointer', () => {
      const area = { width: 800, height: 700, top: 0, bottom: 104 }
      const limit = dragLimits(parts, MAX_ZOOM, area)
      const on = (r: Rect) => ({ x: 400 - (r.x + r.width / 2) * MAX_ZOOM, y: 298 - (r.y + r.height / 2) * MAX_ZOOM, zoom: MAX_ZOOM })
      const some = Object.values(cards).filter((_, i, all) => i % Math.ceil(all.length / 5) === 0)
      let most = 0
      for (const a of some)
        for (const b of some) {
          const views = drag(on(a), on(b), limit)
          for (const [i, v] of views.entries()) if (i > 0) most = Math.max(most, Math.hypot(v.x - views[i - 1]!.x, v.y - views[i - 1]!.y))
          const end = views.at(-1)!
          expect(Math.hypot(end.x - on(b).x, end.y - on(b).y)).toBeLessThan(1)
        }
      expect(most).toBeLessThanOrEqual(20 * Math.SQRT2 + 0.01)
    })
  })

  it('is held by a group and not by a card in it', () => {
    const one = refundBoard()
    const cards = placeCards(one, { positions: {}, sizes: {} })
    const parts = holdingParts(one, cards)
    const grouped = one.components.filter((c) => c.group)
    expect(grouped.length).toBeGreaterThan(0)
    for (const { id } of grouped) expect(parts).not.toContain(cards[id])
    for (const { id } of one.components.filter((c) => !c.group)) expect(parts).toContain(cards[id])
    expect(parts).toHaveLength(new Set(grouped.map((c) => c.group)).size + one.components.length - grouped.length)
  })

  it('does not stop in an empty corner of the board', () => {
    // Two cards on a diagonal: the other two corners of their box are empty.
    const parts = [
      { x: 0, y: 0, width: 200, height: 100 },
      { x: 700, y: 400, width: 200, height: 100 },
    ]
    const limit = dragLimits(parts, 1, map)
    for (const x of [-9000, 9000]) for (const y of [-9000, 9000]) expect(shows({ ...limit({ x, y }), zoom: 1 }, parts, map)).toBeCloseTo(1, 6)
  })

  it('goes over a gap that is wider than the map', () => {
    const parts = [
      { x: 0, y: 0, width: 200, height: 100 },
      { x: 3000, y: 2500, width: 200, height: 100 },
    ]
    const limit = dragLimits(parts, 1, map)
    const [from, to] = parts.map((r) => ({ x: 400 - r.x, y: 280 - r.y, zoom: 1 })) as [Viewport, Viewport]
    const end = drag(from, to, limit).at(-1)!
    expect(end.x).toBeCloseTo(to.x, 3)
    expect(end.y).toBeCloseTo(to.y, 3)
  })
})

describe('one step of a drag', () => {
  const limit = (at: { x: number; y: number }) => ({ x: Math.min(100, at.x), y: at.y })
  const at = (x: number, y: number) => ({ x, y, zoom: 1 })

  it('keeps the point under the pointer inside the limits, and waits for the pointer past them', () => {
    expect(dragStep(at(50, 0), at(60, 5), 12, limit)).toEqual(at(60, 5))
    expect(dragStep(at(100, 0), at(400, 5), 12, limit)).toEqual(at(100, 5))
    // Back from far outside: the pointer is not at the pressed point yet.
    expect(dragStep(at(100, 0), at(300, 0), 100, limit)).toEqual(at(100, 0))
  })

  it('catches up with a pointer that is ahead at twice its speed, and never jumps to it', () => {
    expect(dragStep(at(0, 0), at(0, 300), 10, limit)).toEqual(at(0, 20))
  })

  it('leaves a view that is outside where it is, and takes it no further', () => {
    expect(dragStep(at(150, 0), at(150, 8), 8, limit)).toEqual(at(150, 8))
    expect(dragStep(at(150, 0), at(158, 0), 8, limit)).toEqual(at(150, 0))
    expect(dragStep(at(150, 0), at(142, 0), 8, limit)).toEqual(at(142, 0))
  })
})

describe('backInLimits', () => {
  it('leaves a view that still shows the whole content where it is', () => {
    const limits = zoomLimits({ x: 0, y: 0, width: 600, height: 400 }, map)
    expect(backInLimits({ x: 100, y: 50, zoom: 1 }, limits, map)).toBeUndefined()
  })

  it('leaves a small card where it was dropped, also under the bars at the bottom', () => {
    const limits = zoomLimits({ x: 0, y: 0, width: 200, height: 60 }, map)
    const now = { x: 100, y: 630, zoom: 1 }
    expect(clampViewport(now, limits, map).y).toBeLessThan(now.y)
    expect(backInLimits(now, limits, map)).toBeUndefined()
  })

  it('pulls a view that left the content back inside the limits', () => {
    const limits = zoomLimits(board, map)
    expect(backInLimits({ x: 5000, y: 0, zoom: 1 }, limits, map)).toEqual(clampViewport({ x: 5000, y: 0, zoom: 1 }, limits, map))
  })

  it('does not slide the map sideways when a drop pushes the content past the top', () => {
    const limits = zoomLimits({ x: 0, y: -400, width: 600, height: 2000 }, map)
    expect(backInLimits({ x: 100, y: 32, zoom: 0.5 }, limits, map)).toBeUndefined()
  })
})

describe('framing', () => {
  it('opens every board fitted whole, centered in the map', () => {
    const roomy = { x: 0, y: 0, width: 900, height: 500 }
    const fit = frameViewport(zoomLimits(roomy, map), { ...map, top: 0 }, {})
    expect(fit.zoom).toBe(1)
    const big = frameViewport(zoomLimits(board, map), { ...map, top: 0 }, {})
    // Fitted whole, however small that makes the text.
    expect(big.zoom).toBeLessThan(0.5)
    expect(big.zoom).toBeCloseTo(zoomLimits(board, map).fitZoom, 6)
    // The whole board fits inside the map area: left edge >= 0 and right edge <= map.width.
    expect(board.x * big.zoom + big.x).toBeGreaterThanOrEqual(0)
    expect((board.x + board.width) * big.zoom + big.x).toBeLessThanOrEqual(map.width)
  })
})

describe('opening a board with many parts', () => {
  it('frames the box it is given, not a far mark in the limits', () => {
    const parts = { x: 0, y: 0, width: 2000, height: 1000 }
    const far = contentBounds([parts], [], [{ kind: 'ellipse', x: -9000, y: 0, width: 100, height: 100 } as never])
    const view = frameViewport(zoomLimits(far, map), { ...map, top: 0 }, { box: parts })
    // The parts, not the empty space toward the far mark, are in the middle of the view.
    const middle = (map.width / 2 - view.x) / view.zoom
    expect(middle).toBeGreaterThan(900)
    expect(middle).toBeLessThan(1100)
  })
})

describe('boxInView', () => {
  // The free area of the map: notices cover the top strip and the controls at the bottom cover the lower one.
  const area = { width: 1000, height: 700, top: 40, bottom: 60 }
  const view = { x: 0, y: 0, zoom: 1 }

  it('says a box inside the free area is in view', () => {
    expect(boxInView(view, area, { x: 20, y: 100, width: 200, height: 100 })).toBe(true)
  })

  it('reads the box at the zoom and pan of the view it is given', () => {
    // A box in the middle of a wide board, seen from a view that is zoomed to half and panned onto it.
    expect(boxInView({ x: -500, y: -250, zoom: 0.5 }, area, { x: 1000, y: 980, width: 400, height: 200 })).toBe(true)
    // The same box, seen from a view that is panned off it.
    expect(boxInView({ x: -700, y: -250, zoom: 0.5 }, area, { x: 1000, y: 980, width: 400, height: 200 })).toBe(false)
  })

  it('counts a box flush with the edge of the free area as in view', () => {
    expect(boxInView(view, area, { x: 0, y: 40, width: 200, height: 600 })).toBe(true)
  })

  // Half a pixel over an edge is rounding, and stays in view. More than that is out, on every side.
  it.each([
    ['left', (over: number) => ({ x: -over, y: 100, width: 200, height: 100 })],
    ['right', (over: number) => ({ x: 800 + over, y: 100, width: 200, height: 100 })],
    ['top, under the notices', (over: number) => ({ x: 20, y: 40 - over, width: 200, height: 100 })],
    ['bottom, over the controls', (over: number) => ({ x: 20, y: 540 + over, width: 200, height: 100 })],
  ] as const)('allows 0.4 px over the %s edge, and not 0.6 px', (_side, at) => {
    expect(boxInView(view, area, at(0.4))).toBe(true)
    expect(boxInView(view, area, at(0.6))).toBe(false)
  })
})

describe('stepZoom', () => {
  const limits = { minZoom: 0.4, maxZoom: 2 }
  it('steps along fixed levels and stops at the limits', () => {
    expect(stepZoom(1, 1, limits)).toBe(1.25)
    expect(stepZoom(1, -1, limits)).toBe(0.8)
    expect(stepZoom(0.9, -1, limits)).toBe(0.8)
    expect(stepZoom(0.5, -1, limits)).toBe(0.4)
    expect(stepZoom(0.4, -1, limits)).toBe(0.4)
    expect(stepZoom(2, 1, limits)).toBe(2)
  })
})

describe('visibleBox', () => {
  it('is the free area of the map in board units, a few pixels in from its edges', () => {
    const box = visibleBox({ x: -200, y: -100, zoom: 2 }, { width: 1000, height: 800, top: 40, bottom: 60, right: 300 })
    expect(box).toEqual({ x: 104, y: 74, width: 342, height: 342 })
  })
})

describe('viewportShowing', () => {
  it('pans just far enough to bring a dropped card back into view', () => {
    const v = viewportShowing({ x: 0, y: 0, zoom: 1 }, { ...map, top: 0 }, { x: 1100, y: 100, width: 240, height: 112 })
    expect(v).toBeDefined()
    expect(1100 + 240 + v!.x).toBeLessThanOrEqual(map.width)
    expect(viewportShowing({ x: 0, y: 0, zoom: 1 }, { ...map, top: 0 }, { x: 100, y: 100, width: 240, height: 112 })).toBeUndefined()
  })
})

describe('viewportFor', () => {
  const area = { ...map, top: 40 }
  const card = { width: 240, height: 112 }

  it('leaves a part that is well inside the map alone', () => {
    expect(viewportFor({ x: 0, y: 0, zoom: 1 }, area, { x: 300, y: 300, ...card })).toBeUndefined()
  })

  it('never leaves a part flush against an edge', () => {
    for (const at of [
      { x: 4, y: 300 },
      { x: 300, y: 44 },
      { x: 740, y: 300 },
      { x: 300, y: 580 },
    ]) {
      const v = viewportFor({ x: 0, y: 0, zoom: 1 }, area, { ...at, ...card })
      expect(v).toBeDefined()
      const left = at.x + v!.x
      const top = at.y + v!.y
      expect(left).toBeGreaterThanOrEqual(SELECT_ROOM - 0.5)
      expect(left + card.width).toBeLessThanOrEqual(map.width - SELECT_ROOM + 0.5)
      expect(top).toBeGreaterThanOrEqual(area.top + SELECT_ROOM - 0.5)
      expect(top + card.height).toBeLessThanOrEqual(map.height - SELECT_ROOM + 0.5)
    }
  })

  it('zooms in on a part that is too small to read and centers it', () => {
    const v = viewportFor({ x: 0, y: 0, zoom: 0.3 }, area, { x: 900, y: 500, ...card })!
    expect(v.zoom).toBe(LEGIBLE_ZOOM)
    expect(900 * v.zoom + v.x + (card.width * v.zoom) / 2).toBeCloseTo(map.width / 2, 5)
  })

  it('keeps a zoom that is already readable', () => {
    expect(viewportFor({ x: 0, y: 0, zoom: 1.5 }, area, { x: -900, y: 100, ...card })!.zoom).toBe(1.5)
  })

  // A short window with a notice at the top and the walkthrough bar at the bottom: 12 px of free area, or none at all.
  for (const bottom of [168, 200]) {
    const short = { width: 800, height: 240, top: 60, bottom }
    const part = { x: 300, y: 500, width: 200, height: 100 }

    it(`never puts a part above the top of the map when the free area is ${240 - 60 - bottom} px tall`, () => {
      // Too small to read: it is zoomed in and centered.
      const zoomed = viewportFor({ x: 0, y: 0, zoom: 0.3 }, short, part)!
      expect(part.y * zoomed.zoom + zoomed.y).toBeGreaterThanOrEqual(short.top - 0.5)
      // Readable: it is moved just far enough, or centered when it is too big for the room.
      const moved = viewportFor({ x: 0, y: 0, zoom: 1 }, short, part)!
      expect(part.y + moved.y).toBeGreaterThanOrEqual(short.top - 0.5)
      expect(part.y + moved.y).toBeLessThan(short.height)
    })
  }
})

describe('framing with a floor zoom', () => {
  const limits = zoomLimits(board, map)

  it('keeps a box that fits at its own zoom', () => {
    const view = frameViewport(limits, { ...map, top: 0 }, { box: { x: 100, y: 100, width: 400, height: 300 }, padding: 0.1, floorZoom: 0.8 })
    expect(view.zoom).toBeGreaterThanOrEqual(0.8)
  })

  it('shows the top left of a box that is too big, at the floor zoom', () => {
    const view = frameViewport(limits, { ...map, top: 0 }, { box: { x: 200, y: 100, width: 1800, height: 900 }, floorZoom: 0.8 })
    expect(view.zoom).toBeCloseTo(0.8, 6)
    expect(200 * view.zoom + view.x).toBeGreaterThanOrEqual(0)
    expect(200 * view.zoom + view.x).toBeLessThan(map.width / 2)
  })
})

describe('one free area for both cameras', () => {
  it('a part brought in from below stops above the bottom controls, where the framing check holds it', () => {
    const map = { width: 1000, height: 800, top: 0, bottom: 104 }
    const card = { x: 400, y: 900, width: 200, height: 100 }
    const next = viewportFor({ x: 0, y: 0, zoom: 1 }, map, card)!
    expect(next.y + card.y + card.height).toBe(800 - 104)
    expect(boxInView(next, map, card)).toBe(true)
  })

  it('keeps the select room where the bottom controls take less', () => {
    const map = { width: 1000, height: 800, top: 0, bottom: 20 }
    const card = { x: 400, y: 900, width: 200, height: 100 }
    expect(viewportFor({ x: 0, y: 0, zoom: 1 }, map, card)!.y + card.y + card.height).toBe(800 - SELECT_ROOM)
  })
})

describe('the parts of a step that are off the screen', () => {
  const map = { width: 1000, height: 600, top: 40, bottom: 100, right: 200 }
  const at = { x: 0, y: 0, zoom: 1 }
  const card = (x: number, y: number) => ({ x, y, width: 100, height: 60 })

  it.each([
    ['left of the map', card(-60, 200)],
    ['right of the open drawer', card(760, 200)],
    ['under a notice', card(100, 0)],
    ['under the map', card(100, 580)],
  ])('counts a part whose middle is %s', (_, part) => {
    expect(partsOffScreen([part], at, map)).toEqual([part])
  })

  it('leaves out a part that is half cut off or better', () => {
    expect(partsOffScreen([card(-50, 200), card(750, 10)], at, map)).toEqual([])
  })

  it('counts a part under an overlay, and not one beside it', () => {
    const bar = { left: 200, top: 480, right: 600, bottom: 560 }
    const under = card(300, 490)
    const beside = card(650, 490)
    expect(partsOffScreen([under, beside], at, map, [bar])).toEqual([under])
  })

  it('reads the zoom and the pan', () => {
    const part = card(1000, 200)
    expect(partsOffScreen([part], at, map)).toEqual([part])
    expect(partsOffScreen([part], { x: 0, y: 0, zoom: 0.5 }, map)).toEqual([])
    expect(partsOffScreen([part], { x: -500, y: 0, zoom: 1 }, map)).toEqual([])
  })

  it('brings back the step as it was framed when that shows all of it', () => {
    const parts = [card(0, 0), card(300, 0)]
    expect(revealFrame(parts, [parts[1]!], map)).toEqual(stepFrame(parts, map))
  })

  it('goes to the missing parts at the smallest zoom of a step when the whole step cannot fit', () => {
    const parts = [card(0, 0), card(9000, 0)]
    expect(revealFrame(parts, [parts[1]!], map)).toMatchObject({ box: parts[1], minZoom: FAR_EXIT, maxZoom: FAR_EXIT })
  })
})

describe('the frame of a part that was chosen away from the map', () => {
  const card = (x: number, y: number) => ({ x, y, width: 240, height: 100 })

  it('holds every part it is joined to when they fit where cards show their names', () => {
    const joined = [card(-700, 0), card(700, 0)]
    expect(aroundFrame(card(0, 0), joined, map)).toMatchObject({ box: { x: -700, y: 0, width: 1640, height: 100 }, minZoom: FAR_EXIT })
  })

  it('holds the nearest that fit there when they do not all fit', () => {
    const near = card(300, 0)
    const { box } = aroundFrame(card(0, 0), [card(9000, 0), near], map)
    expect(box).toEqual({ x: 0, y: 0, width: 540, height: 100 })
  })

  it('is the part itself when it is joined to nothing', () => {
    expect(aroundFrame(card(0, 0), [], map).box).toEqual(card(0, 0))
  })
})

/** A box as `getBoundingClientRect` gives it. */
const rect = (left: number, top: number, width: number, height: number) =>
  ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect

describe('an overlay over the bottom of the map, such as the walkthrough bar', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** The map, and beside it in the same host an overlay laid out at `top` in the window, drawn `shift` px lower as it moves in. */
  function scene(overlay?: { top: number; height: number; shift?: number }) {
    document.body.innerHTML = '<div id="host"><div id="map"></div><section id="bar" data-covers-map></section></div>'
    const host = document.getElementById('host')!
    const el = document.getElementById('map')!
    const bar = document.getElementById('bar')!
    host.getBoundingClientRect = () => rect(0, 40, 1000, 700)
    el.getBoundingClientRect = () => rect(0, 40, 1000, 700)
    if (overlay) {
      bar.getBoundingClientRect = () => rect(220, overlay.top + (overlay.shift ?? 0), 560, overlay.height)
      Object.defineProperty(bar, 'offsetParent', { value: host })
      Object.defineProperty(bar, 'offsetTop', { value: overlay.top - 40 })
      Object.defineProperty(bar, 'offsetHeight', { value: overlay.height })
    } else {
      bar.remove()
    }
    return el
  }

  it('leaves the bottom to the controls and the toast slot when none shows', () => {
    expect(coveredBottom(scene())).toBe(48 + 46)
  })

  it('lets the board come down to the tool bars, but never under the first-run hint', () => {
    const el = scene()
    // No tool bar is taller than the corner room of 48px: the board keeps 18px of a toast clear of it.
    expect(bottomRooms(el)).toEqual({ bottom: 48 + 46, under: 0, floor: 48 + 18 })
    el.innerHTML = '<div role="note"></div>'
    el.firstElementChild!.getBoundingClientRect = () => rect(400, 644, 200, 38)
    expect(bottomRooms(el).floor).toBe(740 - 644)
  })

  it('takes the room from its top to the bottom of the map, and 16 px more above it', () => {
    // The map ends at 740 in the window, and the bar starts at 600.
    expect(coveredBottom(scene({ top: 600, height: 124 }))).toBe(740 - 600 + 16)
  })

  it('reads where the overlay is laid out, not where it is drawn while it moves in', () => {
    expect(coveredBottom(scene({ top: 600, height: 124, shift: 8 }))).toBe(740 - 600 + 16)
  })

  it('counts only an overlay beside the map, never a marked element elsewhere on the page', () => {
    const el = scene()
    document.body.insertAdjacentHTML('beforeend', '<section id="stray" data-covers-map></section>')
    document.getElementById('stray')!.getBoundingClientRect = () => rect(220, 600, 560, 124)
    expect(coveredBottom(el)).toBe(48 + 46)
  })

  it('never gives less room than the controls take', () => {
    // A short overlay low in the map: the controls and the toast slot reach higher.
    expect(coveredBottom(scene({ top: 700, height: 30 }))).toBe(48 + 46)
  })

  it('makes a part under the bar out of view, so a step frames it above the bar', () => {
    const el = scene({ top: 600, height: 124 })
    const area = { width: 1000, height: 700, top: 0, bottom: coveredBottom(el) }
    // In map coordinates the bar starts at 560, so the free area ends 16 px above it.
    expect(freeBottom(area)).toBe(544)
    const card = { x: 400, y: 500, width: 200, height: 60 }
    expect(boxInView({ x: 0, y: 0, zoom: 1 }, area, card)).toBe(false)
    const framed = frameViewport(zoomLimits(card, area), area, { box: card, padding: 0.25, maxZoom: 1 })
    expect(boxInView(framed, area, card)).toBe(true)
  })
})

describe('where a message sits on the map', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  /** A map that ends at 600 in a window that ends there too, with a tool bar at these places. */
  function scene(mapWidth: number, bar: { left: number; top: number; width: number }) {
    window.innerHeight = 600
    document.body.innerHTML = '<div id="map"><div role="toolbar"></div></div>'
    const el = document.getElementById('map')!
    el.getBoundingClientRect = () => rect(0, 0, mapWidth, 600)
    el.firstElementChild!.getBoundingClientRect = () => rect(bar.left, bar.top, bar.width, 38)
    return el
  }

  it('is the bottom right corner while the tool bar does not reach into it', () => {
    expect(toastPlace(scene(1000, { left: 430, top: 550, width: 140 }))).toBe(12)
  })

  it('is above a tool bar that reaches into the corner, also one a row up, which a tall message would cover', () => {
    expect(toastPlace(scene(660, { left: 260, top: 550, width: 140 }))).toBe(600 - 550 + 8)
    expect(toastPlace(scene(660, { left: 260, top: 506, width: 140 }))).toBe(600 - 506 + 8)
  })

  it('keeps more room over a walkthrough bar, which wears a chip on its top edge', () => {
    const el = scene(800, { left: 330, top: 550, width: 140 })
    el.insertAdjacentHTML('afterend', '<section data-covers-map></section>')
    const bar = el.nextElementSibling as HTMLElement
    bar.getBoundingClientRect = () => rect(100, 420, 560, 114)
    Object.defineProperty(bar, 'offsetParent', { value: document.body })
    Object.defineProperty(bar, 'offsetTop', { value: 420 })
    Object.defineProperty(bar, 'offsetLeft', { value: 100 })
    document.body.getBoundingClientRect = () => rect(0, 0, 800, 600)
    expect(toastPlace(el)).toBe(600 - 420 + 16)
  })
})

describe('a drawer over the right of the map', () => {
  const covered = { width: 1006, height: 718, top: 0, right: 360 }
  const view = { x: 0, y: 0, zoom: 1 }

  it('takes the covered width off the free width, and none without a drawer', () => {
    expect(freeWidth(covered)).toBe(646)
    expect(freeWidth({ width: 1006, height: 718 })).toBe(1006)
  })

  it('moves a card under the drawer to the left of it, and leaves a card in the free area', () => {
    const under = viewportFor(view, covered, { x: 820, y: 300, width: 160, height: 80 })
    expect(under?.x).toBe(646 - SELECT_ROOM - 980)
    expect(viewportFor(view, covered, { x: 100, y: 300, width: 160, height: 80 })).toBeUndefined()
  })

  it('lets the zoom go as low as a fit left of the drawer', () => {
    const content = { x: 0, y: 0, width: 1500, height: 600 }
    // The board fits by its width, so the lowest zoom is the one that fits it into the free width.
    expect(zoomLimits(content, { ...covered, right: 0 }).minZoom).toBeCloseTo((1006 - 64) / 1500, 6)
    expect(zoomLimits(content, covered).minZoom).toBeCloseTo((646 - 64) / 1500, 6)
  })

  it('keeps a view whose right edge of the content stands clear of the drawer', () => {
    const limits = zoomLimits({ x: 0, y: 0, width: 1500, height: 600 }, covered)
    const clear = { x: 646 - 1500, y: 60, zoom: 1 }
    expect(clampViewport(clear, limits, covered)).toEqual(clear)
  })

  it('does not count a box under the drawer as in view', () => {
    expect(boxInView(view, covered, { x: 820, y: 300, width: 160, height: 80 })).toBe(false)
    expect(boxInView(view, covered, { x: 100, y: 300, width: 160, height: 80 })).toBe(true)
  })

  it('gives the uncovered rectangle: below the notices, above the bottom room, and left of the drawer', () => {
    expect(uncoveredArea({ ...covered, top: 40, bottom: 94 })).toEqual({ x: 0, y: 40, width: 646, height: 718 - 40 - 94 })
    expect(uncoveredArea({ width: 1006, height: 718, top: 0, bottom: 94 })).toEqual({ x: 0, y: 0, width: 1006, height: 624 })
  })

  it('zooms a step around the middle of the uncovered rectangle, which stays where it is', () => {
    const area = { ...covered, top: 40, bottom: 94 }
    const middle = uncoveredMiddle(area)
    expect(middle).toEqual({ x: 646 / 2, y: 40 + (718 - 40 - 94) / 2 })
    const before = { x: -120, y: 30, zoom: 0.5 }
    for (const zoom of [0.67, 1, 2, 0.25]) {
      const after = zoomAround(before, zoom, middle)
      // The board point under the middle is the same before and after.
      expect((middle.x - after.x) / after.zoom).toBeCloseTo((middle.x - before.x) / before.zoom, 6)
      expect((middle.y - after.y) / after.zoom).toBeCloseTo((middle.y - before.y) / before.zoom, 6)
    }
    // With no drawer open, the middle is the middle of the room above the bottom controls.
    expect(uncoveredMiddle({ width: 1006, height: 718, top: 0, bottom: 94 })).toEqual({ x: 503, y: 312 })
  })

  describe('shifting a span clear of the drawer', () => {
    const free = { x: 0, y: 40, width: 646, height: 500 }
    it('leaves a span that is in the free width where it is', () => {
      expect(shiftBesideDrawer({ left: 100, right: 646 }, free)).toBe(0)
      expect(shiftBesideDrawer({ left: -30, right: 200 }, free)).toBe(0)
    })
    it('pans left just far enough to leave the fit margin before the drawer', () => {
      expect(shiftBesideDrawer({ left: 560, right: 700 }, free)).toBe(-(700 - (646 - 32)))
    })
    it('never pans the near end of a span that is wider than the room past the margin', () => {
      expect(shiftBesideDrawer({ left: 300, right: 1200 }, free)).toBe(-(300 - 32))
      expect(shiftBesideDrawer({ left: 20, right: 1200 }, free)).toBe(0)
    })
    it('clears the whole span, the label with its two end cards, when it fits the free width with the margin at both sides', () => {
      // The label alone is clear, but the far end card reaches 760: the whole span, 510 wide, is moved to end 32px before the drawer.
      expect(shiftBesideDrawer({ left: 400, right: 500 }, free, { left: 250, right: 760 })).toBe(-(760 - (646 - 32)))
    })
    it('clears only the label when the end cards are too far apart to fit the free width with the margin', () => {
      // 700 is wider than the 582 that is left past the margins, so the end cards stay where they are.
      expect(shiftBesideDrawer({ left: 400, right: 500 }, free, { left: 100, right: 800 })).toBe(0)
      expect(shiftBesideDrawer({ left: 560, right: 700 }, free, { left: 100, right: 800 })).toBe(-(700 - (646 - 32)))
    })
    it('leaves a whole span that is clear of the drawer where it is', () => {
      expect(shiftBesideDrawer({ left: 400, right: 500 }, free, { left: 100, right: 600 })).toBe(0)
    })
  })

  // Fit board, a whole-board step, and the frame of a board that fits at 100 percent: the whole board, centered left of the drawer.
  for (const [name, content] of [
    ['a board wider than the map', { x: 0, y: 0, width: 1500, height: 600 }],
    ['a board taller than the map', { x: 0, y: 0, width: 600, height: 1500 }],
    ['a small board', { x: 200, y: 100, width: 300, height: 200 }],
  ] as const) {
    it(`fits ${name} whole into the free width, centered in it`, () => {
      const area = { ...covered, bottom: 94 }
      const fitted = frameViewport(zoomLimits(content, area), area)
      expect(boxInView(fitted, area, content)).toBe(true)
      const left = content.x * fitted.zoom + fitted.x
      const right = (content.x + content.width) * fitted.zoom + fitted.x
      expect(left).toBeCloseTo(646 - right, 6)
    })
  }

  it('frames a selection left of the drawer, as Zoom to selection does', () => {
    const area = { ...covered, bottom: 94 }
    const content = { x: 0, y: 0, width: 1500, height: 600 }
    const card = { x: 1300, y: 300, width: 200, height: 80 }
    const framed = frameViewport(zoomLimits(content, area), area, { box: card, padding: 0.25, maxZoom: 1 })
    expect(framed.zoom).toBe(1)
    expect(boxInView(framed, area, card)).toBe(true)
    expect((card.x + card.width / 2) * framed.zoom + framed.x).toBeCloseTo(646 / 2, 6)
  })
})

describe('the middle of the whole board', () => {
  // A window of 1907x877 has a map about this size. A fit keeps 104px under it for the tool bars (58) and the toast slot (46).
  const plain = { width: 1500, height: 830, top: 0, bottom: 104, under: 0, floor: 76 }
  // Tall enough that the height decides the zoom.
  const tall = { x: 0, y: 0, width: 800, height: 1400 }
  const gaps = (map: typeof plain, content = tall) => {
    const view = frameViewport(zoomLimits(content, map), map)
    const top = content.y * view.zoom + view.y
    return { zoom: view.zoom, top, bottom: map.height - top - content.height * view.zoom }
  }

  it('gives a board that fits by its height the same room above and below, at the zoom it had', () => {
    const { zoom, top, bottom } = gaps(plain)
    expect(zoom).toBeCloseTo((830 - 104 - 64) / 1400, 6)
    expect(top).toBeCloseTo(84, 6)
    expect(bottom).toBeCloseTo(84, 6)
  })

  it('does the same for a board that fits by its width', () => {
    const { top, bottom } = gaps(plain, { x: 0, y: 0, width: 3000, height: 600 })
    expect(top).toBeCloseTo(bottom, 6)
  })

  it('is that of the room that a notice and the walkthrough bar leave', () => {
    // Short enough to stay in the near view in the smaller room.
    const content = { ...tall, height: 1000 }
    const notice = gaps({ ...plain, top: 60 }, content)
    expect(notice.top - 60).toBeCloseTo(notice.bottom, 6)
    const bar = gaps({ ...plain, bottom: 240, under: 240, floor: 240 }, content)
    expect(bar.top).toBeCloseTo(bar.bottom - 240, 6)
  })

  it('never takes the board onto a tool bar that is lifted', () => {
    const { zoom, top, bottom } = gaps({ ...plain, bottom: 148, floor: 120 })
    expect(zoom).toBeCloseTo((830 - 148 - 64) / 1400, 6)
    expect(bottom).toBeCloseTo(120, 6)
    expect(top).toBeCloseTo(92, 6)
  })

  it('leaves the frame of a part of the board in the middle of the uncovered area', () => {
    const view = frameViewport(zoomLimits(tall, plain), plain, { box: tall })
    expect(tall.y * view.zoom + view.y).toBeCloseTo((830 - 104 - 1400 * view.zoom) / 2, 6)
  })

  it('counts a box in the lowest row of a fitted board as in view', () => {
    const view = frameViewport(zoomLimits(tall, plain), plain)
    expect(boxInView(view, plain, { x: 0, y: 1300, width: 200, height: 100 })).toBe(true)
    expect(viewportFor({ x: 0, y: 0, zoom: 1 }, plain, { x: 300, y: 830 - 76 - 100 - SELECT_ROOM, width: 200, height: 100 })).toBeUndefined()
    // Down to the lowest line, a few pixels in.
    const seen = visibleBox(view, plain)
    expect((seen.y + seen.height) * view.zoom + view.y).toBeCloseTo(830 - 76 - 8, 6)
  })

  it('is what zoom in and zoom out keep still', () => {
    expect(uncoveredMiddle(plain)).toEqual({ x: 750, y: 415 })
    expect(uncoveredMiddle({ ...plain, top: 60 })).toEqual({ x: 750, y: 445 })
  })
})

describe('boardFitZoom', () => {
  // The map is 1000 by 700 with 48px at the bottom. A notice takes 200px at the top, and the drawer covers 360 at the right.
  const squeezed = { x: 0, y: 0, width: 1000, height: 1000 }
  const notice = { width: 1000, height: 700, top: 200 }
  const drawerOpen = { width: 1006, height: 718, right: 360 }

  it('fits as before when nothing covers the map', () => {
    // 936 / 2150 is under the far-view zoom, and a plain window keeps it.
    const small = { x: 0, y: 0, width: 2150, height: 500 }
    expect(boardFitZoom(small, { width: 1000, height: 700 })).toBeCloseTo((1000 - 64) / 2150, 6)
  })

  it('keeps a fit that is in the near view already', () => {
    const board = { x: 0, y: 0, width: 1000, height: 600 }
    expect(boardFitZoom(board, notice)).toBeCloseTo((700 - 200 - 48 - 64) / 600, 6)
  })

  it('holds at the far-view zoom when a notice squeezes a board that fits an open map', () => {
    expect(boardFitZoom(squeezed, notice)).toBe(FAR_ENTER)
  })

  it('holds at the far-view zoom beside the open drawer when the board fits the uncovered width with 4px at its sides', () => {
    const board = { x: 0, y: 0, width: 1400, height: 400 }
    expect(boardFitZoom(board, drawerOpen)).toBe(FAR_ENTER)
    expect(zoomLimits(board, drawerOpen).minZoom).toBe(FAR_ENTER)
  })

  it('gives way when the board needs more than the 4px at its sides', () => {
    // Beside the drawer, 638px of width are left for 1450px of board: 0.44 with 4px at the sides.
    const tooWide = { x: 0, y: 0, width: 1450, height: 400 }
    expect(boardFitZoom(tooWide, drawerOpen)).toBeCloseTo((646 - 64) / 1450, 6)
  })

  it('gives way when the board does not fit the near view of an open map either', () => {
    const huge = { x: 0, y: 0, width: 3000, height: 500 }
    expect(boardFitZoom(huge, drawerOpen)).toBeCloseTo((646 - 64) / 3000, 6)
  })

  it('has no floor while the map is in the far view already', () => {
    expect(boardFitZoom(squeezed, notice, FAR_EXIT)).toBeCloseTo((700 - 200 - 48 - 64) / 1000, 6)
  })

  it('gives way under the walkthrough bar along the top as under one along the bottom, which is no notice', () => {
    const top = { width: 1000, height: 700, top: 200, overlayTop: 200 }
    expect(boardFitZoom(squeezed, top)).toBeCloseTo((700 - 200 - 48 - 64) / 1000, 6)
  })

  it('gives way when the height does not fit the near view', () => {
    const tall = { x: 0, y: 0, width: 1400, height: 1500 }
    expect(boardFitZoom(tall, drawerOpen)).toBeCloseTo((718 - 48 - 64) / 1500, 6)
  })

  // Thirteen parts at 1024x768: a board of 1335 by 1216 in a map of 1006 by 718. The drawer covers 320 at the right and lifts
  // the tool bar above the zoom bar, so the room at the bottom goes from 104 to 148.
  const thirteen = { x: 0, y: 0, width: 1335, height: 1216 }
  const lifted = { width: 1006, height: 718, right: 320, bottom: 148 }

  it('asks whether the board fits the map with no drawer in the room the closed drawer left at the bottom', () => {
    // With no drawer the board fits at (718 - 104 - 64) / 1216 = 0.452, and beside the drawer 547px of its height fit the 570 left.
    expect(boardFitZoom(thirteen, { ...lifted, bottomOpen: 104 })).toBe(FAR_ENTER)
    expect(zoomLimits(thirteen, { ...lifted, bottomOpen: 104 }).minZoom).toBe(FAR_ENTER)
    // Without that room the map with no drawer seems to fit the board at 0.416 only.
    expect(boardFitZoom(thirteen, lifted)).toBeCloseTo((718 - 148 - 64) / 1216, 6)
  })

  it('gives way beside the drawer and under a notice together, where 512px of height are left for 547', () => {
    expect(boardFitZoom(thirteen, { ...lifted, top: 58, bottomOpen: 104 })).toBeCloseTo((718 - 58 - 148 - 64) / 1216, 6)
  })

  it('gives way beside the drawer when the board is 36px wider than the uncovered width', () => {
    // Sixteen parts: 1604 wide is 722px at the far-view zoom, and 686 are left.
    const sixteen = { x: 0, y: 0, width: 1604, height: 1184 }
    expect(boardFitZoom(sixteen, { ...lifted, bottomOpen: 104 })).toBeCloseTo((686 - 64) / 1604, 6)
  })
})

describe('a notice over the map', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })
  const notice = { left: 300, top: 12, right: 700, bottom: 72 }
  const at = (left: number, top: number, width: number, height: number) => ({ left, top, right: left + width, bottom: top + height })

  it('covers a box that it overlaps by more than a pixel, in both directions', () => {
    expect(covers(notice, [at(320, 60, 100, 100)])).toBe(true)
    expect(covers(notice, [at(320, 71, 100, 100)])).toBe(false)
    expect(covers(notice, [at(699, 20, 100, 30)])).toBe(false)
    expect(covers(notice, [at(320, 80, 100, 100), at(10, 10, 20, 20)])).toBe(false)
    expect(covers(notice, [])).toBe(false)
  })

  /** A map with a revision banner, a card under it or below it, and a group name and a group fill. */
  function scene(banner: string | undefined, card: { top: number }) {
    document.body.innerHTML = `<div data-notices="">${banner ? `<section data-notice="${banner}"></section>` : ''}</div>
      <div id="map"><div class="react-flow__node react-flow__node-group-area"></div><div class="react-flow__node" id="card"><span data-revision="new"></span></div><div data-group-name=""></div></div>`
    const at = (el: Element | null, r: DOMRect) => {
      if (el) el.getBoundingClientRect = () => r
    }
    at(document.querySelector('[data-notice]'), rect(300, 12, 400, 60))
    // The fill of a group lies under the banner and does not count.
    at(document.querySelector('.react-flow__node-group-area'), rect(0, 0, 1000, 700))
    at(document.querySelector('#card'), rect(320, card.top, 200, 80))
    at(document.querySelector('[data-revision]'), rect(320, card.top, 0, 0))
    at(document.querySelector('[data-group-name]'), rect(0, 300, 80, 20))
    return document.getElementById('map')!
  }

  it('is a cover when the revision banner lies over a card, and not over a group fill alone', () => {
    expect(bannerCover(scene('revision', { top: 40 }))).toBe(true)
    expect(bannerCover(scene('revision', { top: 100 }))).toBe(false)
  })

  it('is no cover for a notice that is not the revision banner, or for no notice', () => {
    expect(bannerCover(scene('', { top: 40 }))).toBe(false)
    expect(bannerCover(scene(undefined, { top: 40 }))).toBe(false)
  })

  it('is a cover when the banner lies over a group name', () => {
    const map = scene('revision', { top: 300 })
    document.querySelector('[data-group-name]')!.getBoundingClientRect = () => rect(320, 50, 80, 20)
    expect(bannerCover(map)).toBe(true)
  })
})
