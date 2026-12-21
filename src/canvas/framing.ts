import type { CoordinateExtent, Viewport } from '@xyflow/react'
import type { Rect } from '../layout/geometry'
import { FAR_ENTER } from './far'

/**
 * How a box is framed in the free area of the map. The commands in the first script frame a bundle with it, so it is apart
 * from `camera.ts`, which loads with the map.
 */

/** Fitting never enlarges a small board past its real size. */
export const FIT_MAX_ZOOM = 1
/** Room around the content when it is fitted, in screen pixels. */
export const FIT_ROOM = 32
/** The least room at the sides of a fitted board: a notice or the drawer squeezes the room down to this before the map leaves the near view. */
const FIT_ROOM_LEAST = 4
/** Keeps the zoom bar off the bottom row of cards when no taller overlay is measured. */
export const CORNER_ROOM = 48
/** Room between the top of the map and a framed box when a floor zoom is hit. */
const EDGE_ROOM = 24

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
  /** A walkthrough plays on the map, so any part of the board may be brought to the middle of the free area. */
  playing?: boolean
  /** The room at the bottom with the drawer closed, while the open drawer takes more: it lifts the tool bar above the zoom bar. */
  bottomOpen?: number | undefined
  /** The zoom the view is at, which sets how many board units the room around the content and the room of the drawer are. The lowest zoom when it is left out. */
  zoom?: number | undefined
  /** The map is the one in the Overview: a fit of the whole board starts at the left edge of the map, with no room at the left. */
  flush?: boolean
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

/** The least height the camera frames in, however much of the map the notices and the bottom controls cover. */
export const LEAST_ROOM = 120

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

/**
 * The zoom of a fit in the Overview: the whole width of the map, whatever the height. The map is as tall as the board needs
 * at that zoom, and the page scrolls.
 */
export const widthZoom = (bounds: Rect, map: MapArea) => uncoveredArea(map).width / Math.max(1, bounds.width)

const fitArea = (map: MapArea): Size => {
  const { width, height } = uncoveredArea(map)
  return { width, height }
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
  if (map.flush) return widthZoom(bounds, map)
  const roomy = fitZoomFor(bounds, area)
  if (roomy >= FAR_ENTER || below > FAR_ENTER) return roomy
  const open = fitZoomFor(bounds, fitArea({ ...map, top: 0, right: 0, ...(map.bottomOpen === undefined ? {} : { bottom: map.bottomOpen }) }))
  return open >= FAR_ENTER && fitZoomFor(bounds, area, { x: FIT_ROOM_LEAST, y: 0 }) >= FAR_ENTER ? FAR_ENTER : roomy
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
  /** Never frame below this zoom. Unlike `floorZoom`, the box stays in the middle, so a box too big for it is cut on both sides. */
  minZoom?: number
  /** Frame as a map in the near view does, so the result does not depend on the zoom the reader was at. */
  fromNear?: boolean
}

/**
 * The viewport that frames a box in the uncovered area of the map (`uncoveredArea`): below the notices, above the bottom
 * controls or the walkthrough bar, and left of the open drawer. Content smaller than that is centered in it and never shown
 * larger than `maxZoom`.
 */
export function frameViewport(limits: Limits, map: Size & { top: number; bottom?: number; right?: number; flush?: boolean }, options: Frame = {}): Viewport {
  const { box = limits.bounds, padding = 0, maxZoom = FIT_MAX_ZOOM, minZoom = 0, floorZoom } = options
  const area = uncoveredArea(map)
  const inflated = {
    x: box.x - box.width * padding,
    y: box.y - box.height * padding,
    width: box.width * (1 + padding * 2),
    height: box.height * (1 + padding * 2),
  }
  const flush = map.flush && (!options.box || options.readable)
  let zoom = Math.max(
    minZoom,
    Math.min(maxZoom, flush ? widthZoom(inflated, map) : options.holdNear ? boardFitZoom(inflated, map) : fitZoomFor(inflated, area)),
  )
  zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, zoom))
  if (floorZoom !== undefined && zoom < floorZoom) {
    zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, floorZoom))
    return clampViewport({ x: area.x + EDGE_ROOM - inflated.x * zoom, y: area.y + EDGE_ROOM - inflated.y * zoom, zoom }, limits, map)
  }
  // A fit of the whole board in the Overview starts at the left edge, where the list of views ends.
  const x = flush ? area.x - inflated.x * zoom : area.x + (area.width - inflated.width * zoom) / 2 - inflated.x * zoom
  const y = area.y + (area.height - inflated.height * zoom) / 2 - inflated.y * zoom
  return clampViewport({ x, y, zoom }, limits, map)
}
