import type { Board } from '../board/schema'
import type { Rect } from './geometry'

/**
 * A board of more parts than this is read in the far view when fitted. Its layout keeps more room, so the bundles
 * between the blocks run straight and apart (see `autoLayout`).
 */
export const FAR_PARTS = 24

/** The least room inside a group area around its cards (`areaAround` adds up to a lane less one). The name sits in the top band, the same on every board. */
export const GROUP_PADDING = { side: 16, top: 46, bottom: 16 } as const
const FAR_GROUP_PADDING = { side: 24, top: 46, bottom: 24 } as const

/** The room inside the group areas of this board. */
export function groupPadding(board: Pick<Board, 'components'>): { side: number; top: number; bottom: number } {
  return board.components.length > FAR_PARTS ? FAR_GROUP_PADDING : GROUP_PADDING
}

/**
 * Lines run on lanes this far apart (`TRACK` in routing). A group border always lies halfway between two lanes, so no
 * line can run along it and read as the outline of the group (D252).
 */
export const LANE = 16

/** `v` moved out in the direction `dir`, by less than a lane, to the nearest value halfway between two lanes. */
export const offLanes = (v: number, dir: -1 | 1): number => (dir < 0 ? Math.floor((v - LANE / 2) / LANE) : Math.ceil((v - LANE / 2) / LANE)) * LANE + LANE / 2

/** A move rounded away from zero to whole lanes, so a group area moved by it keeps its size and keeps off the lanes. */
export const wholeLanes = (d: number): number => Math.sign(d) * Math.ceil(Math.abs(d) / LANE) * LANE

/** The area of a group around the box of its cards: the padding, grown out on each side to lie between two lanes. */
export function areaAround(box: Rect, pad: { side: number; top: number; bottom: number }): Rect {
  const x = offLanes(box.x - pad.side, -1)
  const y = offLanes(box.y - pad.top, -1)
  return { x, y, width: offLanes(box.x + box.width + pad.side, 1) - x, height: offLanes(box.y + box.height + pad.bottom, 1) - y }
}

/** The area of each group around the given card rects, keyed by group ID. */
export function groupAreas(board: Board, rects: Readonly<Record<string, Rect>>): Record<string, Rect> {
  const out: Record<string, Rect> = {}
  const pad = groupPadding(board)
  for (const g of board.groups) {
    const members = board.components.filter((c) => c.group === g.id && rects[c.id]).map((c) => rects[c.id] as Rect)
    if (members.length === 0) continue
    const minX = Math.min(...members.map((r) => r.x))
    const minY = Math.min(...members.map((r) => r.y))
    const maxX = Math.max(...members.map((r) => r.x + r.width))
    const maxY = Math.max(...members.map((r) => r.y + r.height))
    out[g.id] = areaAround({ x: minX, y: minY, width: maxX - minX, height: maxY - minY }, pad)
  }
  return out
}
