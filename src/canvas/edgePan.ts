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
 * no edge. The speed goes by the clock, so it is the same at every frame rate. `box` is the free map as it is at the
 * pointer, and `screen` is the size of the window.
 */
export function edgeSteps(
  press: Point,
  start: Edges,
  screen: { width: number; height: number },
): (pointer: Point, box: Edges, now: number) => Point | undefined {
  let edges = start
  /** The edges that do not move the map yet: the press, or the edge when it moved, was near them. */
  const waits = inside(press, start).map((from) => (from < EDGE_ZONE ? { from, since: undefined as number | undefined } : undefined))
  let last: number | undefined
  return (pointer, box, now) => {
    const ms = last === undefined ? 0 : Math.min(now - last, LONGEST_MS)
    const before = inside(pointer, edges)
    edges = box
    /** Where the pointer is at the edge of the window, with no further to go: left, right, top, bottom. */
    const end = [pointer.x <= 0, pointer.x >= screen.width - 1, pointer.y <= 0, pointer.y >= screen.height - 1]
    let near = false
    const [left = 0, right = 0, top = 0, bottom = 0] = inside(pointer, box).map((at, side) => {
      if (at >= EDGE_ZONE) {
        waits[side] = undefined
        return 0
      }
      near = true
      // An edge that came to the pointer, as under a bar that it goes below from the side, is pushed from here.
      if (at !== before[side] && (waits[side] || (before[side] ?? 0) >= EDGE_ZONE)) waits[side] = { from: at, since: undefined }
      const wait = waits[side]
      if (wait) {
        if (at > wait.from - PUSH && !(end[side] && at <= wait.from)) {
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
  /** The free map as it is at the pointer. */
  box: (pointer: Point) => Edges
  pan: (by: Point) => boolean
  follow: (pointer: Point) => void
}): () => void {
  const step = edgeSteps(press, box(press), { width: window.innerWidth, height: window.innerHeight })
  let pointer = at
  let frame = 0
  const tick = (now: number) => {
    const by = step(pointer, box(pointer), now)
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
