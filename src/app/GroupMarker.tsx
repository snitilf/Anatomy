import { clsx } from 'clsx'
import { memo, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { groupRects, type GroupRects } from '../layout/groupRects'
import { TILE_SIZES, tileRects, type TileName } from '../layout/tileMap'
import styles from './GroupMarker.module.css'
import type { MarkerTarget } from './markerTarget'
import { useAppStore } from './store'

export interface GroupMarkerProps {
  target: MarkerTarget
  size?: TileName
  className?: string | undefined
}

const NO_CARDS: GroupRects = { byGroup: new Map(), ungrouped: [] }
const NONE = {}

/**
 * The cards of every group where the map draws them. The answer changes only when the board, or a place or a size on the map,
 * changes. A note, a selection or a walkthrough step does not draw a marker again, and a card in the hand of the user does not
 * either: the layer takes the new place when the card is dropped.
 */
function useGroupRects(): GroupRects {
  const { board, positions, sizes, placed } = useAppStore(
    useShallow((s) => ({ board: s.board, positions: s.layer?.positions, sizes: s.layer?.sizes, placed: s.layer?.placed })),
  )
  return useMemo(
    () => (board ? groupRects(board, { positions: positions ?? NONE, sizes: sizes ?? NONE, placed }) : NO_CARDS),
    [board, positions, sizes, placed],
  )
}

/** The plus of the user's own parts, centered, on whole pixels. */
function Plus({ x, y, arm }: { x: number; y: number; arm: number }) {
  return <path className={styles.plus} d={`M${x - arm} ${y}H${x + arm}M${x} ${y - arm}V${y + arm}`} />
}

interface TileProps {
  form: MarkerTarget['form']
  size: TileName
  /** The parts of the group, as the map draws them. A tile draws its own cards from them. */
  parts: GroupRects['ungrouped'] | undefined
}

/** The frame of a tile and its cards. The frame is a line at half a pixel, so it is sharp at 1x and at 2x. */
function Tile({ form, size, parts }: TileProps) {
  const { w, h } = TILE_SIZES[size]
  const cards = useMemo(() => (parts ? tileRects(parts, TILE_SIZES[size]).rects : []), [parts, size])
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} focusable="false">
      <rect className={styles.ground} x={0.5} y={0.5} width={w - 1} height={h - 1} rx={size === 'head' ? 5 : 4} />
      {form === 'yours' ? (
        <Plus x={w / 2} y={h / 2} arm={3} />
      ) : (
        cards.map((c, i) => <rect key={i} className={styles.card} x={c.x} y={c.y} width={c.w} height={c.h} rx={Math.min(1, c.h / 2)} />)
      )}
    </svg>
  )
}

/** The tile of a group or of the ungrouped parts reads the cards of the map. The user's parts have no map, so they read nothing. */
function Placed({ target, size }: { target: MarkerTarget; size: TileName }) {
  const rects = useGroupRects()
  const parts = target.form === 'group' ? rects.byGroup.get(target.id) : target.form === 'ungrouped' ? rects.ungrouped : undefined
  return <Tile form={target.form} size={size} parts={parts} />
}

/**
 * The mark beside the name of a group: the group in small, its parts at their places on the map, in the tint and the edge of the
 * group area. The name stands beside it, so a screen reader skips the mark.
 * Parts with no group have a broken line and no tint. The parts the user added have a plus in the color of the user and the dash of the
 * user's own cards.
 */
function GroupMarkerView({ target, size = 'list', className }: GroupMarkerProps) {
  return (
    <span
      className={clsx(styles.box, className)}
      data-group-marker=""
      data-form={target.form}
      data-size={size}
      data-hue={target.form === 'group' ? target.hue : undefined}
      aria-hidden="true"
    >
      {target.form === 'yours' ? <Tile form="yours" size={size} parts={undefined} /> : <Placed target={target} size={size} />}
    </span>
  )
}

const sameTarget = (a: MarkerTarget, b: MarkerTarget) => a.form === b.form && (a.form !== 'group' || (b.form === 'group' && a.id === b.id && a.hue === b.hue))

/** Callers make a new target on every render, so the marker compares what the target says. */
export const GroupMarker = memo(GroupMarkerView, (a, b) => sameTarget(a.target, b.target) && a.size === b.size && a.className === b.className)
