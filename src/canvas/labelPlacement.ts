import { inflate, type Point, type Rect } from '../layout/geometry'
import { FAR_ENTER, labelScale } from './far'
import { charWidth, labelCutY, labelPadX, labelSize, labelSpare, textWidth } from './textMeasure'

export interface LabelSpot {
  x: number
  y: number
  /** Width of the pill. The text wraps inside it, at spaces only. */
  width: number
  lines: number
  /**
   * The label has no free place beside its line: it is held back and shows in full when the line is hovered or selected.
   * Its x and y are the middle of the longest run, and its width is zero, so the pill takes the width of its text.
   */
  hidden?: true
}

/** What a pill is wider than its words: the padding on both sides, and 2px so a rounded width never breaks a line. */
const pillPad = () => labelPadX() * 2 + 2
const LINE_HEIGHT = 16
const PAD_Y = 3
/** A label is one line when its text takes at most this much, else two. */
const SINGLE = 150
/** The widest a pill gets. A label that needs more is held back until hover or selection rather than cut. */
export const MAX_WIDTH = 220
/** The same limit for a pill with the padding of now: the widest words are as wide in the layout as when they are drawn. */
const widestPill = () => MAX_WIDTH - 22 + pillPad()
/** A label sits on its line, or beside it with its nearest edge this far from the line. */
export const LABEL_GAP = 6
/** The longest a label may be from its own line, edge to line. */
export const LABEL_REACH = 8

export function pillHeight(lines: number): number {
  return lines * LINE_HEIGHT + PAD_Y * 2
}

/**
 * The room a pill keeps from other labels. A label is drawn larger as the map zooms out, so its words hold 12px on screen
 * (`labelScale` in `far.ts`), and placement does not know the zoom, so each label holds back room to grow into.
 * Every label keeps at least this much.
 */
export const LABEL_GROWTH = 1.3
/**
 * The room a pill keeps from other labels when the map has it: as large as a label grows just above the far view, at
 * the low end of the title level. A label that finds no place this far from the others takes `LABEL_GROWTH`.
 */
export const LABEL_ROOM = labelScale(FAR_ENTER, false)

/** The box of a pill centered on a spot, grown by `room`. */
export function pillRect(spot: { x: number; y: number; width: number; lines: number }, room = 1): Rect {
  const height = pillHeight(spot.lines) * room
  const width = spot.width * room
  return { x: spot.x - width / 2, y: spot.y - height / 2, width, height }
}

/** A label never sits on a card: cards are sized to their text, so the whole card and a thin margin count as covered. */
export function textArea(card: Rect): Rect {
  return { x: card.x - 4, y: card.y - 4, width: card.width + 8, height: card.height + 8 }
}

/** The narrowest pill that holds the words in two lines, broken at a space. `undefined` for a single word. */
function twoLines(words: readonly string[]): number | undefined {
  if (words.length < 2) return undefined
  const space = charWidth(' ', 'label')
  const widths = words.map((w) => textWidth(w, 'label'))
  let best = Infinity
  let acc = 0
  for (let k = 1; k < words.length; k++) {
    acc += (widths[k - 1] as number) + (k > 1 ? space : 0)
    const rest = widths.slice(k).reduce((sum, w) => sum + w, 0) + space * (words.length - k - 1)
    best = Math.min(best, Math.max(acc, rest))
  }
  return Math.ceil(best) + pillPad()
}

/**
 * How a label wraps. Text breaks at spaces only, never inside a word, in at most two lines. The pill is as narrow as
 * the text allows, so two lines come out about even. `undefined` when it does not fit in the widest pill: a word is too
 * long, or the text needs a third line.
 */
export function wrap(text: string): { lines: number; width: number } | undefined {
  const words = text.split(/\s+/).filter(Boolean)
  if (words.length === 0) return { lines: 1, width: pillPad() }
  const whole = textWidth(words.join(' '), 'label')
  if (whole <= SINGLE) return { lines: 1, width: Math.ceil(whole) + pillPad() }
  const width = twoLines(words)
  if (width !== undefined && width <= widestPill()) return { lines: 2, width }
  // A single word, or words no two lines hold, can still be one line when the widest pill takes it.
  const one = Math.ceil(whole) + pillPad()
  return one <= widestPill() ? { lines: 1, width: one } : undefined
}

/** A one-line label of more words than this is wrapped to two lines where the room is too short for one. */
const NARROW_SAVES = 24

