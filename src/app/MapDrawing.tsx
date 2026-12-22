import { clsx } from 'clsx'
import type { CSSProperties } from 'react'
import styles from './MapDrawing.module.css'
import { unpackOutline, type OutlineRect, type PackedOutline } from './outline'

/** The size, in px, that a picture of a map has on a card. It decides whether the cards are big enough to hold their bars. */
const PICTURE = { width: 280, height: 170 }
/** The smallest card, in px on the picture, that still holds the bar of its name. */
const BAR_ROOM = { width: 30, height: 10 }
/** The least a picture shows, in outline units of 4 px. A map of one or two parts stands in the middle of it, and is not blown up to fill it. */
const LEAST = { width: 200, height: 125 }
/** With more lines than this the lines grow fainter in step, so a big map stays calm. */
const CALM_LINES = 16
const FAINTEST = 0.35
/** The rounding of a group, of a card, and of the corner of a line, in px on the picture. */
const ROUND = { group: 5, card: 2.5, line: 5 }

const round = (n: number) => Math.round(n * 10) / 10

/** A box with rounded corners. */
function box({ x, y, w, h }: OutlineRect, radius: number): string {
  const r = round(Math.min(radius, w / 2, h / 2))
  const [across, down] = [round(w - 2 * r), round(h - 2 * r)]
  const turn = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`
  return `M${round(x + r)} ${round(y)}h${across}${turn(r, r)}v${down}${turn(-r, r)}h${-across}${turn(-r, -r)}v${-down}${turn(r, -r)}z`
}

/** The bar of a card that stands for its name. */
const bar = ({ x, y, w, h }: OutlineRect, px: number) => box({ x: x + 5 * px, y: y + h / 2 - px, w: w / 2, h: 2 * px }, px)

/** The corners of a line of the outline, which says each one as M, H, V or L. */
function cornersOf(line: string): { x: number; y: number }[] {
  const corners: { x: number; y: number }[] = []
  let [x, y] = [0, 0]
  for (const [, command, first, second] of line.matchAll(/([MHVL])(-?[\d.]+)(?: (-?[\d.]+))?/g)) {
    if (command === 'V') y = Number(first)
    else x = Number(first)
    if (second !== undefined) y = Number(second)
    corners.push({ x, y })
  }
  return corners
}

/** A line of the outline with its corners rounded, each at most to the middle of its shorter side. */
function soft(line: string, radius: number): string {
  const corners = cornersOf(line)
  return corners
    .map((at, i) => {
      const [before, after] = [corners[i - 1], corners[i + 1]]
      if (!before) return `M${at.x} ${at.y}`
      if (!after) return `L${at.x} ${at.y}`
      const towards = (to: { x: number; y: number }) => {
        const length = Math.hypot(to.x - at.x, to.y - at.y)
        const share = Math.min(radius / length, 0.5)
        return `${round(at.x + (to.x - at.x) * share)} ${round(at.y + (to.y - at.y) * share)}`
      }
      return `L${towards(before)}Q${at.x} ${at.y} ${towards(after)}`
    })
    .join('')
}

/** How much of its ink a line keeps: all of it on a small map, less as the lines grow in number. */
const lineShare = (lines: number): number => Math.max(FAINTEST, Math.min(1, CALM_LINES / Math.max(1, lines)))

/**
 * A miniature of the map from far away, in about ten nodes: a rect for each group, one path for the lines between the groups, one path
 * for all the cards, and one for the bars that stand for their names. The bars are left out when the cards would be too small to hold them.
 * It says nothing to a screen reader: the card that holds it says what it is.
 */
export function MapDrawing({ outline, className }: { outline: PackedOutline; className?: string | undefined }) {
  const o = unpackOutline(outline)
  if (!o) return null
  const width = Math.max(o.width, LEAST.width)
  const height = Math.max(o.height, LEAST.height)
  const view = `${round((o.width - width) / 2)} ${round((o.height - height) / 2)} ${width} ${height}`
  /** One px of the picture, in units of the outline. */
  const px = Math.max(width / PICTURE.width, height / PICTURE.height)
  const smallest = o.cards.reduce((least, c) => ({ w: Math.min(least.w, c.w), h: Math.min(least.h, c.h) }), { w: Infinity, h: Infinity })
  const room = o.cards.length > 0 && smallest.w >= BAR_ROOM.width * px && smallest.h >= BAR_ROOM.height * px
  const style = { '--outline-line-share': lineShare(o.lines.length) } as CSSProperties
  return (
    <svg className={clsx(styles.map, className)} style={style} viewBox={view} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {o.groups.map((g, i) => (
        <rect key={i} data-outline-group="" data-hue={g.hue} x={g.x} y={g.y} width={g.w} height={g.h} rx={round(ROUND.group * px)} />
      ))}
      {o.lines.length > 0 && <path data-outline-lines="" d={o.lines.map((line) => soft(line, ROUND.line * px)).join('')} />}
      {o.cards.length > 0 && <path data-outline-cards="" d={o.cards.map((card) => box(card, ROUND.card * px)).join('')} />}
      {room && <path data-outline-bars="" d={o.cards.map((card) => bar(card, px)).join('')} />}
    </svg>
  )
}
