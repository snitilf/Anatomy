/**
 * Where the labels of lit lines go: the selected line, the lines of a walkthrough step or of the selection, and the line
 * or the lines of the card under the pointer or with focus. A lit label is drawn even where its own place has no room at
 * this zoom, so it is given another place, on or beside its line, where its words cover no card, no group name and no
 * other lit label. Where there is none it stays hidden: the line is lit, and the sidebar has its words.
 */
import { createContext } from 'react'
import { SETTLE } from './emphasis'
import { inflate, overlaps, type Point, type Rect } from '../layout/geometry'
import { LABEL_GAP, MAX_WIDTH, paintedRect, wraps, type LabelSpot, type RunIndex } from './labelPlacement'
import { labelTint } from './labelTint'
import { textWidth } from './textMeasure'

type Run = readonly [Point, Point]

export interface LitLabel {
  id: string
  /** The words as the map draws them. */
  text: string
  /** A question mark stands before the words. */
  mark: boolean
  /** Where the layout put the label. Its width is zero when the layout found no place and holds it back. */
  home: LabelSpot
  runs: readonly Run[]
}

export interface Around {
  cards: readonly Rect[]
  /** Every group name, as large as it is drawn at `scale`. */
  names: readonly Rect[]
  /** The runs of every line, added under the number that `owner` gives for its label. A place off the other lines is preferred. */
  drawn?: { index: RunIndex; owner: (id: string) => number }
  /** The scale the labels are drawn at. */
  scale: number
}

/** The room the words keep from what they may not cover, in board units at scale 1. */
const CLEAR = 2
/** How far the question mark of an unknown meaning and its gap widen the words. */
const MARK_WIDTH = 15
/** A label beside a run has at least this much of its middle over the run. */
const OVERLAP = 12
/** The step between the places tried along a run. */
const STEP = 8
/** The room around the end of a line that its arrowhead takes, at scale 1. */
const ARROW = 10
/** What a place beside the line, across another line, or with other line breaks costs, in the units of `distance / 8`. */
const BESIDE = 40
const ACROSS = 25
const REWRAPPED = 5

/** The ways the words of a lit label can break. Words too long for two lines take as many as they need. */
function sizes({ text, mark, home }: LitLabel): { width: number; lines: number }[] {
  const all = wraps(text)
  const found = all.length > 0 ? all : [{ width: MAX_WIDTH, lines: Math.ceil(textWidth(text, 'label') / (MAX_WIDTH - 24)) }]
  // The layout's own line breaks first.
  if (home.width > 0) found.sort((a, b) => Number(b.lines === home.lines) - Number(a.lines === home.lines))
  return mark ? found.map((s) => ({ ...s, width: s.width + MARK_WIDTH })) : found
}

/**
 * The place of each lit label, in the order given, so of two that want one place the first keeps it: `null` where none is
 * free. A label stays where it was (`before`) while that place is free, so it does not go back and forth as the zoom
 * changes, and otherwise takes the layout's place, else the free place nearest to it.
 */
export function placeLit(labels: readonly LitLabel[], around: Around, before: ReadonlyMap<string, LabelSpot | null>): Map<string, LabelSpot | null> {
  const { scale } = around
  const out = new Map<string, LabelSpot | null>()
  const taken: Rect[] = []
  const box = (spot: LabelSpot) => inflate(paintedRect(spot, scale), CLEAR * scale)
  const free = (b: Rect) => !around.cards.some((c) => overlaps(b, c)) && !around.names.some((n) => overlaps(b, n)) && !taken.some((t) => overlaps(b, t))
  for (const label of labels) {
    const was = before.get(label.id)
    const stays = [was, label.home.width > 0 ? label.home : undefined].find((s): s is LabelSpot => !!s && free(box(s)))
    const spot = stays ?? search(label, around, box, free)
    out.set(label.id, spot)
    if (spot) taken.push(paintedRect(spot, scale))
  }
  return out
}

/** The free place for a label on or beside its line that costs least, or `null`. */
function search(label: LitLabel, around: Around, box: (spot: LabelSpot) => Rect, free: (box: Rect) => boolean): LabelSpot | null {
  const { scale, drawn } = around
  const own = drawn?.owner(label.id) ?? -1
  const last = label.runs.at(-1)
  if (!last) return null
  const arrow = inflate({ x: last[1].x, y: last[1].y, width: 0, height: 0 }, ARROW * scale)
  const home = label.home.width > 0 ? label.home : { x: (last[0].x + last[1].x) / 2, y: (last[0].y + last[1].y) / 2 }
  let best: { spot: LabelSpot; cost: number } | null = null
  for (const [i, size] of sizes(label).entries()) {
    const painted = paintedRect({ x: 0, y: 0, ...size }, scale)
    for (const run of label.runs) {
      const [a, b] = run
      const level = a.y === b.y
      if (!level && a.x !== b.x) continue
      const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y)
      const dir = Math.sign(level ? b.x - a.x : b.y - a.y)
      const along = level ? painted.width : painted.height
      const across = level ? painted.height : painted.width
      for (const side of [0, 1, -1]) {
        // On the line, the line shows at both ends of the words. Beside it, the words may reach past an end of the run.
        const lo = side === 0 ? along / 2 + ARROW : OVERLAP
        const shift = side === 0 ? 0 : side * (across / 2 + LABEL_GAP)
        for (let t = lo; t <= len - lo; t += STEP) {
          const spot = { x: a.x + (level ? dir * t : shift), y: a.y + (level ? shift : dir * t), ...size }
          let cost = (side === 0 ? 0 : BESIDE) + (i === 0 ? 0 : REWRAPPED) + Math.hypot(spot.x - home.x, spot.y - home.y) / 8
          if (best && cost >= best.cost) continue
          const b2 = box(spot)
          if (overlaps(b2, arrow) || !free(b2)) continue
          if (drawn?.index.hits(b2, own, side === 0 ? run : undefined)) cost += ACROSS
          if (!best || cost < best.cost) best = { spot, cost }
        }
      }
    }
  }
  return best?.spot ?? null
}

