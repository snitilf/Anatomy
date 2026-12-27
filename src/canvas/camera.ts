import type { CoordinateExtent, ReactFlowInstance, Viewport } from '@xyflow/react'
import type { Board } from '../board/schema'
import { groupAreas } from '../layout/cards'
import { union, type Point, type Rect } from '../layout/geometry'
import { EASE_OUT } from '../app/curves'
import type { Mark } from '../layer/model'
import { isLoneDot, markBounds } from '../whiteboard/geometry'
import { FAR_ENTER, FAR_EXIT } from './far'
import {
  boardFitZoom,
  boardTop,
  clampViewport,
  CORNER_ROOM,
  FIT_ROOM,
  frameViewport,
  FIT_MAX_ZOOM,
  LEAST_ROOM,
  uncoveredArea,
  viewRange,
  type Frame,
  type Limits,
  type MapArea,
  type Size,
  type ViewRange,
} from './framing'

// The map reads these with the rest of the camera. They sit apart because the first script needs them and the rest of this file loads with the map.
export { clampViewport, frameViewport, type Frame, type Limits, type MapArea }

/** The closest the map can zoom in. */
export const MAX_ZOOM = 2
/** The zoom steps of the zoom buttons and keys. */
export const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2] as const

/** Everything on the map, as one box: cards, group areas, and drawings. A lone dot takes no room in it. */
export function contentBounds(cards: readonly Rect[], groups: readonly Rect[] = [], marks: readonly Mark[] = []): Rect | undefined {
  return union([...cards, ...groups, ...marks.filter((m) => !isLoneDot(m, marks)).map(markBounds)])
}

/**
 * What can hold the map as it is dragged (`dragLimits`): groups, cards with no group, the ghosts of removed parts, and drawings.
 * A card in a group does not count for itself: whole, it can be a strip of a few pixels at the edge of the map.
 */
export function holdingParts(board: Board, cards: Readonly<Record<string, Rect>>, ghosts: readonly Rect[] = [], marks: readonly Mark[] = []): Rect[] {
  const groups = groupAreas(board, cards)
  const alone = board.components.flatMap(({ id, group }) => (cards[id] && !(group && groups[group]) ? [cards[id]] : []))
  return [...Object.values(groups), ...alone, ...ghosts, ...marks.map(markBounds)]
}

/** The smallest zoom of a walkthrough step: cards still show their names there, whatever view the map was in before. */
const STEP_MIN_ZOOM = FAR_EXIT
/** The room a step keeps at least between its parts and the edges of the free area. */
const STEP_ROOM = 8
const fitsStep = (box: Rect, area: Size) => box.width * STEP_MIN_ZOOM <= area.width - STEP_ROOM * 2 && box.height * STEP_MIN_ZOOM <= area.height - STEP_ROOM * 2

/**
 * How a walkthrough step frames its parts: all of them when they fit the free area at `STEP_MIN_ZOOM`, at most 100
 * percent. Otherwise, at that zoom so the most surroundings show, the most of them that fit, and on a tie the ones the
 * step names first, where its caption starts. A part taller or wider than the area is framed alone.
 */
export function stepFrame(parts: readonly Rect[], map: MapArea): Frame | undefined {
  const area = uncoveredArea(map)
  let best: { box: Rect; count: number } | undefined
  for (const first of parts) {
    let box = first
    let count = 1
    for (const part of parts) {
      const wider = part === first ? undefined : union([box, part])
      if (wider && fitsStep(wider, area)) {
        box = wider
        count++
      }
    }
    if (!best || count > best.count) best = { box, count }
  }
  return best && { box: best.box, padding: 0.25, minZoom: STEP_MIN_ZOOM, maxZoom: best.count < parts.length ? STEP_MIN_ZOOM : FIT_MAX_ZOOM }
}

const middleOf = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

/**
 * How the map frames a part that was chosen away from it: with the parts it is joined to, the nearest first, as many as fit
 * at a size where cards show their names. A part on its own in an empty map says nothing about where it stands.
 */
export function aroundFrame(part: Rect, joined: readonly Rect[], map: MapArea): Frame {
  const area = uncoveredArea(map)
  const { x, y } = middleOf(part)
  const away = (r: Rect) => Math.hypot(middleOf(r).x - x, middleOf(r).y - y)
  let box = part
  for (const near of [...joined].sort((a, b) => away(a) - away(b))) {
    const wider = union([box, near])
    if (wider && fitsStep(wider, area)) box = wider
  }
  return { box, padding: 0.25, minZoom: STEP_MIN_ZOOM, maxZoom: FIT_MAX_ZOOM }
}

