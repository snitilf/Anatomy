import type { CoordinateExtent, ReactFlowInstance, Viewport } from '@xyflow/react'
import type { Rect } from '../layout/geometry'
import type { Mark, Proposal } from '../layer/model'
import { FAR_ENTER } from './far'

/** The closest the map can zoom in. */
export const MAX_ZOOM = 2
/** Fitting never enlarges a small board past its real size. */
export const FIT_MAX_ZOOM = 1
/** Room around the content when it is fitted, in screen pixels. */
const FIT_ROOM = 32
/** The least room at the sides of a fitted board: a notice or the drawer squeezes the room down to this before the map leaves the near view. */
const FIT_ROOM_LEAST = 4
/** How far past the content the map can be panned, in board pixels. */
export const PAN_MARGIN = 320
/** Keeps the zoom bar off the bottom row of cards when no taller overlay is measured. */
const CORNER_ROOM = 48
/** Room between the top of the map and a framed box when a floor zoom is hit. */
const EDGE_ROOM = 24
/** The zoom steps of the zoom buttons and keys. */
export const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2] as const

export interface Size {
  width: number
  height: number
}

/** A map size with the room reserved at its top and bottom for overlays (notices, toolbars, hint). */
export interface MapArea extends Size {
  top?: number
  bottom?: number
  /** The room at the right that the sidebar drawer covers while it is open. */
  right?: number
  /** The room at the bottom with the drawer closed, while the open drawer takes more: it lifts the tool bar above the zoom bar. */
  bottomOpen?: number | undefined
  /** The zoom the view is at, which sets how far the pan extent reaches into that room. The lowest zoom when it is left out. */
  zoom?: number | undefined
}

/** How far the map can zoom and pan, worked out from what is on it and the size of the map. */
export interface Limits {
  minZoom: number
  maxZoom: number
  /** The zoom that shows all the content. */
  fitZoom: number
  extent: CoordinateExtent
  /** Everything on the map: cards, group areas, marks, proposed parts, and, when the fit lands in the far view, the lines of the far view. */
  bounds: Rect
}

export function union(rects: readonly Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const r of rects) {
    minX = Math.min(minX, r.x)
    minY = Math.min(minY, r.y)
    maxX = Math.max(maxX, r.x + r.width)
    maxY = Math.max(maxY, r.y + r.height)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** The box around one mark, in board coordinates. An arrow counts only by its free ends. */
function markBox(mark: Mark): Rect | undefined {
  switch (mark.kind) {
    case 'stroke': {
      const xs = mark.points.map((p) => p.x)
      const ys = mark.points.map((p) => p.y)
      return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }
    }
    case 'arrow': {
      const ends = [mark.from, mark.to].flatMap((e) => (e.type === 'point' ? [{ x: e.x, y: e.y, width: 0, height: 0 }] : []))
      return union(ends)
    }
    default:
      return { x: mark.x, y: mark.y, width: mark.width, height: mark.height }
  }
}

