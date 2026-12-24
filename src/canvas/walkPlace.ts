/**
 * Where the walkthrough box goes: of six places in the map, the one where it hides least of what the step is about. It is
 * worked out from numbers, once for each step: the box in each place, and what would be under it in the view that the
 * camera takes with the box there.
 */
import type { Point, Rect } from '../layout/geometry'
import { paintedRect, type LabelSpot } from './labelPlacement'
import type { LitWorld } from './litLabels'

/** The places, the one that wins a tie first. `bottom` is home. */
export const PLACES = ['bottom', 'bottom-left', 'bottom-right', 'top', 'top-left', 'top-right'] as const

export type Place = (typeof PLACES)[number]

type Run = readonly [Point, Point]

/** What the map holds, in board units: what the step is about, and the rest. */
export interface Under {
  /** The cards of the step, and the labels of the lines it follows. */
  step: readonly Rect[]
  /** The runs of the lines it follows. */
  stepRuns: readonly Run[]
  /** Every other card, and the group names. */
  rest: readonly Rect[]
  /** The runs of every other line. */
  restRuns: readonly Run[]
}

/** How much of a place's box would hide: what the step is about, in square pixels, and everything, weighted. */
export interface Cover {
  step: number
  total: number
}

/** A line is as wide as this to the box that would cover it, in pixels. */
const LINE = 8
const STEP_WEIGHT = 50
const LINE_WEIGHT = 0.1
/** Another place is clearly better when it hides under half as much, and less by this share of the box. */
const WORTH_A_MOVE = 0.05

const shared = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))

/** What a box, in the pixels of the map, hides when the map is seen in this view. */
export function coverOf(box: Rect, view: { x: number; y: number; zoom: number }, under: Under): Cover {
  const on = (r: Rect, grow = 0) => ({
    x: r.x * view.zoom + view.x - grow,
    y: r.y * view.zoom + view.y - grow,
    width: r.width * view.zoom + grow * 2,
    height: r.height * view.zoom + grow * 2,
  })
  const strip = ([a, b]: Run) => on({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }, LINE / 2)
  const sum = (all: readonly Rect[]) => all.reduce((n, r) => n + shared(box, r), 0)
  const step = sum(under.step.map((r) => on(r))) + sum(under.stepRuns.map(strip))
  return { step, total: step * STEP_WEIGHT + sum(under.rest.map((r) => on(r))) + sum(under.restRuns.map(strip)) * LINE_WEIGHT }
}

/**
 * The place for a step, given what each would hide. The box stays where it is, so Next stays under the pointer, unless it
 * would hide something of the step there, or another place is clearly better.
 */
export function choosePlace(current: Place, covers: Readonly<Record<Place, Cover>>, area: number): Place {
  // The present place wins a tie, then the places in their order.
  const best = [current, ...PLACES].reduce((found, place) => (covers[place].total < covers[found].total ? place : found))
  const now = covers[current]
  if (now.step > 0) return best
  return covers[best].total * 2 < now.total && now.total - covers[best].total > area * WORTH_A_MOVE ? best : current
}

/**
 * What a step is about on the map: its cards, and the lines it follows with their labels, where `spot` says they are drawn.
 * The rest is every other card and line, and the group names.
 */
export function underStep(world: LitWorld, step: readonly Rect[], spot: (id: string) => LabelSpot | null | undefined): Under {
  const followed = world.lines.filter((l) => l.highlighted)
  const labels = followed.flatMap((l) => {
    const at = spot(l.id) ?? l.home
    return at.width > 0 ? [paintedRect(at, world.scale)] : []
  })
  return {
    step: [...step, ...labels],
    stepRuns: followed.flatMap((l) => l.runs),
    rest: [...world.cards.filter((card) => !step.some((part) => part.x === card.x && part.y === card.y)), ...world.names],
    restRuns: world.lines.filter((l) => !l.highlighted).flatMap((l) => l.runs),
  }
}