/**
 * The parts whose middle does not show: off the map, under a notice or the open drawer, or under one of the `overlays`,
 * boxes in the pixels of the map such as the walkthrough bar's. A part that is half cut off still counts as shown.
 */
export function partsOffScreen(parts: readonly Rect[], viewport: Viewport, map: MapArea, overlays: readonly Edges[] = []): Rect[] {
  return parts.filter((part) => {
    const x = (part.x + part.width / 2) * viewport.zoom + viewport.x
    const y = (part.y + part.height / 2) * viewport.zoom + viewport.y
    const shows = x >= 0 && x <= freeWidth(map) && y >= (map.top ?? 0) && y <= map.height
    return !shows || overlays.some((c) => x >= c.left && x <= c.right && y >= c.top && y <= c.bottom)
  })
}

/**
 * How the parts of a step that are off the screen come into view: the step's own view when that shows all of its parts,
 * else the missing ones, at the smallest zoom a step uses, where the step itself was framed.
 */
export function revealFrame(parts: readonly Rect[], off: readonly Rect[], map: MapArea): Frame | undefined {
  const whole = stepFrame(parts, map)
  if (whole?.maxZoom === FIT_MAX_ZOOM) return whole
  const missing = stepFrame(off, map)
  return missing && { ...missing, maxZoom: STEP_MIN_ZOOM }
}

/**
 * The box a fit frames. When the cards alone fit in the far view, the lines of the far view count too, because they route
 * around the outside of the cards. A board whose cards fit the near view is drawn there, with its own lines, so the far-view
 * routes never join its box: they would tip a board that fits just above the threshold into the far view.
 * `routes` is asked only then, so a map that fits well in the near view never solves them.
 */
export function fitBounds(base: Rect | undefined, routes: () => Rect | undefined, map: MapArea, below = FAR_ENTER): Rect | undefined {
  if (!base || !mayReachFar(base, map, below)) return base
  const lines = routes()
  return lines ? union([base, lines]) : base
}

/** The middle that the whole board stands in, left of the open drawer: where the zoom buttons and keys keep the view still. */
export function uncoveredMiddle(map: MapArea): { x: number; y: number } {
  const { x, width } = uncoveredArea(map)
  return { x: x + width / 2, y: boardTop(map, 0) }
}

/**
 * How far, in screen pixels, to pan left so a span on screen (a line or its label, as map coordinates) clears the drawer.
 * A span inside the uncovered width stays. Otherwise its far end goes `FIT_ROOM` left of the drawer, as a fit leaves room,
 * and the near end never goes closer than `FIT_ROOM` to the left edge. Never pans right.
 * `whole` is a wider span around it, the label with the cards at both ends of its line. When that fits in the uncovered
 * width with the same room, it is the span that clears the drawer, so neither end is left under it. When it does not, at a
 * zoom too close for both cards, only `span` clears.
 */
export function shiftBesideDrawer(span: { left: number; right: number }, area: Rect, whole?: { left: number; right: number }): number {
  const edge = area.x + area.width
  if (whole) {
    const all = { left: Math.min(span.left, whole.left), right: Math.max(span.right, whole.right) }
    if (all.right - all.left <= area.width - FIT_ROOM * 2 + 0.5) span = all
  }
  if (span.right <= edge + 0.5) return 0
  const shift = Math.max(edge - FIT_ROOM - span.right, area.x + FIT_ROOM - span.left)
  return Math.min(0, shift)
}

/**
 * Whether a fit of the cards alone lands in the far view, where the routes of its lines matter. A map that is already in the
 * far view stays there up to `FAR_EXIT`, so a frame of the board made then passes that threshold as `below`.
 */
export function mayReachFar(base: Rect | undefined, map: MapArea, below = FAR_ENTER): boolean {
  return base !== undefined && map.width > 0 && map.height > 0 && boardFitZoom(base, map, below) < below
}

/**
 * The zoom limits for a map of this size. Zooming out stops where the whole content fits, and never below 100% would be
 * needed for a small board, so the map never shows more than its content needs. `board` is the content without the lines of the
 * far view (`fitBounds`), when `bounds` has them.
 */