/** Everything on the map, as one box: cards, group areas, marks, proposed parts, and the routes of the far-view lines when given. */
export function contentBounds(
  cards: readonly Rect[],
  groups: readonly Rect[] = [],
  marks: readonly Mark[] = [],
  proposals: readonly Proposal[] = [],
  routes: readonly Rect[] = [],
): Rect | undefined {
  const boxes: Rect[] = [...cards, ...groups, ...routes, ...proposals.map((p) => ({ x: p.x, y: p.y, width: p.width, height: p.height }))]
  for (const m of marks) {
    const box = markBox(m)
    if (box) boxes.push(box)
  }
  return union(boxes)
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

/** The least height the camera frames in, however much of the map the notices and the bottom controls cover. */
const LEAST_ROOM = 120

/**
 * The part of the map that nothing covers, as a rectangle in map coordinates: below the notices, above the bottom controls
 * or the walkthrough bar, and left of the open sidebar drawer. Every fit and every framing fits into it (D242), and the
 * lowest zoom is the one that fits the content into it, so a fit with the drawer open is never held back by the limits.
 * It is never shorter or narrower than `LEAST_ROOM`, so a small window still frames something.
 */
export function uncoveredArea(map: MapArea): Rect {
  const top = map.top ?? 0
  const bottom = map.bottom ?? CORNER_ROOM
  return { x: 0, y: top, width: Math.max(LEAST_ROOM, map.width - (map.right ?? 0)), height: Math.max(LEAST_ROOM, map.height - top - bottom) }
}

/** The middle of the uncovered rectangle: where the zoom buttons and keys keep the view still. */
export function uncoveredMiddle(map: MapArea): { x: number; y: number } {
  const { x, y, width, height } = uncoveredArea(map)
  return { x: x + width / 2, y: y + height / 2 }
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

const fitArea = (map: MapArea): Size => {
  const { width, height } = uncoveredArea(map)
  return { width, height }
}

/**
 * Whether a fit of the cards alone lands in the far view, where the routes of its lines matter. A map that is already in the
 * far view stays there up to `FAR_EXIT`, so a frame of the board made then passes that threshold as `below`.
 */
export function mayReachFar(base: Rect | undefined, map: MapArea, below = FAR_ENTER): boolean {
  return base !== undefined && map.width > 0 && map.height > 0 && boardFitZoom(base, map, below) < below
}

/** The zoom that shows the whole box in an area, with some room around it. */
export function fitZoomFor(bounds: Rect, area: Size, room = { x: FIT_ROOM, y: FIT_ROOM }): number {
  const width = Math.max(1, area.width - room.x * 2)
  const height = Math.max(1, area.height - room.y * 2)
  return Math.min(width / Math.max(1, bounds.width), height / Math.max(1, bounds.height))
}

/**
 * The zoom of a fit of the whole board. A notice or the open drawer never takes a board out of the near view while the board
 * still fits beside them: the room around the board gives way first. So a fit that lands under `FAR_ENTER` only because of
 * what a notice and the drawer cover stays at `FAR_ENTER` while the board fits the uncovered area with `FIT_ROOM_LEAST` at
 * its sides, and nothing of the board goes under either. The top and the bottom need no room of their own there: the
 * covered strips end 8px or more clear of what covers them. A map with no notice and no drawer fits as before, and so
 * does a map that is in the far view already (`below` is `FAR_EXIT`): its fit frames the far-view lines. The map with no
 * drawer has the room at the bottom that the closed drawer left (`bottomOpen`), not the room under the tool bar it lifts.
 */
export function boardFitZoom(bounds: Rect, map: MapArea, below = FAR_ENTER): number {
  const area = fitArea(map)
  const roomy = fitZoomFor(bounds, area)
  if (roomy >= FAR_ENTER || below > FAR_ENTER) return roomy
  const open = fitZoomFor(bounds, fitArea({ ...map, top: 0, right: 0, ...(map.bottomOpen === undefined ? {} : { bottom: map.bottomOpen }) }))
  return open >= FAR_ENTER && fitZoomFor(bounds, area, { x: FIT_ROOM_LEAST, y: 0 }) >= FAR_ENTER ? FAR_ENTER : roomy
}

/**
 * The zoom and pan limits for a map of this size. Zooming out stops where the whole content fits, and never below 100%
 * would be needed for a small board, so the map never shows more than its content needs. Panning stops a margin past
 * the content.
 */
export function zoomLimits(bounds: Rect | undefined, map: MapArea, below = FAR_ENTER): Limits {
  const box = bounds ?? { x: 0, y: 0, width: 1, height: 1 }
  // The zoom bar and any bottom overlays take the bottom strip, so the fit leaves room for them.
  const fitZoom = map.width > 0 && map.height > 0 ? boardFitZoom(box, map, below) : 1
  const minZoom = Math.max(0.02, Math.min(fitZoom, 1))
  return {
    minZoom,
    maxZoom: MAX_ZOOM,
    fitZoom,
    bounds: box,
    // The sidebar drawer covers the right of the map, so the view may pan the content that far left of the map's edge: as many
    // board units as the drawer is wide at the zoom of the view. React Flow and `clampViewport` read the same extent,
    // so a part panned clear of the drawer stays where it is.
    extent: [
      [box.x - PAN_MARGIN, box.y - PAN_MARGIN],
      [box.x + box.width + PAN_MARGIN + (map.right ?? 0) / Math.max(minZoom, map.zoom ?? minZoom), box.y + box.height + PAN_MARGIN],
    ],
  }
}

/**
 * Keeps a viewport inside the limits: the zoom between the minimum and the maximum, and the view inside the pan extent.
 * When the extent is smaller than the map on an axis, the content is centered on that axis. React Flow applies the
 * same rule to the user's own panning, but not to `setViewport`, so every move the app makes goes through here.
 */
export function clampViewport(viewport: Viewport, limits: Pick<Limits, 'minZoom' | 'maxZoom' | 'extent'>, map: MapArea): Viewport {
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, viewport.zoom))
  const [[x0, y0], [x1, y1]] = limits.extent
  const axis = (offset: number, low: number, high: number, start: number, end: number) => {
    // How far the two edges of the free area reach past the two ends of the extent, in board units.
    const before = (start - offset) / zoom - low
    const after = (end - offset) / zoom - high
    const shift = after > before ? (before + after) / 2 : Math.min(0, before) || Math.max(0, after)
    return offset + shift * zoom
  }
  const top = map.top ?? 0
  const bottom = map.bottom ?? 0
  return { x: axis(viewport.x, x0, x1, 0, map.width), y: axis(viewport.y, y0, y1, top, Math.max(top + 1, map.height - bottom)), zoom }
}