/**
 * The ways a label can wrap, in the order they are tried: the usual wrap, then, for a one-line label of several words,
 * two lines about even, when that is clearly narrower. Empty when no pill holds the text.
 */
export function wraps(text: string): { lines: number; width: number }[] {
  const usual = wrap(text)
  if (!usual) return []
  if (usual.lines === 2) {
    // Two lines of words, or one when a short gap between cards one above the other has room only for one.
    const one = Math.ceil(textWidth(text.split(/\s+/).filter(Boolean).join(' '), 'label')) + pillPad()
    return one <= widestPill() ? [usual, { lines: 1, width: one }] : [usual]
  }
  const narrow = twoLines(text.split(/\s+/).filter(Boolean))
  return narrow !== undefined && narrow <= usual.width - NARROW_SAVES ? [usual, { lines: 2, width: narrow }] : [usual]
}

/** The narrowest pill a label can take, which is the room a gap between cards keeps for it. `undefined` when none holds it. */
export function narrowest(text: string): number | undefined {
  const all = wraps(text)
  return all.length === 0 ? undefined : Math.min(...all.map((w) => w.width))
}

type Run = readonly [Point, Point]

const CELL = 64
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768)

/** True when the straight run passes through the inside of the box. */
function runHits(run: Run, box: Rect): boolean {
  const [a, b] = run
  return Math.max(a.x, b.x) > box.x && Math.min(a.x, b.x) < box.x + box.width && Math.max(a.y, b.y) > box.y && Math.min(a.y, b.y) < box.y + box.height
}

/**
 * The straight runs of every drawn line, bucketed once per build. A label asks which runs pass through its box, and
 * only the buckets under that box are read.
 */
export class RunIndex {
  private readonly cells = new Map<number, { run: Run; owner: number }[]>()

  /** Adds the runs of one line. `owner` lets a label tell its own line from the others. */
  add(owner: number, runs: readonly Run[]): void {
    for (const run of runs) {
      const [a, b] = run
      const entry = { run, owner }
      for (let cx = Math.floor(Math.min(a.x, b.x) / CELL); cx <= Math.floor(Math.max(a.x, b.x) / CELL); cx++) {
        for (let cy = Math.floor(Math.min(a.y, b.y) / CELL); cy <= Math.floor(Math.max(a.y, b.y) / CELL); cy++) {
          const key = cellKey(cx, cy)
          const cell = this.cells.get(key)
          if (cell) cell.push(entry)
          else this.cells.set(key, [entry])
        }
      }
    }
  }

  /** True when a run of any line but `skip` passes through the box. A run of `skip` listed in `allow` is not counted. */
  hits(box: Rect, skip: number, allow?: Run): boolean {
    for (let cx = Math.floor(box.x / CELL); cx <= Math.floor((box.x + box.width) / CELL); cx++) {
      for (let cy = Math.floor(box.y / CELL); cy <= Math.floor((box.y + box.height) / CELL); cy++) {
        for (const { run, owner } of this.cells.get(cellKey(cx, cy)) ?? []) {
          if (owner === skip && (allow === undefined || run === allow)) continue
          if (runHits(run, box)) return true
        }
      }
    }
    return false
  }
}

/** The pills placed so far, each with the margin that a check keeps from it, made once when the pill is added. */
export class Pills {
  readonly boxes: Rect[] = []
  readonly wide: Rect[] = []
  add(box: Rect): void {
    this.boxes.push(box)
    this.wide.push(inflate(box, 3))
  }
}

/** What a label must keep off, besides the lines. */
export interface LabelContext {
  cards: readonly Rect[]
  /** `textArea` of each card, in the order of `cards`: made once with the context, not for each check. */
  areas: readonly Rect[]
  /** The name band of every group. */
  bands: readonly Rect[]
  /** The pills placed so far, each with the room of `LABEL_GROWTH`. */
  taken: Pills
  /** The same pills with the room of `LABEL_ROOM`, tried first when given. */
  roomy?: Pills
  /** How much a new pill is grown, about its middle, before it is checked against `taken`. */
  grow?: number
  /** The room on each side of a pill that it looks for first, so its words grow clear of the lines as the map zooms out. */
  spare?: number
  lines: RunIndex
  /** The number the line was added to `lines` under. */
  own: number
  /** What Fit frames: the cards and the group areas. A label outside it would be cut off a fitted map. */
  frame?: Rect
  /** The labels placed so far, as they are painted: a place that keeps clear of them at more zoom levels wins. See `roomAt`. */
  placed?: readonly ShownLabel[]
  /** The group names, each as large as it is drawn as the map zooms out. */
  names?: readonly Rect[]
}