export function zoomLimits(bounds: Rect | undefined, map: MapArea, below = FAR_ENTER, board = bounds): Limits {
  const box = bounds ?? { x: 0, y: 0, width: 1, height: 1 }
  // The zoom bar and any bottom overlays take the bottom strip, so the fit leaves room for them.
  const fitZoom = map.width > 0 && map.height > 0 ? boardFitZoom(box, map, below) : 1
  return { minZoom: Math.max(0.02, Math.min(fitZoom, 1)), maxZoom: MAX_ZOOM, fitZoom, bounds: box, board: board ?? box }
}

type Span = ViewRange['x']

/** The least that a view can be away from the way between two ranges, by its sides and its ends. It is quick, and most ways are too far. */
function awayFrom(a: ViewRange, b: ViewRange, at: Point): number {
  const ends = Math.max(Math.min(a.x[0], b.x[0]) - at.x, at.x - Math.max(a.x[1], b.x[1]), Math.min(a.y[0], b.y[0]) - at.y, at.y - Math.max(a.y[1], b.y[1]))
  // Twice the middles and twice the reach to the sides, so nothing has to be halved.
  const [mx, my] = [a.x[0] + a.x[1], a.y[0] + a.y[1]]
  const [dx, dy] = [b.x[0] + b.x[1] - mx, b.y[0] + b.y[1] - my]
  const wide = Math.max(a.x[1] - a.x[0], b.x[1] - b.x[0])
  const tall = Math.max(a.y[1] - a.y[0], b.y[1] - b.y[0])
  const aside = Math.abs(dx * (2 * at.y - my) - dy * (2 * at.x - mx)) - Math.abs(dy) * wide - Math.abs(dx) * tall
  return Math.max(ends, aside / (2 * Math.hypot(dx, dy)))
}

/**
 * The pairs of parts that are further apart than the uncovered area, which only a map that is zoomed in has. A part whose
 * middle view is one of an earlier part goes along with that one: the way between two middles is then still a straight one,
 * and a map full of drawings has few pairs.
 */
function waysOf(ranges: readonly ViewRange[]): [ViewRange, ViewRange][] {
  const ends: ViewRange[] = []
  const ways: [ViewRange, ViewRange][] = []
  for (const a of ranges) {
    const [x, y] = [(a.x[0] + a.x[1]) / 2, (a.y[0] + a.y[1]) / 2]
    if (ends.some((b) => x >= b.x[0] && x <= b.x[1] && y >= b.y[0] && y <= b.y[1])) continue
    for (const b of ends) if (a.x[0] > b.x[1] || b.x[0] > a.x[1] || a.y[0] > b.y[1] || b.y[0] > a.y[1]) ways.push([a, b])
    ends.push(a)
  }
  return ways
}

/** Steps of the search along a way, enough for a thousandth of a pixel. A view that near to a way is on it. */
const WAY_STEPS = 45
const ON_WAY = 1e-3

/**
 * How far a drag moves the map at a zoom: any way, as long as `KEEP_IN_VIEW` of the board (`viewRange`), and of one of the parts on
 * it (`holdingParts`), stays in the uncovered area. The corner of the box of a board can be empty, so the box alone is not enough.
 *
 * Zoomed in, two parts can be further apart than the uncovered area. The straight way from the one to the other counts too, so
 * the map does not stick on it, though nothing shows in the middle of it.
 *
 * It gives the view in these limits that is nearest to the one asked for.
 */
export function dragLimits(parts: readonly Rect[], zoom: number, map: MapArea): (at: Point) => Point {
  const all = union(parts)
  if (!all) return (at) => at
  const board = viewRange(all, zoom, map)
  const both = (a: Span, b: Span): Span => [Math.max(a[0], b[0]), Math.min(a[1], b[1])]
  const ranges = parts.map((part) => {
    const { x, y } = viewRange(part, zoom, { ...map, playing: false })
    return { x: both(x, board.x), y: both(y, board.y) }
  })
  // Worked out when a view is outside of every range, which is rare.
  let ways: [ViewRange, ViewRange][] | undefined
  const nearest = (at: Point, x: Span, y: Span) => {
    const to = { x: Math.min(x[1], Math.max(x[0], at.x)), y: Math.min(y[1], Math.max(y[0], at.y)) }
    return { ...to, away: Math.hypot(to.x - at.x, to.y - at.y) }
  }
  const between = (a: Span, b: Span, share: number): Span => [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share]
  return (at) => {
    let best = { x: at.x, y: at.y, away: Infinity }
    for (const range of ranges) {
      const to = nearest(at, range.x, range.y)
      if (to.away < best.away) best = to
    }
    if (best.away === 0) return at
    for (const [a, b] of (ways ??= waysOf(ranges))) {
      if (awayFrom(a, b, at) >= best.away) continue
      const on = (share: number) => {
        const to = nearest(at, between(a.x, b.x, share), between(a.y, b.y, share))
        if (to.away < best.away) best = to
        return to.away
      }
      // The distance to a place on the way falls and then rises, so its least is found by thirds.
      let [from, to] = [0, 1]
      for (let k = 0; k < WAY_STEPS && best.away > ON_WAY; k++) {
        const third = (to - from) / 3
        if (on(from + third) <= on(to - third)) to -= third
        else from += third
      }
      if (best.away <= ON_WAY) return at
    }
    return { x: best.x, y: best.y }
  }
}

