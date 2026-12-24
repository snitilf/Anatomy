import { overlaps, type Point, type Rect } from '../layout/geometry'
import { paintedRect, type LabelSpot } from './labelPlacement'
import { textWidth } from './textMeasure'

/** The bead of a revision on a line, across, at label scale 1. Matches `RevisionMark.module.css`. */
export const BEAD = 16
/** The room between a bead and its label, on screen. */
const LABEL_CLEAR = 6
/** The room between a bead and a card: its ring. */
const CARD_CLEAR = 2
/** How far the arrowhead reaches back along its line at label scale 1, and the ring of the bead. */
const ARROW = 8 + 2
/** The path is read this finely, in map units. */
const STEP = 2

/** The points along a path of `M`, `L`, `Q` and `C` commands, no farther apart than `STEP`. */
function sample(d: string): Point[] {
  const points: Point[] = []
  let at: Point = { x: 0, y: 0 }
  for (const [, command, rest] of d.matchAll(/([MLQC])([^MLQC]*)/g)) {
    const n = (rest as string)
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    const controls: Point[] = [at]
    for (let i = 0; i + 1 < n.length; i += 2) controls.push({ x: n[i] as number, y: n[i + 1] as number })
    const end = controls.at(-1) as Point
    if (command === 'M') points.push(end)
    else {
      const length = controls.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - (controls[i] as Point).x, p.y - (controls[i] as Point).y), 0)
      const steps = Math.max(1, Math.ceil(length / STEP))
      for (let k = 1; k <= steps; k++) points.push(bezier(controls, k / steps))
    }
    at = end
  }
  return points
}

function bezier(controls: readonly Point[], t: number): Point {
  let list = controls
  while (list.length > 1)
    list = list.slice(1).map((p, i) => {
      const q = list[i] as Point
      return { x: q.x + (p.x - q.x) * t, y: q.y + (p.y - q.y) * t }
    })
  return list[0] as Point
}

/** How far a point is from a box. Zero inside it. */
const gap = (p: Point, r: Rect) => Math.hypot(Math.max(r.x - p.x, 0, p.x - r.x - r.width), Math.max(r.y - p.y, 0, p.y - r.y - r.height))

/**
 * Where the bead of a line sits: always a point of the line's own path. Beside a label, the place nearest to it that keeps
 * off the label, the cards, and the arrowhead, and of two such places the one nearer the start of the line. With no label
 * on the map, the clear place nearest the middle of the path. A line with no clear place keeps its mark, as far off the
 * cards as the path allows. `scale` is the label scale the map draws the bead and the label at.
 * It reads the whole path against every card, so it is for the few lines that carry a mark.
 */
export function beadPlace(path: string, { label, cards, scale }: { label?: Rect | undefined; cards: readonly Rect[]; scale: number }): Point {
  const points = sample(path)
  const along = [0]
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as Point
    const q = points[i] as Point
    along.push((along[i - 1] as number) + Math.hypot(q.x - p.x, q.y - p.y))
  }
  const length = along.at(-1) as number
  const radius = (BEAD / 2) * scale
  const room = (p: Point) => Math.min(Infinity, ...cards.map((c) => gap(p, c)))
  const middle = (i: number) => Math.abs((along[i] as number) - length / 2)
  const all = points.map((_, i) => i)
  const offCards = all.filter((i) => room(points[i] as Point) >= radius + CARD_CLEAR * scale)
  const clear = offCards.filter((i) => length - (along[i] as number) >= radius + ARROW * scale)
  const least = (list: readonly number[], cost: (i: number) => number) => list.reduce((a, b) => (cost(b) < cost(a) ? b : a))
  if (label) {
    const off = (i: number) => gap(points[i] as Point, label)
    const beside = clear.filter((i) => off(i) >= radius + LABEL_CLEAR * scale)
    if (beside.length > 0) {
      // Both sides of a label are as near as each other, within one step of the path: the first of them is taken.
      const nearest = off(least(beside, off))
      return points[beside.find((i) => off(i) <= nearest + STEP) as number] as Point
    }
    // A short line has no such place. The bead gives up room to a card, then to the arrowhead, before it covers a word.
    const apart = all.filter((i) => off(i) >= radius)
    if (apart.length > 0) {
      const short = apart.filter((i) => length - (along[i] as number) >= radius + ARROW * scale)
      const into = (i: number) => Math.max(0, radius - room(points[i] as Point))
      return points[least(short.length > 0 ? short : apart, (i) => into(i) * length + off(i))] as Point
    }
  }
  const free = clear.length > 0 ? clear : offCards
  return points[free.length > 0 ? least(free, middle) : least(all, (i) => -room(points[i] as Point) * length + middle(i))] as Point
}

/** The scales a label is drawn at, from the full level down to the far end of the title level. */
const WORD_SCALES = [1, 1.2, 1.4, 1.6, 1.8, 2, 2.2]

/**
 * Whether the open word of a removed part goes to the bottom right corner of its ghost, and not to the top right. The word
 * is always open, and the words of a line may run over a ghost, so it takes the corner that stays free at more scales.
 */
export function wordAtFoot(ghost: Rect, word: string, labels: readonly LabelSpot[], cards: readonly Rect[]): boolean {
  const width = BEAD + textWidth(word, 'label') + 8
  const met = (foot: boolean) =>
    WORD_SCALES.filter((scale) => {
      const box = {
        x: ghost.x + ghost.width + (BEAD / 2) * scale - width * scale,
        y: ghost.y + (foot ? ghost.height : 0) - (BEAD / 2) * scale,
        width: width * scale,
        height: BEAD * scale,
      }
      return labels.some((l) => overlaps(box, paintedRect(l, scale))) || cards.some((c) => overlaps(box, c))
    }).length
  const top = met(false)
  return top > 0 && met(true) < top
}
