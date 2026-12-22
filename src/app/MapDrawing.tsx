import { clsx } from 'clsx'
import type { CSSProperties } from 'react'
import styles from './MapDrawing.module.css'
import { unpackOutline, type OutlineRect, type PackedOutline } from './outline'

/** The size, in px, that a picture of a map has on a card. It decides whether the cards are big enough to hold their bars. */
const PICTURE = { width: 280, height: 170 }
/** The smallest card, in px on the picture, that still holds its two name bars. */
const BAR_ROOM = { width: 30, height: 10 }
/** The least a picture shows, in outline units of 4 px. A map of one or two parts stands in the middle of it, and is not blown up to fill it. */
const LEAST = { width: 200, height: 125 }
/** With more parts than this the lines grow fainter in step, so a big map stays calm. */
const CALM_PARTS = 16
const FAINTEST = 0.35

const round = (n: number) => Math.round(n * 10) / 10

const box = ({ x, y, w, h }: OutlineRect) => `M${round(x)} ${round(y)}h${round(w)}v${round(h)}h${-round(w)}z`

/** The two bars of a card that stand for its name and its words, as boxes. */
function bars({ x, y, w, h }: OutlineRect): string {
  const inset = Math.max(1, w * 0.08)
  return [
    box({ x: x + inset, y: y + h * 0.28, w: w * 0.5, h: Math.max(1, h * 0.13) }),
    box({ x: x + inset, y: y + h * 0.56, w: w * 0.7, h: Math.max(0.8, h * 0.1) }),
  ].join('')
}

/** How much of its ink a line keeps: all of it on a small map, less as the parts grow in number. */
const lineShare = (parts: number): number => Math.max(FAINTEST, Math.min(1, CALM_PARTS / Math.max(1, parts)))

/**
 * A miniature of the real map, in about ten nodes: a rect for each group, one path for all the lines, one path for all the
 * cards, and one for the bars that stand for their names. The bars are left out when the cards would be too small to hold them.
 * It says nothing to a screen reader: the card that holds it says what it is.
 */
export function MapDrawing({ outline, className }: { outline: PackedOutline; className?: string | undefined }) {
  const o = unpackOutline(outline)
  if (!o) return null
  const width = Math.max(o.width, LEAST.width)
  const height = Math.max(o.height, LEAST.height)
  const view = `${round((o.width - width) / 2)} ${round((o.height - height) / 2)} ${width} ${height}`
  const scale = Math.min(PICTURE.width / width, PICTURE.height / height)
  const smallest = o.cards.reduce((least, c) => ({ w: Math.min(least.w, c.w), h: Math.min(least.h, c.h) }), { w: Infinity, h: Infinity })
  const room = o.cards.length > 0 && smallest.w * scale >= BAR_ROOM.width && smallest.h * scale >= BAR_ROOM.height
  const style = { '--outline-line-share': lineShare(o.parts) } as CSSProperties
  return (
    <svg className={clsx(styles.map, className)} style={style} viewBox={view} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {o.groups.map((g, i) => (
        <rect key={i} data-outline-group="" data-hue={g.hue} x={g.x} y={g.y} width={g.w} height={g.h} rx={2.5} />
      ))}
      {o.lines.length > 0 && <path data-outline-lines="" d={o.lines.join('')} />}
      {o.cards.length > 0 && <path data-outline-cards="" d={o.cards.map(box).join('')} />}
      {room && <path data-outline-bars="" d={o.cards.map(bars).join('')} />}
    </svg>
  )
}