/**
 * Where a view goes when the limits change under it, or `undefined` when it stays. A view that still shows the whole
 * content stays: a card dropped near the edge of a fitted map lands under the pointer, and when the hint goes from under a
 * fitted view, the view is not zoomed in. Only an empty margin is past the new limits, or the zoom is a little under the
 * lowest, and the reader's next move takes it in. At the same zoom the view moves only when the clamp would shift it on an
 * axis on which it no longer shows the content, and then it takes the clamped view on both axes. So a drop that pushes a
 * group past the top of the map does not slide the map sideways just because the content got a little narrower and is
 * centered again.
 */
export function backInLimits(now: Viewport, limits: Pick<Limits, 'minZoom' | 'maxZoom' | 'extent' | 'bounds'>, map: MapArea): Viewport | undefined {
  const next = clampViewport(now, limits, map)
  const b = limits.bounds
  const showsX = b.x * now.zoom + now.x >= 0 && (b.x + b.width) * now.zoom + now.x <= map.width
  const showsY = b.y * now.zoom + now.y >= 0 && (b.y + b.height) * now.zoom + now.y <= map.height
  if (Math.abs(next.zoom - now.zoom) > 1e-4) return showsX && showsY && now.zoom <= next.zoom ? undefined : next
  const moves = (!showsX && Math.abs(next.x - now.x) > 0.5) || (!showsY && Math.abs(next.y - now.y) > 0.5)
  return moves ? next : undefined
}

export interface Frame {
  /** The rectangles to frame. The whole content when it is left out. */
  box?: Rect
  padding?: number
  maxZoom?: number
  /** Whole-board opening frame: fits the parts box centered in the free area. */
  readable?: boolean
  /** Never frame below this zoom: a box too big for it shows its top left corner, so text stays readable. */
  floorZoom?: number
  /** A frame of the whole board in the near view: a notice or the drawer takes its room before its lines and labels (`boardFitZoom`). */
  holdNear?: boolean
}