/** The pan extent that holds React Flow's own drag at one view, in board units, which is how React Flow takes it. */
export function dragExtent({ x, y, zoom }: Viewport, map: Size): CoordinateExtent {
  return [
    [-x / zoom, -y / zoom],
    [(map.width - x) / zoom, (map.height - y) / zoom],
  ]
}

/**
 * Where a drag takes a view, one movement of the pointer further. `wanted` is the view with the pressed point under the pointer,
 * `travel` is how far the pointer went, and `limit` is `dragLimits` at this zoom. Past a limit the map waits for the pointer. When
 * another part comes near and the limit gives way, the map does not jump to the pointer: it catches up at twice its speed. A
 * view that is outside already, such as after a drop at the edge, is not pulled in. It only goes no further.
 */
export function dragStep(now: Viewport, wanted: Point, travel: number, limit: (at: Point) => Point): Viewport {
  const step = (from: number, to: number) => from + Math.min(travel * 2, Math.max(-travel * 2, to - from))
  const to = { x: step(now.x, wanted.x), y: step(now.y, wanted.y) }
  const held = limit(to)
  const out = Math.hypot(held.x - to.x, held.y - to.y)
  if (out === 0) return { ...to, zoom: now.zoom }
  const was = limit(now)
  const back = Math.max(0, 1 - Math.hypot(was.x - now.x, was.y - now.y) / out)
  return { x: to.x + (held.x - to.x) * back, y: to.y + (held.y - to.y) * back, zoom: now.zoom }
}

/**
 * Where a view goes when the limits change under it, or `undefined` when it stays. A view that still shows the whole
 * content stays: a card dropped near the edge of a fitted map lands under the pointer, and when the hint goes from under a
 * fitted view, the view is not zoomed in. At the same zoom the view moves only when too little of the content is left on an
 * axis on which not all of it shows.
 */
export function backInLimits(now: Viewport, limits: Pick<Limits, 'minZoom' | 'maxZoom' | 'bounds' | 'board'>, map: MapArea): Viewport | undefined {
  const next = clampViewport(now, limits, map)
  const b = limits.bounds
  const showsX = b.x * now.zoom + now.x >= 0 && (b.x + b.width) * now.zoom + now.x <= map.width
  const showsY = b.y * now.zoom + now.y >= 0 && (b.y + b.height) * now.zoom + now.y <= map.height
  if (Math.abs(next.zoom - now.zoom) > 1e-4) return showsX && showsY && now.zoom <= next.zoom ? undefined : next
  const moves = (!showsX && Math.abs(next.x - now.x) > 0.5) || (!showsY && Math.abs(next.y - now.y) > 0.5)
  return moves ? next : undefined
}

/** The room at the top of the map that is covered: by notices, or by an overlay along the top, such as the walkthrough bar. */
export function coveredTop(map: HTMLElement): number {
  return Math.max(noticeRoom(map), overlayTop(map))
}

/** The room at the top of the map that notices cover. */
export function noticeRoom(map: Element): number {
  const box = map.getBoundingClientRect()
  let top = 0
  for (const el of document.querySelectorAll('[data-notices] > *')) {
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && r.bottom > box.top) top = Math.max(top, r.bottom - box.top + 8)
  }
  return top
}

/** A box on screen, in CSS pixels. */
export interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

/** The overlap that counts as covering: a notice that touches a name or a card by a pixel does not hide it. */
const COVER_SLACK = 1

/** Whether a notice lies over any of the boxes by more than a pixel, in both directions. */
export function covers(notice: Edges, boxes: readonly Edges[]): boolean {
  return boxes.some(
    (b) =>
      Math.min(notice.right, b.right) - Math.max(notice.left, b.left) > COVER_SLACK &&
      Math.min(notice.bottom, b.bottom) - Math.max(notice.top, b.top) > COVER_SLACK,
  )
}

