import type { ReactFlowInstance, Viewport } from '@xyflow/react'
import { moveCamera } from './camera'

/** How fast the map arrives, per millisecond: nine tenths of the way in 100 ms. */
const PACE = 1 / 25
/** How fast a held zoom key goes, in doublings of the zoom per millisecond. */
const HELD_PACE = 1.8 / 1000
/** A held key that has not repeated for this long is taken as let go: a Mac sends no key up while Command is down. */
const HELD_GAP_MS = 300
/** A movement from rest has a frame behind it already, so the next one shows it move. */
const FRAME_MS = 16
/** Where a frame on the way may be: anywhere. Only the goal is inside the limits, so a view dragged past them sets off from where it is. */
export const NO_LIMITS = { minZoom: 0, maxZoom: Infinity, board: { x: -1e9, y: -1e9, width: 2e9, height: 2e9 } }

/** The doublings of the zoom, then where the point of the board that the movement turns around is on the screen. */
type State = [number, number, number]
/** A turn of the wheel stops before it turns back, and a swipe that was moving the map already goes on at full speed. */
export type RideFrom = 'notch' | 'swipe'
const EACH = [0, 1, 2] as const

interface Ride {
  flow: ReactFlowInstance
  goal: Viewport
  /** Puts the view where the ride ends, exactly. */
  land: (goal: Viewport) => void
  /** The point of the board that the movement turns around. */
  k: { x: number; y: number }
  at: State
  to: State
  speed: State
  time: number
  put: Viewport
  frame: number
  /** A held key: which way it zooms, the doublings where that ends, what goes there, and when it counts as let go. */
  held?: { way: 1 | -1; end: number; atEnd: () => void; until: number } | undefined
}

const viewOf = ([octaves, qx, qy]: State, k: { x: number; y: number }): Viewport => {
  const zoom = 2 ** octaves
  return { x: qx - k.x * zoom, y: qy - k.y * zoom, zoom }
}

const stateOf = ({ x, y, zoom }: Viewport, k: { x: number; y: number }): State => [Math.log2(zoom), x + k.x * zoom, y + k.y * zoom]

/**
 * The one movement of the map that a wheel, a zoom button or a key leads: it has one goal and one speed. A new goal on the
 * way moves the goal and keeps the speed. It is a spring with no bounce, worked out for the time that passed, so a slow
 * frame lands where the fast ones would. A view that something else has moved ends it where it is.
 */
export function createRide() {
  let ride: Ride | undefined
  const stop = () => {
    if (ride) window.cancelAnimationFrame(ride.frame)
    ride = undefined
    window.removeEventListener('keyup', letGo)
    window.removeEventListener('blur', letGo)
  }
  function letGo() {
    if (ride) ride.held = undefined
  }
  const step = (time: number) => {
    const now = ride
    if (!now) return
    const seen = now.flow.getViewport()
    if (Math.abs(seen.x - now.put.x) + Math.abs(seen.y - now.put.y) > 1 || Math.abs(seen.zoom - now.put.zoom) > 1e-4) return stop()
    const ms = Math.max(0, time - now.time)
    now.time = Math.max(now.time, time)
    const left = Math.exp(-PACE * ms)
    const [octaves] = now.at
    const [pace] = now.speed
    let there = true
    for (const i of EACH) {
      const away = now.at[i] - now.to[i]
      const push = now.speed[i] + PACE * away
      now.at[i] = now.to[i] + (away + push * ms) * left
      now.speed[i] = (now.speed[i] - PACE * push * ms) * left
      const near = i ? 0.5 : 5e-4
      there &&= Math.abs(now.at[i] - now.to[i]) <= near && Math.abs(now.speed[i]) <= near * PACE * 4
    }
    const held = now.held
    if (held && time > held.until) now.held = undefined
    else if (held) {
      // A held key moves the zoom at an even speed in place of the spring, and its goal is where the map would rest if the
      // key were let go now.
      now.speed[0] = pace + (held.way * HELD_PACE - pace) * (1 - left)
      now.at[0] = octaves + now.speed[0] * ms
      if (held.way * (now.at[0] - held.end) > 0) now.at[0] = held.end
      now.to[0] = now.at[0] + now.speed[0] / PACE
      now.goal = viewOf(now.to, now.k)
      there = false
    }
    if (there) {
      stop()
      return now.land(now.goal)
    }
    now.put = moveCamera(now.flow, viewOf(now.at, now.k), NO_LIMITS, { width: 0, height: 0 })
    if (now.held && now.held.way * (now.to[0] - now.held.end) >= 0) {
      // Near the end of the zoom the map slows down into it, at the speed that ends there and not past it.
      const { atEnd, end } = now.held
      now.speed[0] = PACE * (end - now.at[0])
      now.held = undefined
      return atEnd()
    }
    now.frame = window.requestAnimationFrame(step)
  }
  /** Leads to `goal` from where the view is: from rest it sets off at once and slows down softly. */
  const go = (flow: ReactFlowInstance, goal: Viewport, land: (goal: Viewport) => void, how?: RideFrom, around?: { x: number; y: number }) => {
    const was = ride
    const from = flow.getViewport()
    stop()
    // A zoom turns around the one point of the screen that stays still, so the map goes straight to its goal. A small one
    // has no such point near the screen, and a move with none needs none.
    const k = { x: 0, y: 0 }
    if (around) {
      k.x = (around.x - from.x) / from.zoom
      k.y = (around.y - from.y) / from.zoom
    } else if (Math.abs(Math.log2(goal.zoom / from.zoom)) > 0.2) {
      k.x = (from.x - goal.x) / (goal.zoom - from.zoom)
      k.y = (from.y - goal.y) / (goal.zoom - from.zoom)
    }
    const at = stateOf(from, k)
    const to = stateOf(goal, k)
    let speed = EACH.map((i) => (how === 'swipe' ? PACE * (to[i] - at[i]) : 0)) as State
    if (was) {
      // The screen keeps the speed it has, whatever the movement turns around now.
      const zooming = from.zoom * Math.LN2 * was.speed[0]
      speed = [was.speed[0], was.speed[1] + (k.x - was.k.x) * zooming, was.speed[2] + (k.y - was.k.y) * zooming]
      if (how === 'notch' && EACH.reduce<number>((sum, i) => sum + speed[i] * (to[i] - at[i]), 0) < 0) speed = [0, 0, 0]
    }
    // Counted from the last frame, not from the event, so a press between two frames takes nothing off the movement of either.
    const time = was?.time ?? performance.now() - FRAME_MS
    // A glide of another kind that is in flight stops where it is.
    moveCamera(flow, from, NO_LIMITS, { width: 0, height: 0 })
    ride = { flow, goal, land, k, at, to, speed, time, put: from, frame: window.requestAnimationFrame(step) }
  }
  return {
    stop,
    go,
    /** Where the movement leads, while there is one. */
    goal: () => ride?.goal,
    /**
     * Zooms at an even speed around `middle` for as long as the key is held, which is told by calling this again. `end` is
     * the zoom where it stops, which `atEnd` leads to, and `land` takes the goal it has when the key is let go.
     */
    hold(flow: ReactFlowInstance, way: 1 | -1, middle: { x: number; y: number }, end: number, atEnd: () => void, land: (goal: Viewport) => void) {
      if (ride?.held?.way !== way) go(flow, flow.getViewport(), land, undefined, middle)
      if (!ride) return
      ride.held = { way, end: Math.log2(end), atEnd, until: performance.now() + HELD_GAP_MS }
      window.addEventListener('keyup', letGo)
      window.addEventListener('blur', letGo)
    },
  }
}