/** The room at the top of the map that notices cover. */
export function coveredTop(map: HTMLElement): number {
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

/** The width at the right of the map that the open sidebar drawer covers, or 0. `offsetWidth` holds still while the drawer slides. */
export function coveredRight(): number {
  return document.querySelector<HTMLElement>('main[data-drawer-open] aside[data-drawer][data-open]')?.offsetWidth ?? 0
}

/** The room a toast takes above the bottom controls: the same as the first-run hint, one line of it and its 8 px gap. */
export const TOAST_ROOM = 46

/** The room at the bottom of the map that the toolbars cover. A toast sits right above it. */
function toolbarRoom(map: HTMLElement): number {
  const box = map.getBoundingClientRect()
  let bottom = CORNER_ROOM
  for (const el of map.querySelectorAll('[role="toolbar"]')) {
    if (el.closest('.react-flow__viewport')) continue
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && r.top < box.bottom) bottom = Math.max(bottom, box.bottom - r.top + 8)
  }
  return bottom
}

/** Room kept between an overlay over the bottom of the map, such as the walkthrough bar, and the cards above it. */
export const OVERLAY_ROOM = 16

/**
 * The room at the bottom of the map that an overlay from outside the map covers while it shows, such as the walkthrough
 * bar: from its top to the bottom of the map, and `OVERLAY_ROOM` above it. An overlay says so with `data-covers-map`. Its top
 * is where it is laid out, not where it is drawn while it moves in, so the room is the same during its entrance and after it.
 */
export function overlayBottom(map: HTMLElement): number {
  const box = map.getBoundingClientRect()
  let bottom = 0
  // Only an overlay beside the map, where the map watches for one to come, go, or change height.
  for (const el of (map.parentElement ?? document).querySelectorAll<HTMLElement>('[data-covers-map]')) {
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    const host = el.offsetParent
    const top = host instanceof HTMLElement ? host.getBoundingClientRect().top + host.clientTop + el.offsetTop : r.top
    if (top < box.bottom) bottom = Math.max(bottom, box.bottom - top + OVERLAY_ROOM)
  }
  return bottom
}

/**
 * The room at the bottom of the map that floating controls (toolbars, hint, detail notice) cover, and the toast slot above the
 * toolbars. The slot is where the first-run hint sits, so a fit leaves the same room with the hint and without it, and a toast
 * never lands on a card of a fitted view.
 */
export function controlsBottom(map: HTMLElement): number {
  const box = map.getBoundingClientRect()
  let bottom = toolbarRoom(map) + TOAST_ROOM
  for (const el of map.querySelectorAll('[role="note"], [data-testid="hidden-detail"]')) {
    if (el.closest('.react-flow__viewport')) continue
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && r.top < box.bottom) {
      bottom = Math.max(bottom, box.bottom - r.top + 8)
    }
  }
  return bottom
}

/** The room at the bottom of the map that is not free: the controls with the toast slot, or an overlay such as the walkthrough bar. */
export function coveredBottom(map: HTMLElement): number {
  return Math.max(controlsBottom(map), overlayBottom(map))
}

/**
 * Where a toast goes: its bottom edge's distance from the bottom of the window, and the middle of the map across the window.
 * The toast sits in the slot above the toolbars, centered on the map, which the sidebar makes off-center in the window.
 */
export function toastPlace(map: HTMLElement): { bottom: number; center: number } {
  const box = map.getBoundingClientRect()
  return { bottom: Math.max(0, window.innerHeight - box.bottom) + toolbarRoom(map), center: (box.left + box.right - coveredRight()) / 2 }
}

/**
 * The viewport that frames a box in the uncovered area of the map (`uncoveredArea`): below the notices, above the bottom
 * controls or the walkthrough bar, and left of the open drawer. Content smaller than that is centered in it and never shown
 * larger than `maxZoom`.
 */