const edgesOf = (r: DOMRect): Edges => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })

/** The bottom edge of the revision banner on screen, rounded, or 0 when there is none. */
export function revisionBannerBottom(): number {
  const r = document.querySelector('[data-notices] > [data-notice="revision"]')?.getBoundingClientRect()
  return r && r.width > 0 && r.height > 0 ? Math.round(r.bottom) : 0
}

/**
 * Whether the revision banner lies over a card (and its revision chip), a group name or a line label of the map now.
 * Lines, group fills and group borders are left out: a banner over them hides nothing the reader reads.
 */
export function bannerCover(map: HTMLElement): boolean {
  const banner = document.querySelector('[data-notices] > [data-notice="revision"]')
  if (!banner) return false
  const r = banner.getBoundingClientRect()
  if (r.width === 0 || r.height === 0) return false
  const boxes: Edges[] = []
  for (const node of map.querySelectorAll('.react-flow__node:not(.react-flow__node-group-area)')) {
    boxes.push(edgesOf(node.getBoundingClientRect()))
    for (const chip of node.querySelectorAll('[data-revision]')) boxes.push(edgesOf(chip.getBoundingClientRect()))
  }
  for (const label of map.querySelectorAll('[data-group-name], [data-label]')) {
    const l = label.getBoundingClientRect()
    if (l.width > 0 && l.height > 0 && getComputedStyle(label).visibility !== 'hidden') boxes.push(edgesOf(l))
  }
  return covers(edgesOf(r), boxes)
}

/**
 * The width that the docked sidebar is about to take from the map, while it slides in over it (`Sidebar`). A move of the
 * camera counts the map as it will be.
 */
export function comingSidebar(): number {
  return document.querySelector<HTMLElement>('main[data-sidebar-coming][data-view="map"] aside#sidebar')?.offsetWidth ?? 0
}

/** The width at the right of the map that the open sidebar drawer covers, or 0. `offsetWidth` holds still while the drawer slides. */
export function coveredRight(): number {
  return document.querySelector<HTMLElement>('main[data-drawer-open] aside[data-drawer][data-open]')?.offsetWidth ?? 0
}

/**
 * The room a fit keeps free above the bottom controls, as high as the first-run hint: one line of it and its 8 px gap.
 */
export const TOAST_ROOM = 46

/**
 * The left and top of a control of the window where it is laid out, not where it is drawn while it moves, so the room it takes
 * is the same during its movement and after it. `drawn` is its box as it is drawn.
 */
function laidOut(el: HTMLElement, drawn: DOMRect): [number, number] {
  const host = el.offsetParent
  if (!(host instanceof HTMLElement)) return [drawn.left, drawn.top]
  const box = host.getBoundingClientRect()
  return [box.left + host.clientLeft + el.offsetLeft, box.top + host.clientTop + el.offsetTop]
}

/** The room at the bottom of the map that the toolbars cover. */
function toolbarRoom(map: HTMLElement): number {
  const box = map.getBoundingClientRect()
  let bottom = CORNER_ROOM
  for (const el of map.querySelectorAll<HTMLElement>('[role="toolbar"]')) {
    if (el.closest('.react-flow__viewport')) continue
    const r = el.getBoundingClientRect()
    const [, top] = laidOut(el, r)
    if (r.width > 0 && r.height > 0 && top < box.bottom) bottom = Math.max(bottom, box.bottom - top + 8)
  }
  return bottom
}

/** Room kept between an overlay over the bottom of the map, such as the walkthrough bar, and the cards above it. */
export const OVERLAY_ROOM = 16

/**
 * Where each overlay from outside the map, such as the walkthrough bar, is laid out, in the pixels of the map, and whether
 * it stands along the top. An overlay says that it is one with `data-covers-map`.
 */
export function overlays(map: Element): (Edges & { atTop: boolean })[] {
  const box = map.getBoundingClientRect()
  // Only an overlay beside the map, where the map watches for one to come, go, or change.
  return [...(map.parentElement ?? document).querySelectorAll<HTMLElement>('[data-covers-map]')].flatMap((el) => {
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return []
    const [x, y] = laidOut(el, r)
    const [left, top] = [x - box.left, y - box.top]
    return [{ left, top, right: left + r.width, bottom: top + r.height, atTop: el.dataset.place?.startsWith('top') === true }]
  })
}