/** A connection as the lit labels see it: its label, the ends of its line, and why the map lights it by itself. */
export interface LitLine extends LitLabel {
  from: string
  to: string
  selected: boolean
  highlighted: boolean
  active: boolean
}

export interface LitWorld extends Around {
  lines: readonly LitLine[]
  /** The group areas, which tint the cutout of a label over them. */
  areas: readonly Rect[]
  /** The far view, where the selected label is drawn alone and as large as the zoom makes it. */
  far: boolean
}

/** What the reader points at or has focus on. */
export interface Pointed {
  line?: string | undefined
  card?: string | undefined
  focusLine?: string | undefined
  focusCard?: string | undefined
}

/** A lit label as the map draws it: its place, or `null` where it has none, and the group areas under it. */
export interface Lit {
  spot: LabelSpot | null
  tint: string
  /** No longer lit, and fading: it keeps its place until it has, so it never fades out over a card. */
  out?: boolean
}

/**
 * The lit labels of one map. Each label reads its own entry, so the pointer moving over a card draws again only the
 * labels that move.
 */
export class LitStore {
  /** The map as the placer last saw it. */
  world: LitWorld | undefined
  private pointed: Pointed = {}
  private lit = new Map<string, Lit & { runs: readonly Run[] }>()
  private readonly listeners = new Set<() => void>()
  /** Lets go of the labels that are fading out. */
  private fade = 0

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** `undefined` for a label that is not lit. */
  get = (id: string): Lit | undefined => this.lit.get(id)

  see(world: LitWorld): void {
    this.world = world
    this.place()
  }

  point(patch: Pointed): void {
    const changed = (Object.keys(patch) as (keyof Pointed)[]).some((k) => this.pointed[k] !== patch[k])
    if (!changed) return
    this.pointed = { ...this.pointed, ...patch }
    this.place(true)
  }

  /** `leaving` when what is pointed at changed. A change of the map itself, such as a zoom, lets go of a label at once. */
  private place(leaving = false): void {
    const world = this.world
    if (!world) return
    const { line, card, focusLine, focusCard } = this.pointed
    const at = (l: LitLine, id: string | undefined) => id !== undefined && (l.from === id || l.to === id)
    // In the order in which they keep a place two of them want.
    const why: ((l: LitLine) => boolean)[] = world.far
      ? [(l) => l.selected]
      : [(l) => l.selected, (l) => l.highlighted, (l) => l.active, (l) => l.id === line, (l) => at(l, card), (l) => l.id === focusLine || at(l, focusCard)]
    const order = [...new Set(why.flatMap((is) => world.lines.filter(is)))]
    // A place from before holds only on the line it was found for.
    const before = new Map(order.map((l) => [l.id, this.lit.get(l.id)?.runs === l.runs ? (this.lit.get(l.id)?.spot ?? null) : null]))
    const spots = placeLit(order, world, before)
    let changed = spots.size !== this.lit.size
    const next = new Map<string, Lit & { runs: readonly Run[] }>()
    for (const l of order) {
      const spot = spots.get(l.id) ?? null
      const tint = spot ? labelTint(world.areas, spot.x, spot.y, spot.width, spot.lines, false, world.far) : ''
      const was = this.lit.get(l.id)
      const same = was && !was.out && was.tint === tint && was.runs === l.runs && sameSpot(was.spot, spot)
      next.set(l.id, same ? was : { spot, tint, runs: l.runs })
      if (!same) changed = true
    }
    const gone = leaving ? [...this.lit].filter(([id, was]) => was.spot && !was.out && !next.has(id)) : []
    for (const [id, was] of gone) next.set(id, { ...was, out: true })
    // Past the fade, which takes less, they are let go of. The wait starts again for the labels that left last.
    if (gone.length > 0) {
      window.clearTimeout(this.fade)
      this.fade = window.setTimeout(() => this.place(), 2 * SETTLE)
    }
    if (!changed && gone.length === 0) return
    this.lit = next
    for (const listener of this.listeners) listener()
  }
}

const sameSpot = (a: LabelSpot | null, b: LabelSpot | null) =>
  a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.lines === b.lines)

export const LitContext = createContext(new LitStore())