export function frameViewport(limits: Limits, map: Size & { top: number; bottom?: number; right?: number }, options: Frame = {}): Viewport {
  const { box = limits.bounds, padding = 0, maxZoom = FIT_MAX_ZOOM, floorZoom } = options
  const area = uncoveredArea(map)
  const inflated = {
    x: box.x - box.width * padding,
    y: box.y - box.height * padding,
    width: box.width * (1 + padding * 2),
    height: box.height * (1 + padding * 2),
  }
  let zoom = Math.min(maxZoom, options.holdNear ? boardFitZoom(inflated, map) : fitZoomFor(inflated, area))
  zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, zoom))
  if (floorZoom !== undefined && zoom < floorZoom) {
    zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, floorZoom))
    return clampViewport({ x: area.x + EDGE_ROOM - inflated.x * zoom, y: area.y + EDGE_ROOM - inflated.y * zoom, zoom }, limits, map)
  }
  const x = area.x + (area.width - inflated.width * zoom) / 2 - inflated.x * zoom
  const y = area.y + (area.height - inflated.height * zoom) / 2 - inflated.y * zoom
  return clampViewport({ x, y, zoom }, limits, map)
}

/** The next zoom step up or down from the current zoom, within the limits. */
export function stepZoom(zoom: number, direction: 1 | -1, limits: Pick<Limits, 'minZoom' | 'maxZoom'>): number {
  const steps = [...new Set([...ZOOM_STEPS, limits.minZoom, limits.maxZoom])]
    .filter((z) => z >= limits.minZoom - 1e-6 && z <= limits.maxZoom + 1e-6)
    .sort((a, b) => a - b)
  const next = direction > 0 ? steps.find((z) => z > zoom * 1.01) : [...steps].reverse().find((z) => z < zoom / 1.01)
  return next ?? (direction > 0 ? limits.maxZoom : limits.minZoom)
}

/** The lowest line of the free part of the map: above the bottom controls and the toast slot. Both selection cameras stop there. */
export const freeBottom = (map: Size & { bottom?: number }) => map.height - (map.bottom ?? 0)

/** The rightmost line of the free part of the map: left of the sidebar drawer, when it is open. */
export const freeWidth = (map: Size & { right?: number }) => map.width - (map.right ?? 0)

/**
 * The lowest line a part is placed above: `freeBottom`, kept at least `LEAST_ROOM` below the top of the free area, so a
 * short window whose notices and walkthrough bar cover almost all of the map never sends a part above the map.
 */
const placeBottom = (map: Size & { top: number; bottom?: number }) => Math.max(map.top + LEAST_ROOM, freeBottom(map))

/**
 * Whether all of a box shows in the free part of the map at this viewport: inside its sides, below the notices, and above
 * the bottom controls (`freeBottom`), with half a pixel allowed for rounding. A card half cut off, or under a control, is
 * out of view. A walkthrough step and a review item whose targets already show leave the camera where it is.
 */
export function boxInView(viewport: Viewport, map: Size & { top: number; bottom?: number; right?: number }, box: Rect): boolean {
  const { x, y, zoom } = viewport
  const left = box.x * zoom + x
  const top = box.y * zoom + y
  const right = left + box.width * zoom
  const bottom = top + box.height * zoom
  return left >= -0.5 && right <= freeWidth(map) + 0.5 && top >= map.top - 0.5 && bottom <= freeBottom(map) + 0.5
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
export function viewportFor(
  viewport: Viewport,
  map: Size & { top: number; bottom?: number; right?: number },
  card: Rect,
  narrow = false,
): Viewport | undefined {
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

/** Moves the camera, always inside the limits, on the camera's own curve unless `ease` is given. Returns where it goes. */
export function moveCamera(flow: ReactFlowInstance, viewport: Viewport, limits: Limits, map: Size, duration = 0, ease?: (t: number) => number): Viewport {
  const next = clampViewport(viewport, limits, map)
  void flow.setViewport(next, ease ? { duration, ease } : { duration })
  return next
}
