import type { Viewport } from '@xyflow/react'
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
  /** The part of `top` that the walkthrough bar covers along the top. It is no notice, so it never gives way. */
  overlayTop?: number
  bottom?: number
  /** The room at the right that the sidebar drawer covers while it is open. */
  right?: number
  /** A walkthrough plays on the map, so any part of the board may be brought to the middle of the free area, however small that is. */
  playing?: boolean
  /** The room at the bottom with the drawer closed, while the open drawer takes more: it lifts the tool bar above the zoom bar. */
  bottomOpen?: number | undefined
  /** The room at the bottom that the middle of the whole board is counted above: the walkthrough bar. `bottom` when left out. */
  under?: number
  /** The room at the bottom that the board never reaches into: the tool bars and the walkthrough bar. `bottom` when left out. */
  floor?: number
}

/** How far the map can zoom, and what is on it, which sets how far it can move (`viewRange`). */
export interface Limits {
  minZoom: number
  maxZoom: number
  /** The zoom that shows all the content. */
  fitZoom: number
  /** Everything on the map: cards, group areas, marks, proposed parts, and, when the fit lands in the far view, the lines of the far view. */
  bounds: Rect
  /** The same without the lines of the far view. This is what a move of the map keeps in sight, because those lines do not show up close. */
  board: Rect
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
 * How far down the whole board stands when it is `height` tall on screen: in the middle of the map, or of what a notice and
 * the walkthrough bar leave of it. The room that `bottom` keeps for a toast only sets the zoom and is no part of this. The
 * board never goes onto the tool bars (`floor`), and never higher than the middle of the uncovered area.
 */
export function boardTop(map: MapArea, height: number): number {
  const area = uncoveredArea(map)
  const { under = map.bottom ?? CORNER_ROOM, floor = map.bottom ?? CORNER_ROOM } = map
  const middle = (area.y + map.height - under - height) / 2
  return Math.max(area.y + (area.height - height) / 2, Math.min(middle, map.height - floor - height))
}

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
  const roomy = fitZoomFor(bounds, area)
  if (roomy >= FAR_ENTER || below > FAR_ENTER) return roomy
  const open = fitZoomFor(bounds, fitArea({ ...map, top: map.overlayTop ?? 0, right: 0, ...(map.bottomOpen === undefined ? {} : { bottom: map.bottomOpen }) }))
  return open >= FAR_ENTER && fitZoomFor(bounds, area, { x: FIT_ROOM_LEAST, y: 0 }) >= FAR_ENTER ? FAR_ENTER : roomy
}

/** The least of the board that stays in the free part of the map, across and down, in screen pixels. All of it when it is smaller. */
export const KEEP_IN_VIEW = 160

/** The least and the most that the x and the y of a view may be. */
export interface ViewRange {
  x: [number, number]
  y: [number, number]
}

/**
 * How far the map can move at a zoom: any way, as long as `KEEP_IN_VIEW` of the board stays in the uncovered area, clear of
 * the notices, the bars and the drawer. It is the same whether the board fits the map or not, so a drag always moves the map.
 */
export function viewRange(board: Rect, zoom: number, map: MapArea): ViewRange {
  const area = uncoveredArea(map)
  const axis = (start: number, room: number, low: number, length: number): [number, number] => {
    // A part at the edge of the board has nothing beyond it, so in the middle of the area only half of that shows board.
    const keep = Math.min(KEEP_IN_VIEW, length * zoom, map.playing ? room / 2 : room)
    return [start + keep - (low + length) * zoom, start + room - keep - low * zoom]
  }
  return { x: axis(area.x, area.width, board.x, board.width), y: axis(area.y, area.height, board.y, board.height) }
}

/**
 * Keeps a viewport inside the limits: the zoom between the minimum and the maximum, and the view inside `viewRange` at that
 * zoom. Every move the app makes goes through here. The user's own drag keeps a part of the board in sight as well (`dragLimits`).
 */
export function clampViewport(viewport: Viewport, limits: Pick<Limits, 'minZoom' | 'maxZoom' | 'board'>, map: MapArea): Viewport {
  const zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, viewport.zoom))
  const { x, y } = viewRange(limits.board, zoom, map)
  return { x: Math.min(x[1], Math.max(x[0], viewport.x)), y: Math.min(y[1], Math.max(y[0], viewport.y)), zoom }
}

export interface Frame {
  /** The rectangles to frame. The whole content when it is left out. */
  box?: Rect
  padding?: number
  maxZoom?: number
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
 * larger than `maxZoom`. The whole board, with no box given, stands in the middle of the map (`boardTop`).
 */
export function frameViewport(limits: Limits, map: MapArea & { top: number }, options: Frame = {}): Viewport {
  const { box = limits.bounds, padding = 0, maxZoom = FIT_MAX_ZOOM, minZoom = 0, floorZoom } = options
  const area = uncoveredArea(map)
  const inflated = {
    x: box.x - box.width * padding,
    y: box.y - box.height * padding,
    width: box.width * (1 + padding * 2),
    height: box.height * (1 + padding * 2),
  }
  let zoom = Math.max(minZoom, Math.min(maxZoom, options.holdNear ? boardFitZoom(inflated, map) : fitZoomFor(inflated, area)))
  zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, zoom))
  if (floorZoom !== undefined && zoom < floorZoom) {
    zoom = Math.min(limits.maxZoom, Math.max(limits.minZoom, floorZoom))
    return clampViewport({ x: area.x + EDGE_ROOM - inflated.x * zoom, y: area.y + EDGE_ROOM - inflated.y * zoom, zoom }, limits, map)
  }
  const x = area.x + (area.width - inflated.width * zoom) / 2 - inflated.x * zoom
  const height = inflated.height * zoom
  const y = (options.box ? area.y + (area.height - height) / 2 : boardTop(map, height)) - inflated.y * zoom
  return clampViewport({ x, y, zoom }, limits, map)
}