/** The room at the bottom of the map that an overlay along the bottom covers: from its top down, and `OVERLAY_ROOM` above it. */
export function overlayBottom(map: Element): number {
  const height = map.getBoundingClientRect().height
  return Math.max(0, ...overlays(map).map((o) => (!o.atTop && o.top < height ? height - o.top + OVERLAY_ROOM : 0)))
}

/** The same at the top: down to the bottom of an overlay along the top, and `OVERLAY_ROOM` below it. */
export function overlayTop(map: Element): number {
  return Math.max(0, ...overlays(map).map((o) => (o.atTop ? o.bottom + OVERLAY_ROOM : 0)))
}

/**
 * The room at the bottom of the map that floating controls (toolbars, hint, detail notice) cover, and the slot above the
 * toolbars. The slot is where the first-run hint sits, so a fit leaves the same room with the hint and without it.
 */
export function controlsBottom(map: HTMLElement): number {
  const notes = noteRoom(map)
  return Math.max(toolbarRoom(map) + TOAST_ROOM, notes && notes + 8)
}

/** From the bottom of the map to the top of the hint and the detail notice, or 0 without them. The hint keeps its room while it steps aside. */
function noteRoom(map: HTMLElement): number {
  const box = map.getBoundingClientRect()
  let room = 0
  for (const el of map.querySelectorAll('[role="note"], [data-testid="hidden-detail"]')) {
    if (el.closest('.react-flow__viewport')) continue
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && r.top < box.bottom) room = Math.max(room, box.bottom - r.top)
  }
  return room
}

/**
 * The free map in the pixels of the window, as it is at `x`: left of the open drawer, and clear of a notice or an overlay
 * only where one lies, unlike the rooms above, which take the whole width.
 */
export function freeEdges(map: HTMLElement, x: number): Edges {
  const box = map.getBoundingClientRect()
  let { top, bottom } = box
  for (const el of document.querySelectorAll('[data-notices] > *')) {
    const r = el.getBoundingClientRect()
    if (r.height > 0 && x >= r.left && x <= r.right && r.bottom > box.top) top = Math.max(top, r.bottom + 8)
  }
  for (const o of overlays(map)) {
    if (x < box.left + o.left || x > box.left + o.right) continue
    if (o.atTop) top = Math.max(top, box.top + o.bottom + OVERLAY_ROOM)
    else if (o.top < box.height) bottom = Math.min(bottom, box.top + o.top - OVERLAY_ROOM)
  }
  return { left: box.left, right: box.right - coveredRight(), top, bottom }
}

/** The room at the bottom of the map that is not free: the controls with their slot, or an overlay such as the walkthrough bar. */
export function coveredBottom(map: HTMLElement): number {
  return Math.max(controlsBottom(map), overlayBottom(map))
}

/** How much less than the toolbars and the slot above them hold: the board may stand 18px into that slot. The first-run hint covers none. */
const TOAST_CLEAR = 18

/** The rooms at the bottom of the map: for the zoom of a fit (`bottom`), and for the middle of the board (`under`, `floor`). */
export function bottomRooms(map: HTMLElement): { bottom: number; under: number; floor: number } {
  const under = overlayBottom(map)
  return { bottom: coveredBottom(map), under, floor: Math.max(toolbarRoom(map) + TOAST_CLEAR, noteRoom(map), under) }
}

/** The widest a message is (`AppToaster.module.css`), and how far in from the edges it stands. */
const MESSAGE = { width: 320, inset: 12 }

/**
 * How far up from the bottom of the window a message sits on the map. It takes the bottom right corner, left of the open
 * panel. A tool bar or a walkthrough bar that reaches into that corner lifts it above the bar, whatever its height: 8px over
 * a tool bar, and `OVERLAY_ROOM` over a walkthrough bar, whose chip of parts off the screen sits on its top edge.
 */
export function toastPlace(map: HTMLElement): number {
  const box = map.getBoundingClientRect()
  const right = box.right - coveredRight() - MESSAGE.inset
  const toolbars = [...map.querySelectorAll<HTMLElement>('[role="toolbar"]')].flatMap((el) => {
    if (el.closest('.react-flow__viewport')) return []
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 ? [{ left: r.left, right: r.right, floor: laidOut(el, r)[1] - 8 }] : []
  })
  const bars = overlays(map)
    .filter((o) => !o.atTop)
    .map((o) => ({ left: box.left + o.left, right: box.left + o.right, floor: box.top + o.top - OVERLAY_ROOM }))
  const floors = [...toolbars, ...bars].filter((bar) => bar.right + 8 > right - MESSAGE.width && bar.left < right).map((bar) => bar.floor)
  return Math.max(0, window.innerHeight - Math.min(box.bottom - MESSAGE.inset, ...floors))
}

