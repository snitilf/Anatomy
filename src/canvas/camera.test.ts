import { afterEach, describe, expect, it } from 'vitest'
import {
  backInLimits,
  bannerCover,
  covers,
  boxInView,
  contentBounds,
  coveredBottom,
  fitBounds,
  freeBottom,
  freeWidth,
  LEGIBLE_ZOOM,
  MAX_ZOOM,
  partsOffScreen,
  revealFrame,
  SELECT_ROOM,
  stepFrame,
  stepZoom,
  uncoveredMiddle,
  shiftBesideDrawer,
  zoomAround,
  viewportFor,
  viewportShowing,
  visibleBox,
  zoomLimits,
} from './camera'
import { FAR_ENTER, FAR_EXIT } from './far'
import { boardFitZoom, clampViewport, FIT_ROOM, frameViewport, uncoveredArea } from './framing'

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

  it('pans no further than FIT_ROOM screen pixels past the content, which is FIT_ROOM over the zoom in board units', () => {
    for (const zoom of [1, 2, 0.8]) {
      const { extent } = zoomLimits(board, { ...map, zoom })
      expect(extent[0][0]).toBeCloseTo(-FIT_ROOM / zoom, 6)
      expect(extent[0][1]).toBeCloseTo(-FIT_ROOM / zoom, 6)
      expect(extent[1][0]).toBeCloseTo(2000 + FIT_ROOM / zoom, 6)
      expect(extent[1][1]).toBeCloseTo(1000 + FIT_ROOM / zoom, 6)
    }
    // With no zoom given, the lowest zoom, the fit, counts.
    const fit = zoomLimits(board, map)
    expect(fit.extent[0][0]).toBeCloseTo(-FIT_ROOM / fit.minZoom, 6)
  })

  it('leaves a fitted view nothing to pan: the extent is no larger than the map on the long axis of the fit', () => {
    const fit = zoomLimits(board, map)
    const [[x0, y0], [x1, y1]] = fit.extent
    const free = uncoveredArea(map)
    expect((x1 - x0) * fit.minZoom).toBeLessThanOrEqual(map.width + 1e-6)
    expect((y1 - y0) * fit.minZoom).toBeLessThanOrEqual(free.height + 1e-6)
    const view = clampViewport({ x: 300, y: -200, zoom: fit.minZoom }, fit, { ...map, bottom: 48 })
    const other = clampViewport({ x: 0, y: 0, zoom: fit.minZoom }, fit, { ...map, bottom: 48 })
    expect(other.x).toBeCloseTo(view.x, 6)
    expect(other.y).toBeCloseTo(view.y, 6)
  })

  it('keeps a walkthrough its wider reach', () => {
    const calm = zoomLimits(board, { ...map, zoom: 1 })
    const walking = zoomLimits(board, { ...map, zoom: 1, playing: true })
    expect(walking.extent[0][0]).toBeLessThan(calm.extent[0][0])
    expect(walking.extent[1][0]).toBeGreaterThan(calm.extent[1][0])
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
})