/** A box grown by `k` about its middle. */
const scaled = (box: Rect, k: number): Rect => ({
  x: box.x - (box.width * (k - 1)) / 2,
  y: box.y - (box.height * (k - 1)) / 2,
  width: box.width * k,
  height: box.height * k,
})

const widened = (box: Rect, by = 0): Rect => ({ ...box, x: box.x - by, width: box.width + by * 2 })

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

/** Counts of the work label placement does, for tests to assert on. Each is one integer increment, and nothing reads them in the app. */
export const labelStats = { placements: 0, candidates: 0 }
export function resetLabelStats(): void {
  labelStats.placements = 0
  labelStats.candidates = 0
}

/**
 * True when a pill box keeps clear of every card, every group name band, every other pill, and every line but its own
 * host run. `host` is the run it sits on or beside, `undefined` to count every run of its own line too.
 */
export function labelFits(box: Rect, ctx: LabelContext, host?: Run): boolean {
  return blocker(box, ctx, host) === undefined
}

/** What keeps a pill box from its place, or `undefined` when it is free. */
export function blocker(box: Rect, ctx: LabelContext, host?: Run): 'frame' | 'card' | 'band' | 'label' | 'line' | undefined {
  const f = ctx.frame
  if (f && (box.x < f.x || box.y < f.y || box.x + box.width > f.x + f.width || box.y + box.height > f.y + f.height)) return 'frame'
  for (const a of ctx.areas) if (overlaps(box, a)) return 'card'
  for (const b of ctx.bands) if (overlaps(box, b)) return 'band'
  const grown = ctx.grow && ctx.grow !== 1 ? scaled(box, ctx.grow) : box
  for (const t of ctx.taken.wide) if (overlaps(grown, t)) return 'label'
  return ctx.lines.hits(inflate(box, 2), ctx.own, host) ? 'line' : undefined
}

const ARROW = 14
/** A run's ends keep this much clear for a corner, an arrowhead, or the card. */
const END_CLEAR = 14
/**
 * The places a pill is tried at along a run: every 4px for the first 192px each way from the middle, where a label reads best.
 * A label with no place on its line there tries the rest of each run every 16px, so a crowded middle does not push it off its line.
 */
const NEAR_STEP = 4
const NEAR_REACH = 192
const FAR_STEP = 16
/** A label beside a run has at least this much of its middle over the run. */
const OVERLAP = 12

/** How far a pill beside a run reaches past its ends. */
function overhang(t: number, len: number, along: number): number {
  return Math.max(0, along / 2 - t, t + along / 2 - len)
}

/**
 * Picks where a connection's label goes. It sits on a straight run of its own line, with the line cut around it, or
 * beside a run with its nearest edge a few pixels off. Never across a card, a group name, another label, or another
 * line, so no label can sit between two lines, and never outside the frame Fit shows. When nothing is free the label
 * is held back until the line is hovered.
 */
export function placeLabel(runs: readonly Run[], text: string, ctx: LabelContext): LabelSpot {
  labelStats.placements++
  const sizes = wraps(text)
  const longest = [...runs].sort((p, q) => length(q) - length(p))[0]
  const fallback = (): LabelSpot => {
    const mid = longest ? { x: (longest[0].x + longest[1].x) / 2, y: (longest[0].y + longest[1].y) / 2 } : { x: 0, y: 0 }
    return { ...mid, width: 0, lines: 1, hidden: true }
  }
  if (sizes.length === 0 || runs.length === 0) return fallback()
  // Clear of the room other labels grow into at the title level first, then of the room every label keeps.
  // The usual wrap first in each. Another wrap wins only where it shows at more zoom levels: a narrower pill fits a
  // short gap between two cards side by side, and one line fits a short gap between two cards one above the other.
  // All of it with room to spare at the sides, and only a label with no place then goes without.
  const tiers = labelSpare().flatMap((spare): LabelContext[] => {
    const tier = { ...ctx, spare }
    return ctx.roomy ? [{ ...tier, taken: ctx.roomy, grow: LABEL_ROOM }, tier] : [tier]
  })
  const pick = (tier: LabelContext, sides: readonly number[], widest = Infinity) => {
    let best: { spot: LabelSpot; beside: boolean; room: number } | undefined
    for (const size of sizes) {
      if (size.width > widest) continue
      const placed = placeSized(runs, size, tier, sides)
      if (!placed) continue
      const room = tenths(roomAt(placed.spot, tier))
      if (!best || room > best.room) best = { ...placed, room }
      if (room >= tenths(LABEL_ROOM)) break
    }
    return best
  }
  let best: ReturnType<typeof pick>
  for (const tier of tiers) {
    best = pick(tier, ON_OR_BESIDE)
    if (best) {
      ctx = { ...ctx, spare: tier.spare ?? 0 }
      break
    }
  }
  if (!best) return fallback()
  if (!best.beside) return best.spot
  // A label beside its line reads as loose. A place on the line, free of the room every label keeps, wins while it shows
  // most of the way out to the far view. Only a pill no wider than the one beside the line moves, so the labels placed
  // after it keep the room across that they had.
  const on = pick(ctx, ON_ONLY, best.spot.width)
  return on && on.room >= tenths(ON_LINE_ROOM) ? on.spot : best.spot
}

