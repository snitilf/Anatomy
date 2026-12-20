import type { Board } from '../board/schema'
import { areaAround, groupAreas, groupPadding, LANE, offLanes, wholeLanes } from './groupArea'
import { inflate, overlaps, type Point, type Rect } from './geometry'
import { GROUP_GAP } from './groups'
import { PUSH_GAP } from './push'

/** How many lanes out from where it was let go the search for a free place goes, before it goes past all the content. */
const RINGS = 100

const shift = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: r.x + dx, y: r.y + dy })

function boxOf(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y }
}

/**
 * Where a drop lands: the step from where the cards in hand were let go to the nearest place where they cover nothing.
 * Only the cards in hand move. `rects` holds every card, those in hand at the place they were let go.
 *
 * - A part covers no other part of its group (`PUSH_GAP`), and its group's area, as it grows around the part, covers no
 *   other group's area and no card outside a group (`GROUP_GAP`).
 * - A whole group (`ids` are all its cards) has its area cover no other group's area and no card outside a group, and it
 *   moves by whole lanes, so its area keeps off the lanes (D252).
 * - A part outside a group covers no card (`PUSH_GAP`) and no group area (`GROUP_GAP`).
 *
 * Places come from the edges of what is in the way, nearest first. A place inside `onScreen` (board units) comes before a
 * nearer one outside it. Where none of those is free the search goes out by lanes, and then past all the content.
 */
export function freePlace(board: Board, rects: Readonly<Record<string, Rect>>, ids: readonly string[], onScreen?: Rect): Point {
  const hand = new Set(ids)
  const group = board.components.find((c) => c.id === ids[0])?.group
  const members = group === undefined ? [] : board.components.filter((c) => c.group === group && rects[c.id])
  const whole = members.length > 0 && members.every((c) => hand.has(c.id))
  const areas = groupAreas(board, rects)
  const pad = groupPadding(board)
  const kin = group === undefined || whole ? [] : members.filter((c) => !hand.has(c.id)).map((c) => rects[c.id] as Rect)
  const area = group === undefined ? undefined : areas[group]
  const mover = whole && area ? area : boxOf(ids.flatMap((id) => (rects[id] ? [rects[id]] : [])))
  const lane = whole ? wholeLanes : (d: number) => d

  // What the part, or the area it grows to, keeps off.
  const loose = board.components.filter((c) => c.group === undefined && !hand.has(c.id) && rects[c.id])
  const walls = [
    ...Object.entries(areas).flatMap(([g, a]) => (g === group ? [] : [{ rect: a, gap: GROUP_GAP }])),
    ...loose.map((c) => ({ rect: rects[c.id] as Rect, gap: group === undefined ? PUSH_GAP : GROUP_GAP })),
  ]
  const kinBox = kin.length > 0 ? boxOf(kin) : undefined

  const clear = (dx: number, dy: number): boolean => {
    const at = shift(mover, dx, dy)
    if (kin.some((k) => overlaps(at, inflate(k, PUSH_GAP)))) return false
    const grown = kinBox ? areaAround(boxOf([kinBox, at]), pad) : at
    return walls.every((w) => !overlaps(grown, inflate(w.rect, w.gap)))
  }

  // Where it was let go it covers nothing: it stays, in view or not.
  if (clear(0, 0)) return { x: 0, y: 0 }

  const right = mover.x + mover.width
  const bottom = mover.y + mover.height
  const xs = new Set([0])
  const ys = new Set([0])
  for (const { rect: w, gap } of walls) {
    xs.add(lane(w.x - gap - right)).add(lane(w.x + w.width + gap - mover.x))
    ys.add(lane(w.y - gap - bottom)).add(lane(w.y + w.height + gap - mover.y))
    if (kinBox) {
      // The area around the part ends on a half lane, beyond the part by its padding.
      xs.add(offLanes(w.x - gap, -1) - pad.side - right).add(offLanes(w.x + w.width + gap, 1) + pad.side - mover.x)
      ys.add(offLanes(w.y - gap, -1) - pad.bottom - bottom).add(offLanes(w.y + w.height + gap, 1) + pad.top - mover.y)
    }
  }
  for (const k of kin) {
    xs.add(k.x - PUSH_GAP - right).add(k.x + k.width + PUSH_GAP - mover.x)
    ys.add(k.y - PUSH_GAP - bottom).add(k.y + k.height + PUSH_GAP - mover.y)
  }
  if (kinBox) {
    xs.add(kinBox.x - mover.x).add(kinBox.x + kinBox.width - right)
    ys.add(kinBox.y - mover.y).add(kinBox.y + kinBox.height - bottom)
  }
  if (onScreen) {
    xs.add(lane(onScreen.x - mover.x)).add(lane(onScreen.x + onScreen.width - right))
    ys.add(lane(onScreen.y - mover.y)).add(lane(onScreen.y + onScreen.height - bottom))
  }

  /** As much of the mover as fits in the view is in it. */
  const seen = (p: Point): boolean => {
    if (!onScreen) return true
    const r = shift(mover, p.x, p.y)
    return (
      r.x >= onScreen.x &&
      r.y >= onScreen.y &&
      r.x + Math.min(r.width, onScreen.width) <= onScreen.x + onScreen.width &&
      r.y + Math.min(r.height, onScreen.height) <= onScreen.y + onScreen.height
    )
  }

  const nearest = [...xs].flatMap((x) => [...ys].map((y) => ({ x, y }))).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))
  let first: Point | undefined
  for (const p of nearest) {
    if (!clear(p.x, p.y)) continue
    if (seen(p)) return p
    first ??= p
  }
  if (first) return first

  for (let r = 1; r <= RINGS; r++) {
    for (let i = -r; i <= r; i++) {
      for (const [x, y] of [
        [i, -r],
        [i, r],
        [-r, i],
        [r, i],
      ] as const) {
        if (clear(x * LANE, y * LANE)) return { x: x * LANE, y: y * LANE }
      }
    }
  }
  // Past all the content nothing is in the way.
  const content = boxOf([...Object.values(rects), ...Object.values(areas)])
  const out = lane(content.x + content.width + GROUP_GAP + PUSH_GAP - mover.x)
  return clear(out, 0) ? { x: out, y: 0 } : { x: 0, y: 0 }
}