describe('far-view routes in the fit', () => {
  const cards = [{ x: 0, y: 0, width: 800, height: 600 }]
  const route = { x: 780, y: -40, width: 500, height: 700 }

  it('counts the routes of the far view in the content', () => {
    expect(contentBounds(cards, [], [], [route])).toEqual({ x: 0, y: -40, width: 1280, height: 700 })
  })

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

describe('clampViewport', () => {
  const limits = zoomLimits(board, map)

  it('keeps the zoom between the limits', () => {
    expect(clampViewport({ x: 0, y: 0, zoom: 0.01 }, limits, map).zoom).toBeCloseTo(limits.minZoom, 6)
    expect(clampViewport({ x: 0, y: 0, zoom: 9 }, limits, map).zoom).toBe(MAX_ZOOM)
  })

  it('pulls a view that left the content back to the edge of the margin', () => {
    // At 100% the view is 1000 wide. Panned far to the right of the content, it stops with the content FIT_ROOM inside the edge of the map.
    const at1 = zoomLimits(board, { ...map, zoom: 1 })
    const v = clampViewport({ x: -5000, y: 0, zoom: 1 }, at1, map)
    expect(-v.x + map.width).toBeCloseTo(2000 + FIT_ROOM, 6)
    const w = clampViewport({ x: 5000, y: 0, zoom: 1 }, at1, map)
    expect(-w.x).toBeCloseTo(-FIT_ROOM, 6)
    // Zoomed in to 200%, the same room on screen is half as many board units.
    const at2 = zoomLimits(board, { ...map, zoom: 2 })
    expect(clampViewport({ x: 5000, y: 0, zoom: 2 }, at2, map).x).toBeCloseTo(FIT_ROOM, 6)
    expect(clampViewport({ x: -9000, y: 0, zoom: 2 }, at2, map).x).toBeCloseTo(map.width - (2000 * 2 + FIT_ROOM), 6)
  })

  it('centers content on an axis where it and its margin are smaller than the map', () => {
    // 200 wide plus the margins is narrower than the map, so it is centered across. Down, the margins reach past it.
    const small = zoomLimits({ x: 0, y: 0, width: 200, height: 100 }, map)
    const v = clampViewport({ x: 900, y: -400, zoom: 1 }, small, map)
    expect(v.x).toBeCloseTo((map.width - 200) / 2, 6)
    expect(v.y).toBeGreaterThan(0)
    expect(v.y + 100).toBeLessThan(map.height)
  })

  it('leaves a view inside the limits alone', () => {
    expect(clampViewport({ x: -100, y: -50, zoom: 1 }, limits, map)).toEqual({ x: -100, y: -50, zoom: 1 })
  })
})

describe('backInLimits', () => {
  it('leaves a view that still shows the whole content where it is', () => {
    const limits = zoomLimits({ x: 0, y: 0, width: 600, height: 400 }, map)
    expect(backInLimits({ x: 100, y: 50, zoom: 1 }, limits, map)).toBeUndefined()
  })

  it('pulls a view that left the content back inside the limits', () => {
    const limits = zoomLimits(board, map)
    expect(backInLimits({ x: 5000, y: 0, zoom: 1 }, limits, map)).toEqual(clampViewport({ x: 5000, y: 0, zoom: 1 }, limits, map))
  })

  it('does not slide the map sideways when a drop pushes the content past the top', () => {
    // Narrow content, centered across by the limits, with a group pushed up past the top of the map. Across, the view
    // still shows all of it, and down the view is inside the limits, so nothing moves.
    const limits = zoomLimits({ x: 0, y: -400, width: 600, height: 2000 }, map)
    const now = { x: 100, y: 32, zoom: 0.5 }
    expect(clampViewport(now, limits, map).x).not.toBeCloseTo(now.x, 0)
    expect(backInLimits(now, limits, map)).toBeUndefined()
  })
})

describe('framing', () => {
  it('opens every board fitted whole, centered in the map', () => {
    const roomy = { x: 0, y: 0, width: 900, height: 500 }
    const fit = frameViewport(zoomLimits(roomy, map), { ...map, top: 0 }, { readable: true })
    expect(fit.zoom).toBe(1)
    const big = frameViewport(zoomLimits(board, map), { ...map, top: 0 }, { readable: true })
    expect(big.zoom).toBeCloseTo(zoomLimits(board, map).fitZoom, 6)
    // The whole board fits inside the map area: left edge >= 0 and right edge <= map.width.
    expect(board.x * big.zoom + big.x).toBeGreaterThanOrEqual(0)
    expect((board.x + board.width) * big.zoom + big.x).toBeLessThanOrEqual(map.width)
  })

  it('fits a board in the Overview by its width and starts it at the left edge, whatever its height', () => {
    const flush = { ...map, top: 0, flush: true }
    for (const shape of [
      { x: 30, y: 10, width: 900, height: 500 },
      { x: -40, y: 0, width: 300, height: 1200 },
      { x: 5, y: 5, width: 4000, height: 300 },
    ]) {
      const view = frameViewport(zoomLimits(shape, flush), flush, { readable: true })
      expect(shape.x * view.zoom + view.x).toBeCloseTo(0, 6)
      expect((shape.x + shape.width) * view.zoom + view.x).toBeLessThanOrEqual(map.width)
      expect(view.zoom).toBeCloseTo(Math.min(1, map.width / shape.width), 2)
    }
  })
})

describe('opening a board with many parts', () => {
  it('fits the whole of it, however small that makes the text', () => {
    const view = frameViewport(zoomLimits(board, map), { ...map, top: 0 }, { readable: true })
    expect(view.zoom).toBeLessThan(0.5)
    expect(view.zoom).toBeCloseTo(zoomLimits(board, map).fitZoom, 6)
  })

  it('frames the box it is given, not a far mark in the limits', () => {
    const parts = { x: 0, y: 0, width: 2000, height: 1000 }
    const far = contentBounds([parts], [], [{ kind: 'ellipse', x: -9000, y: 0, width: 100, height: 100 } as never])
    const view = frameViewport(zoomLimits(far, map), { ...map, top: 0 }, { readable: true, box: parts })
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

  it('says a box that touches an edge of the map is out of view', () => {
    expect(boxInView(view, area, { x: -1, y: 100, width: 200, height: 100 })).toBe(false)
    expect(boxInView(view, area, { x: 900, y: 100, width: 101, height: 100 })).toBe(false)
  })

  it('says a box under the notices or the bottom controls is out of view, even inside the map', () => {
    expect(boxInView(view, area, { x: 20, y: 30, width: 200, height: 100 })).toBe(false)
    expect(boxInView(view, area, { x: 20, y: 650, width: 200, height: 100 })).toBe(false)
  })

  it('says a box only partly inside is out of view', () => {
    expect(boxInView(view, area, { x: 950, y: 100, width: 200, height: 100 })).toBe(false)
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

  // A smaller map, with the same notices and bottom controls.
  const map800 = { width: 800, height: 600, top: 40, bottom: 60 }
  it('holds a box that shows whole in the free part of the map', () => {
    expect(boxInView({ x: 0, y: 0, zoom: 1 }, map800, { x: 100, y: 100, width: 200, height: 100 })).toBe(true)
    // Zoomed and panned: the same box at twice the size, moved.
    expect(boxInView({ x: -100, y: -100, zoom: 2 }, map800, { x: 100, y: 100, width: 200, height: 100 })).toBe(true)
  })

  it('does not hold a box with any of it past an edge, under the notices, or under the bottom controls', () => {
    expect(boxInView({ x: 0, y: 0, zoom: 1 }, map800, { x: 700, y: 100, width: 200, height: 100 })).toBe(false)
    expect(boxInView({ x: 0, y: 0, zoom: 1 }, map800, { x: 100, y: 10, width: 200, height: 100 })).toBe(false)
    expect(boxInView({ x: 0, y: 0, zoom: 1 }, map800, { x: 100, y: 480, width: 200, height: 100 })).toBe(false)
    expect(boxInView({ x: -2000, y: 0, zoom: 1 }, map800, { x: 100, y: 100, width: 200, height: 100 })).toBe(false)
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

  it('widens the pan extent at the right by the covered width, and lets the zoom go as low as a fit left of the drawer', () => {
    const content = { x: 0, y: 0, width: 1500, height: 600 }
    const open = zoomLimits(content, covered)
    const shut = zoomLimits(content, { ...covered, right: 0 })
    // The board fits by its width, so the lowest zoom is the one that fits it into the free width.
    expect(shut.minZoom).toBeCloseTo((1006 - 64) / 1500, 6)
    expect(open.minZoom).toBeCloseTo((646 - 64) / 1500, 6)
    // The room on screen is FIT_ROOM on every side, and the drawer's width comes on at the right.
    expect(open.extent[0][0]).toBeCloseTo(-FIT_ROOM / open.minZoom, 6)
    expect(shut.extent[0][0]).toBeCloseTo(-FIT_ROOM / shut.minZoom, 6)
    expect(open.extent[1][0]).toBeCloseTo(1500 + (FIT_ROOM + 360) / open.minZoom, 6)
    expect(shut.extent[1][0]).toBeCloseTo(1500 + FIT_ROOM / shut.minZoom, 6)
    expect(open.extent[1][1]).toBeCloseTo(600 + FIT_ROOM / open.minZoom, 6)
  })

  it('reaches as far into the drawer as it is wide at the zoom of the view, so a zoomed in board cannot leave the map', () => {
    const content = { x: 0, y: 0, width: 1500, height: 600 }
    const low = zoomLimits(content, covered)
    const zoomed = zoomLimits(content, { ...covered, zoom: low.minZoom * 3 })
    expect(zoomed.extent[1][0]).toBeCloseTo(1500 + (FIT_ROOM + 360) / (low.minZoom * 3), 6)
    // Below the lowest zoom, the lowest zoom counts.
    expect(zoomLimits(content, { ...covered, zoom: low.minZoom / 2 }).extent).toEqual(low.extent)
  })

  it('keeps a view whose right edge of the content stands clear of the drawer, with the same extent React Flow gets', () => {
    const limits = zoomLimits({ x: 0, y: 0, width: 1500, height: 600 }, covered)
    // Zoomed in far enough that the content is wider than the free width, and shorter than the map, so it is centered down and only the right edge is in question.
    const zoom = 0.94
    expect(zoom).toBeGreaterThan(limits.minZoom)
    const clear = { x: 646 - 1500 * zoom, y: (covered.height - 600 * zoom) / 2, zoom }
    expect(clampViewport(clear, limits, covered)).toEqual(clear)
    // The extent alone says how far the view may go: past it, the view is pulled back to it.
    const past = { ...clear, x: clear.x - 3000 * zoom }
    expect(clampViewport(past, limits, covered).x).toBeGreaterThan(past.x)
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