/** The sides of a run a label is tried on: on the run (0), then beside it on each side. */
const ON_OR_BESIDE: readonly number[] = [0, 1, -1]
const ON_ONLY: readonly number[] = [0]
/**
 * A place on its line that stays shown out to this scale beats a place beside the line: down to a zoom of about 55
 * percent, most of the way out to the far view.
 */
const ON_LINE_ROOM = 1.8

/** A scale in whole tenths, as the map steps it, up to `LABEL_ROOM`. */
const tenths = (scale: number) => Math.floor(Math.min(scale, LABEL_ROOM) * 10 + 1e-6)

/** The best place for a pill of this size on (side 0) or beside the runs, and whether it is beside, or `undefined` when none is free. */
function placeSized(
  runs: readonly Run[],
  size: { lines: number; width: number },
  ctx: LabelContext,
  sides: readonly number[],
): { spot: LabelSpot; beside: boolean } | undefined {
  const height = pillHeight(size.lines)
  const last = runs[runs.length - 1] as Run
  const end = last[1]
  const arrow: Rect = { x: end.x - ARROW, y: end.y - ARROW, width: ARROW * 2, height: ARROW * 2 }

  // Distance along the line to the middle of it: labels prefer the middle.
  const total = runs.reduce((sum, r) => sum + length(r), 0)
  let best: { spot: LabelSpot; cost: number; beside: boolean } | undefined
  /**
   * Tries the pill at each place along each straight run, outward from the middle of the run: on it (side 0) or beside it.
   * `near` tries every 4px up to `NEAR_REACH` from the middle; otherwise it tries every 16px from there, and each end of the run.
   */
  const sweep = (sides: readonly number[], near: boolean) => {
    let walked = 0
    runs.forEach((run, k) => {
      const [a, b] = run
      const len = length(run)
      const before = walked
      walked += len
      const level = a.y === b.y
      if (!level && a.x !== b.x) return
      const dir = level ? Math.sign(b.x - a.x) : Math.sign(b.y - a.y)
      const along = level ? size.width : height
      const across = level ? height : size.width
      // The pill lies on the run, with the line visible for a few pixels on each side, or beside it. Beside, it may reach
      // past an end of the run, as long as its middle is over the run and nothing is in the way.
      for (const side of sides) {
        const lo = side === 0 ? along / 2 + 10 + END_CLEAR : OVERLAP
        const hi = side === 0 ? len - lo - ARROW * (k === runs.length - 1 ? 1 : 0) : len - lo
        if (hi < lo) continue
        const centre = Math.min(hi, Math.max(lo, len / 2))
        const tryAt = (t: number) => {
          const px = a.x + (level ? dir * t : 0)
          const py = a.y + (level ? 0 : dir * t)
          const shift = side === 0 ? 0 : side * (across / 2 + LABEL_GAP)
          const cx = px + (level ? 0 : shift)
          const cy = py + (level ? shift : 0)
          const box: Rect = { x: cx - size.width / 2, y: cy - height / 2, width: size.width, height }
          if (overlaps(box, arrow)) return
          labelStats.candidates++
          // Beside the run, the box and the run bound a strip that no other line may cross either.
          if (!labelFits(widened(side === 0 ? box : reaching(box, px, py), ctx.spare), ctx, run)) return
          const mid = before + t
          const cost =
            (side === 0 ? 0 : 40) +
            (level ? 0 : 12) +
            Math.abs(mid - total / 2) / 12 +
            (k === runs.length - 1 ? 6 : 0) +
            (side === 0 ? 0 : overhang(t, len, along) / 4) +
            crowding(box, ctx) +
            lostScale(roomAt({ x: cx, y: cy, width: size.width, lines: size.lines }, ctx))
          if (!best || cost < best.cost) best = { spot: { x: cx, y: cy, width: size.width, lines: size.lines }, cost, beside: side !== 0 }
        }
        if (near) {
          for (let d = 0; d <= NEAR_REACH && (centre + d <= hi || centre - d >= lo); d += NEAR_STEP)
            for (let sign = 1; sign >= (d === 0 ? 1 : -1); sign -= 2) {
              const t = centre + sign * d
              if (t >= lo && t <= hi) tryAt(t)
            }
          continue
        }
        // Past the near reach, to each end of the run, and on the end itself when the last step would pass it.
        for (let d = NEAR_REACH + FAR_STEP; centre + d - FAR_STEP < hi || centre - d + FAR_STEP > lo; d += FAR_STEP) {
          if (centre + d - FAR_STEP < hi && Math.min(centre + d, hi) > centre + NEAR_REACH) tryAt(Math.min(centre + d, hi))
          if (centre - d + FAR_STEP > lo && Math.max(centre - d, lo) < centre - NEAR_REACH) tryAt(Math.max(centre - d, lo))
        }
      }
    })
  }
  sweep(sides, true)
  // A label that found no place on its line near the middle of a run tries the rest of each long run before it sits beside one.
  if (!best || best.beside) sweep([0], false)
  return best && { spot: best.spot, beside: best.beside }
}

