/**
 * The map moves along while a held thing is near an edge of the free map. React Flow's `autoPanOnNodeDrag` goes by frames,
 * serves only its own drag of a node, and knows nothing of the drawer, so the map has its own.
 */
import type { Point } from '../layout/geometry'
import type { Edges } from './camera'

/** How near an edge the pointer sets the map moving, in screen pixels. */
export const EDGE_ZONE = 40
/** The speed of the map with the pointer on an edge or past it, in screen pixels a second. */
export const EDGE_SPEED = 900
/** A press near an edge waits until the pointer has gone this much nearer to it, and has stayed there this long. */
const PUSH = 8
const PUSH_WAIT_MS = 400
/** The most time one frame counts for, so a page that stood still does not make the map jump. */
const LONGEST_MS = 100

/** How far a point is inside each edge of a box: left, right, top, bottom. Less than nothing past it. */
const inside = (p: Point, box: Edges) => [p.x - box.left, box.right - p.x, p.y - box.top, box.bottom - p.y] as const

/**
 * How far the view goes in the frame at `now`, for a drag that was pressed at `press`. Nothing when the pointer is near
 * no edge. The speed goes by the clock, so it is the same at every frame rate.
 */
export function edgeSteps(press: Point, start: Edges): (pointer: Point, box: Edges, now: number) => Point | undefined {
  /** The edges that the press was near, which do not move the map yet. */
  const waits = inside(press, start).map((from) => (from < EDGE_ZONE ? { from, since: undefined as number | undefined } : undefined))
  let last: number | undefined
  return (pointer, box, now) => {
    const ms = last === undefined ? 0 : Math.min(now - last, LONGEST_MS)
    let near = false
    const [left = 0, right = 0, top = 0, bottom = 0] = inside(pointer, box).map((at, side) => {
      if (at >= EDGE_ZONE) {
        waits[side] = undefined
        return 0
      }
      near = true
      const wait = waits[side]
      if (wait) {
        // At the edge of the screen there is no further to go.
        if (at > Math.max(wait.from - PUSH, Math.min(wait.from, 1))) {
          wait.since = undefined
          return 0
        }
        wait.since ??= now
        if (now - wait.since < PUSH_WAIT_MS) return 0
        waits[side] = undefined
      }
      return EDGE_SPEED * Math.min(1, (EDGE_ZONE - at) / EDGE_ZONE)
    })
    last = near ? now : undefined
    return near ? { x: ((left - right) * ms) / 1000, y: ((top - bottom) * ms) / 1000 } : undefined
  }
}

/**
 * Follows the pointer of a drag from now on, frame by frame while it is near an edge. `pan` moves the view and says
 * whether it went, and then `follow` puts the held thing under the pointer again. Returns what ends it.
 */
export function followEdge({
  press,
  at,
  box,
  pan,
  follow,
}: {
  press: Point
  /** Where the pointer is now. */
  at: Point
  box: () => Edges
  pan: (by: Point) => boolean
  follow: (pointer: Point) => void
}): () => void {
  const step = edgeSteps(press, box())
  let pointer = at
  let frame = 0
  const tick = (now: number) => {
    const by = step(pointer, box(), now)
    // Away from the edges nothing runs until the pointer moves again.
    frame = by ? window.requestAnimationFrame(tick) : 0
    // React draws the move of the view and of the thing in one go, before the frame is painted.
    if (by && (by.x !== 0 || by.y !== 0) && pan(by)) follow(pointer)
  }
  const halt = () => {
    window.cancelAnimationFrame(frame)
    frame = 0
  }
  const move = (event: PointerEvent) => {
    // No button is down: the drag is over, though nothing has said so.
    if (event.buttons === 0) return halt()
    pointer = { x: event.clientX, y: event.clientY }
    if (frame === 0) frame = window.requestAnimationFrame(tick)
  }
  window.addEventListener('pointermove', move, true)
  // A window that loses the focus may never say that the pointer was let go.
  window.addEventListener('blur', halt)
  frame = window.requestAnimationFrame(tick)
  return () => {
    halt()
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('blur', halt)
  }
}