/** The next zoom step up or down from the current zoom, within the limits. */
export function stepZoom(zoom: number, direction: 1 | -1, limits: Pick<Limits, 'minZoom' | 'maxZoom'>): number {
  const steps = [...new Set([...ZOOM_STEPS, limits.minZoom, limits.maxZoom])]
    .filter((z) => z >= limits.minZoom - 1e-6 && z <= limits.maxZoom + 1e-6)
    .sort((a, b) => a - b)
  const next = direction > 0 ? steps.find((z) => z > zoom * 1.01) : [...steps].reverse().find((z) => z < zoom / 1.01)
  return next ?? (direction > 0 ? limits.maxZoom : limits.minZoom)
}

/** The lowest line of the free part of the map: the lowest the whole board reaches. Both selection cameras stop there. */
export const freeBottom = (map: Size & { bottom?: number; floor?: number }) => map.height - (map.floor ?? map.bottom ?? 0)

/** The rightmost line of the free part of the map: left of the sidebar drawer, when it is open. */
export const freeWidth = (map: Size & { right?: number }) => map.width - (map.right ?? 0)

/**
 * The lowest line a part is placed above: `freeBottom`, kept at least `LEAST_ROOM` below the top of the free area, so a
 * short window whose notices and walkthrough bar cover almost all of the map never sends a part above the map.
 */
const placeBottom = (map: MapArea & { top: number }) => Math.max(map.top + LEAST_ROOM, freeBottom(map))

/**
 * Whether all of a box shows in the free part of the map at this viewport: inside its sides, below the notices, and above
 * the bottom controls (`freeBottom`), with half a pixel allowed for rounding. A card half cut off, or under a control, is
 * out of view. A walkthrough step and a review item whose targets already show leave the camera where it is.
 */
export function boxInView(viewport: Viewport, map: MapArea & { top: number }, box: Rect): boolean {
  const { x, y, zoom } = viewport
  const left = box.x * zoom + x
  const top = box.y * zoom + y
  const right = left + box.width * zoom
  const bottom = top + box.height * zoom
  return left >= -0.5 && right <= freeWidth(map) + 0.5 && top >= map.top - 0.5 && bottom <= freeBottom(map) + 0.5
}

/** The part of the board that shows in the free area of the map, in board units, a few pixels in from its edges. */
export function visibleBox(viewport: Viewport, map: MapArea & { top: number }): Rect {
  const { x, y, zoom } = viewport
  const edge = DROP_ROOM / 2
  return {
    x: (edge - x) / zoom,
    y: (map.top + edge - y) / zoom,
    width: (freeWidth(map) - 2 * edge) / zoom,
    height: (freeBottom(map) - map.top - 2 * edge) / zoom,
  }
}

/** The viewport after zooming to a level around a point of the map, such as its middle or the pointer. */
export function zoomAround(viewport: Viewport, zoom: number, point: { x: number; y: number }): Viewport {
  const ratio = zoom / viewport.zoom
  return { x: point.x - (point.x - viewport.x) * ratio, y: point.y - (point.y - viewport.y) * ratio, zoom }
}

/** Space kept between a card that was brought back into view and the edge of the map. */
const DROP_ROOM = 16

/**
 * A card dropped where it cannot be seen, such as under the inspector or past the edge of the map, is panned back.
 * The card's middle must be inside the free area to leave it alone. Otherwise the view moves just far enough
 * to show the whole card, and no further. Returns the new viewport, or undefined when the card is in view.
 */
export function viewportShowing(viewport: Viewport, map: Size & { top: number }, card: Rect): Viewport | undefined {
  const { x, y, zoom } = viewport
  const left = card.x * zoom + x
  const top = card.y * zoom + y
  const right = left + card.width * zoom
  const bottom = top + card.height * zoom
  const middleX = (left + right) / 2
  const middleY = (top + bottom) / 2
  if (middleX >= 0 && middleX <= map.width && middleY >= map.top && middleY <= map.height) return undefined
  const shift = (low: number, high: number, min: number, max: number) => {
    if (high - low > max - min || low < min) return min - low
    return high > max ? max - high : 0
  }
  const dx = shift(left, right, DROP_ROOM, map.width - DROP_ROOM)
  const dy = shift(top, bottom, map.top + DROP_ROOM, map.height - DROP_ROOM)
  if (dx === 0 && dy === 0) return undefined
  return { x: x + dx, y: y + dy, zoom }
}