/**
 * What a place costs for the zoom levels at which its label would cover a card, a group name or another label, and so is
 * not drawn: each tenth of scale
 * lost below `LABEL_ROOM` costs as much as a few steps away from the middle of the line, so of two places on a line the
 * one that shows at more zoom levels wins, but a label does not leave its line for a tenth.
 */
const LOST_TENTH = 12
function lostScale(room: number): number {
  return Math.max(0, LABEL_ROOM - Math.max(1, room)) * 10 * LOST_TENTH
}

/**
 * Where a label could only keep the room every label keeps, the cost of how far it grows into the others at the low end
 * of the title level: the shared area of the two grown pills, so the place that clashes least wins.
 */
function crowding(box: Rect, ctx: LabelContext): number {
  if (!ctx.roomy || ctx.grow) return 0
  const grown = scaled(box, LABEL_ROOM)
  let area = 0
  for (const r of ctx.roomy.boxes) {
    const w = Math.min(grown.x + grown.width, r.x + r.width) - Math.max(grown.x, r.x)
    const h = Math.min(grown.y + grown.height, r.y + r.height) - Math.max(grown.y, r.y)
    if (w > 0 && h > 0) area += w * h
  }
  return area / 40
}

/** The box and the point on its line that it sits beside: everything between them counts as under the label. */
function reaching(box: Rect, x: number, y: number): Rect {
  const x0 = Math.min(box.x, x)
  const y0 = Math.min(box.y, y)
  return { x: x0, y: y0, width: Math.max(box.x + box.width, x) - x0, height: Math.max(box.y + box.height, y) - y0 }
}

function length(run: Run): number {
  return Math.abs(run[1].x - run[0].x) + Math.abs(run[1].y - run[0].y)
}

/**
 * The scales a label is drawn at away from the far view, in tenths: `labelScale` gives 1 at full size and grows in
 * tenths as the map zooms out, up to `LABEL_ROOM` just above the far view.
 */
export const LABEL_STEPS: readonly number[] = Array.from({ length: Math.round(LABEL_ROOM * 10) - 9 }, (_, i) => 10 + i)

/** The room a painted label keeps from a card, a group name, and another label, in pixels on screen. */
export const LABEL_CLEAR = 4
/** The height of a line of words in the font, before the cutout's padding: its content area. */
const wordsHeight = () => labelSize() * 1.22
/** The cutout pads the words this much on the left and right, and `labelCutY` above and below (`.cutout` in RelationshipEdge.module.css). */
const CUT_X = 4

/**
 * What a label paints at a scale: its words on their cutout, about the middle of the pill. The pill's own padding is not
 * scaled and paints nothing, so a label takes less room than its pill.
 */
export function paintedRect(spot: { x: number; y: number; width: number; lines: number }, scale: number): Rect {
  const width = Math.max(0, spot.width - pillPad()) * scale + CUT_X * 2
  const height = ((spot.lines - 1) * LINE_HEIGHT + wordsHeight()) * scale + labelCutY() * 2
  return { x: spot.x - width / 2, y: spot.y - height / 2, width, height }
}

