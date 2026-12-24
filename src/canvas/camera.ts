import type { ReactFlowInstance, Viewport } from '@xyflow/react'
import { union, type Rect } from '../layout/geometry'
import { EASE_OUT } from '../app/curves'
import type { Mark } from '../layer/model'
import { markBounds } from '../whiteboard/geometry'
import { FAR_ENTER, FAR_EXIT, TITLE_EXIT } from './far'
import {
  boardFitZoom,
  clampViewport,
  CORNER_ROOM,
  FIT_ROOM,
  frameViewport,
  FIT_MAX_ZOOM,
  LEAST_ROOM,
  uncoveredArea,
  type Frame,
  type Limits,
  type MapArea,
  type Size,
} from './framing'

// The map reads these with the rest of the camera. They sit apart because the first script needs them and the rest of this file loads with the map.
export { clampViewport, frameViewport, type Frame, type Limits, type MapArea }

/** The closest the map can zoom in. */
export const MAX_ZOOM = 2
/** The zoom steps of the zoom buttons and keys. */
export const ZOOM_STEPS = [0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.8, 1, 1.25, 1.5, 2] as const

/** Everything on the map, as one box: cards, group areas, and drawings. */
export function contentBounds(cards: readonly Rect[], groups: readonly Rect[] = [], marks: readonly Mark[] = []): Rect | undefined {
  return union([...cards, ...groups, ...marks.map(markBounds)])
}

/** The smallest zoom of a walkthrough step: cards still show their names there, whatever view the map was in before. */
const STEP_MIN_ZOOM = FAR_EXIT
/** The room a step keeps at least between its parts and the edges of the free area. */
const STEP_ROOM = 8

/**
 * How a walkthrough step frames its parts: all of them when they fit the free area at `STEP_MIN_ZOOM`, at most 100
 * percent. Otherwise, at that zoom so the most surroundings show, the most of them that fit, and on a tie the ones the
 * step names first, where its caption starts. A part taller or wider than the area is framed alone.
 */