/** Space kept between a part chosen in the sidebar or the command menu and the edge of the map. */
export const SELECT_ROOM = 80
/** A card narrower than this on screen is too small to read. */
export const LEGIBLE_WIDTH = 120
/** The zoom a part that is too small to read is shown at, at least. */
export const LEGIBLE_ZOOM = 0.8

/**
 * Where the camera goes to show a part that was chosen away from the map. The part ends at least `SELECT_ROOM` from
 * the edges of the map, never flush against one, and above the bottom controls (`freeBottom`), where the framing of a
 * step looks for it, so a step moves the camera once. When it is smaller than `LEGIBLE_WIDTH` on screen, or the screen is
 * narrow, the zoom is raised to `LEGIBLE_ZOOM` and the part is centered. Returns undefined when nothing needs to move.
 */
export function viewportFor(viewport: Viewport, map: MapArea & { top: number }, card: Rect, narrow = false): Viewport | undefined {
  const { x, y } = viewport
  const small = card.width * viewport.zoom < LEGIBLE_WIDTH
  const zoom = narrow || small ? Math.max(viewport.zoom, LEGIBLE_ZOOM) : viewport.zoom
  const lowest = placeBottom(map)
  if (zoom !== viewport.zoom) {
    const room = lowest - map.top
    return { x: freeWidth(map) / 2 - (card.x + card.width / 2) * zoom, y: map.top + room / 2 - (card.y + card.height / 2) * zoom, zoom }
  }
  const left = card.x * zoom + x
  const top = card.y * zoom + y
  const right = left + card.width * zoom
  const bottom = top + card.height * zoom
  // Too big for the room: its middle goes to the middle. Otherwise it moves just far enough.
  const shift = (low: number, high: number, min: number, max: number) => {
    if (high - low > max - min) return (min + max) / 2 - (low + high) / 2
    if (low < min) return min - low
    return high > max ? max - high : 0
  }
  const dx = shift(left, right, SELECT_ROOM, freeWidth(map) - SELECT_ROOM)
  // Where the free area is too short to keep the select room, the part goes in what there is of it.
  const high = Math.min(map.height - SELECT_ROOM, lowest)
  const dy = high >= map.top + SELECT_ROOM ? shift(top, bottom, map.top + SELECT_ROOM, high) : shift(top, bottom, map.top, lowest)
  if (dx === 0 && dy === 0) return undefined
  return { x: x + dx, y: y + dy, zoom }
}

/** The cubic ease-out: a glide that starts at speed and settles. */
export const easeOutCubic = (t: number) => 1 - (1 - t) ** 3

/** `EASE_OUT` as a function of time, for a glide that goes in step with something that CSS or the browser moves. */
export function easeOut(time: number): number {
  const [x1 = 0, y1 = 0, x2 = 0, y2 = 0] = EASE_OUT.slice(EASE_OUT.indexOf('(') + 1, -1)
    .split(',')
    .map(Number)
  const bezier = (s: number, a: number, b: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s ** 2 * (1 - s) + s ** 3
  // The curve gives time and way for the same `s`: find the `s` of this time by halving.
  let [low, high] = [0, 1]
  for (let i = 0; i < 20; i++) {
    const mid = (low + high) / 2
    if (bezier(mid, x1, x2) < time) low = mid
    else high = mid
  }
  return bezier((low + high) / 2, y1, y2)
}

/** How a glide goes. With `straight`, what is on the map moves one way all along, where the camera's own path zooms out on the way. */
export interface Path {
  ease: (time: number) => number
  straight?: boolean
}

/** Moves the camera, always inside the limits, on the camera's own curve unless a path is given. Returns where it goes. */
export function moveCamera(
  flow: ReactFlowInstance,
  viewport: Viewport,
  limits: Pick<Limits, 'minZoom' | 'maxZoom' | 'board'>,
  map: Size,
  duration = 0,
  path?: Path,
): Viewport {
  const next = clampViewport(viewport, limits, map)
  // oxlint-disable-next-line no-restricted-properties -- the one place that moves the camera, inside the limits
  void flow.setViewport(next, path ? { duration, ease: path.ease, ...(path.straight ? { interpolate: 'linear' as const } : {}) } : { duration })
  return next
}