/**
 * The largest scale at which a label painted at this spot keeps `LABEL_CLEAR` from every card. A card at a gap `g` from
 * the middle of the label is reached when half the painted label and its clear room grow past `g`, on both axes at once.
 */
export function roomAmongCards(spot: { x: number; y: number; width: number; lines: number }, cards: readonly Rect[]): number {
  const words = Math.max(0, spot.width - pillPad())
  // Half the painted label and its clear room, as `k * scale + c`.
  const kx = words / 2 + LABEL_CLEAR
  const ky = ((spot.lines - 1) * LINE_HEIGHT + wordsHeight()) / 2 + LABEL_CLEAR
  let room = Infinity
  for (const c of cards) {
    const gapX = Math.abs(spot.x - (c.x + c.width / 2)) - c.width / 2
    const gapY = Math.abs(spot.y - (c.y + c.height / 2)) - c.height / 2
    room = Math.min(room, Math.max((gapX - CUT_X) / kx, (gapY - labelCutY()) / ky))
  }
  return room
}

/**
 * The largest scale at which a label painted at this spot keeps `LABEL_CLEAR` from every card, every group name at its
 * largest, and every label placed so far as both grow. Two labels grow toward each other, so their gap closes as fast as
 * both halves and the clear room grow.
 */
export function roomAt(spot: ShownLabel, ctx: Pick<LabelContext, 'cards' | 'names' | 'placed'>): number {
  let room = roomAmongCards(spot, ctx.cards)
  if (ctx.names && ctx.names.length > 0) room = Math.min(room, roomAmongCards(spot, ctx.names))
  if (!ctx.placed) return room
  const half = halfWords(spot)
  for (const other of ctx.placed) {
    const o = halfWords(other)
    const byX = (Math.abs(spot.x - other.x) - CUT_X * 2) / (half.x + o.x + LABEL_CLEAR)
    const byY = (Math.abs(spot.y - other.y) - labelCutY() * 2) / (half.y + o.y + LABEL_CLEAR)
    room = Math.min(room, Math.max(byX, byY))
  }
  return room
}

/** Half the painted words of a label at scale 1, without the cutout's padding, which does not grow. */
function halfWords(spot: ShownLabel): { x: number; y: number } {
  return { x: Math.max(0, spot.width - pillPad()) / 2, y: ((spot.lines - 1) * LINE_HEIGHT + wordsHeight()) / 2 }
}

/** One shown label, for `stepsWithoutRoom`. */
export interface ShownLabel {
  x: number
  y: number
  width: number
  lines: number
}

/**
 * The scales, in tenths (`LABEL_STEPS`), at which each label has no room: its painted words, with `LABEL_CLEAR` around
 * them, would cover a card, a group name, or a label shown before it. A label is checked against the ones before it in
 * the list, so of two that would touch, the first one shows. `names` gives the painted name of each group at a scale.
 * The labels and names are all drawn about fixed points, so this is worked out once per build, never per frame.
 */
export function stepsWithoutRoom(labels: readonly ShownLabel[], cards: readonly Rect[], names: readonly ((scale: number) => Rect)[]): number[][] {
  const top = (LABEL_STEPS[LABEL_STEPS.length - 1] as number) / 10
  const clear = LABEL_CLEAR * top
  const widest = labels.map((l) => inflate(paintedRect(l, top), clear))
  const nameMost = names.map((n) => n(top))
  // What each label could reach at the largest scale, so each step reads only those.
  const near = labels.map((_, i) => {
    const box = widest[i] as Rect
    return {
      cards: cards.filter((c) => overlaps(box, c)),
      names: names.filter((_, j) => overlaps(box, nameMost[j] as Rect)),
      labels: widest.flatMap((other, j) => (j < i && overlaps(box, other) ? [j] : [])),
    }
  })
  const out: number[][] = labels.map(() => [])
  for (const step of LABEL_STEPS) {
    const scale = step / 10
    const painted = labels.map((l) => paintedRect(l, scale))
    const shown = labels.map(() => false)
    for (const [i, around] of near.entries()) {
      const box = inflate(painted[i] as Rect, LABEL_CLEAR * scale)
      const free =
        !around.cards.some((c) => overlaps(box, c)) &&
        !around.names.some((n) => overlaps(box, n(scale))) &&
        !around.labels.some((j) => shown[j] && overlaps(box, painted[j] as Rect))
      if (free) shown[i] = true
      else (out[i] as number[]).push(step)
    }
  }
  return out
}