export function stepFrame(parts: readonly Rect[], map: MapArea): Frame | undefined {
  const area = uncoveredArea(map)
  const fits = (box: Rect) => box.width * STEP_MIN_ZOOM <= area.width - STEP_ROOM * 2 && box.height * STEP_MIN_ZOOM <= area.height - STEP_ROOM * 2
  let best: { box: Rect; count: number } | undefined
  for (const first of parts) {
    let box = first
    let count = 1
    for (const part of parts) {
      const wider = part === first ? undefined : union([box, part])
      if (wider && fits(wider)) {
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
 * How the map frames a part that was chosen away from it: with every part it is joined to, when they all fit at a size where
 * cards show their names. When they do not, with the nearest ones that fit where cards show their sentences, because a part
 * on its own in an empty map says nothing about where it stands.
 */
export function aroundFrame(part: Rect, joined: readonly Rect[], map: MapArea): Frame {
  const area = uncoveredArea(map)
  const fits = (box: Rect, zoom: number) => box.width * zoom <= area.width - STEP_ROOM * 2 && box.height * zoom <= area.height - STEP_ROOM * 2
  const all = union([part, ...joined]) ?? part
  if (fits(all, STEP_MIN_ZOOM)) return { box: all, padding: 0.25, minZoom: STEP_MIN_ZOOM, maxZoom: FIT_MAX_ZOOM }
  const { x, y } = middleOf(part)
  const away = (r: Rect) => Math.hypot(middleOf(r).x - x, middleOf(r).y - y)
  let box = part
  for (const near of [...joined].sort((a, b) => away(a) - away(b))) {
    const wider = union([box, near])
    if (wider && fits(wider, TITLE_EXIT)) box = wider
  }
  return { box, padding: 0.25, minZoom: TITLE_EXIT, maxZoom: FIT_MAX_ZOOM }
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

/**
 * Whether a fit of the cards alone lands in the far view, where the routes of its lines matter. A map that is already in the
 * far view stays there up to `FAR_EXIT`, so a frame of the board made then passes that threshold as `below`.
 */
export function mayReachFar(base: Rect | undefined, map: MapArea, below = FAR_ENTER): boolean {
  return base !== undefined && map.width > 0 && map.height > 0 && boardFitZoom(base, map, below) < below
}

/**
 * The zoom and pan limits for a map of this size. Zooming out stops where the whole content fits, and never below 100%
 * would be needed for a small board, so the map never shows more than its content needs. Panning stops `FIT_ROOM` screen
 * pixels past the content, so in board units `FIT_ROOM` over the zoom the view is at (`map.zoom`): a fitted view cannot be
 * panned, and a view zoomed in stops where the edge of the board is `FIT_ROOM` inside the edge of the map.
 */
export function zoomLimits(bounds: Rect | undefined, map: MapArea, below = FAR_ENTER): Limits {
  const box = bounds ?? { x: 0, y: 0, width: 1, height: 1 }
  // The zoom bar and any bottom overlays take the bottom strip, so the fit leaves room for them.
  const fitZoom = map.width > 0 && map.height > 0 ? boardFitZoom(box, map, below) : 1
  const minZoom = Math.max(0.02, Math.min(fitZoom, 1))
  // The zoom the view is at, which sets how many board units the room on screen and the room of the drawer are.
  const zoom = Math.max(minZoom, map.zoom ?? minZoom)
  // Panning stops `FIT_ROOM` screen pixels past the content. A walkthrough needs as much as a whole map there, to center a part at the edge.
  const reach = map.playing ? 1 / Math.max(minZoom, STEP_MIN_ZOOM) : 0
  const side = Math.max(FIT_ROOM / zoom, map.width * reach)
  const end = Math.max(FIT_ROOM / zoom, map.height * reach)
  return {
    minZoom,
    maxZoom: MAX_ZOOM,
    fitZoom,
    bounds: box,
    // The sidebar drawer covers the right of the map, so the view may pan the content that far left of the map's edge: as many
    // board units as the drawer is wide at the zoom of the view. React Flow and `clampViewport` read the same extent,
    // so a part panned clear of the drawer stays where it is.
    extent: [
      [box.x - side, box.y - end],
      [box.x + box.width + side + (map.right ?? 0) / zoom, box.y + box.height + end],
    ],
  }
}

/**
 * The pan extent for React Flow's own drag, which holds it in the whole map, under the notices and the bottom controls
 * too: it adds their room to the extent of the limits, so a drag rests where `clampViewport` does.
 */
export function dragExtent({ extent: [[x0, y0], [x1, y1]], minZoom }: Limits, { top = 0, covered = 0, zoom = minZoom }: MapArea): Limits['extent'] {
  const at = Math.max(minZoom, zoom)
  return [
    [x0, y0 - top / at],
    [x1, y1 + covered / at],
  ]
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
 * Where each overlay from outside the map, such as the walkthrough bar, is laid out, in the pixels of the map, and whether
 * it stands along the top. An overlay says that it is one with `data-covers-map`. This is where it is laid out, not where
 * it is drawn while it moves, so the room it takes is the same during its movement and after it.
 */
export function overlays(map: Element): (Edges & { atTop: boolean })[] {
  const box = map.getBoundingClientRect()
  // Only an overlay beside the map, where the map watches for one to come, go, or change.
  return [...(map.parentElement ?? document).querySelectorAll<HTMLElement>('[data-covers-map]')].flatMap((el) => {
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) return []
    const host = el.offsetParent
    const [left, top] =
      host instanceof HTMLElement
        ? [
            host.getBoundingClientRect().left + host.clientLeft + el.offsetLeft - box.left,
            host.getBoundingClientRect().top + host.clientTop + el.offsetTop - box.top,
          ]
        : [r.left - box.left, r.top - box.top]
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

/** The part of the board that shows in the free area of the map, in board units, a few pixels in from its edges. */
export function visibleBox(viewport: Viewport, map: Size & { top: number; bottom?: number; right?: number }): Rect {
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
export function moveCamera(flow: ReactFlowInstance, viewport: Viewport, limits: Limits, map: Size, duration = 0, path?: Path): Viewport {
  const next = clampViewport(viewport, limits, map)
  // oxlint-disable-next-line no-restricted-properties -- the one place that moves the camera, inside the limits
  void flow.setViewport(next, path ? { duration, ease: path.ease, ...(path.straight ? { interpolate: 'linear' as const } : {}) } : { duration })
  return next
}
