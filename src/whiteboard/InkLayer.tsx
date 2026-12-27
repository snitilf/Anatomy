import { useReactFlow, useViewportStore, ViewportPortal } from '@xyflow/react'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { takeInHand, type EdgePan, type StartEdgePan } from '../app/inHand'
import { inflate, type Point } from '../layout/geometry'
import { aimOf, arrowAt, REACH, reaimed, ringOf, settled, type Boxes, type Ends } from '../layer/arrow'
import type { Arrow, Mark } from '../layer/model'
import { markBounds, translateMark } from './geometry'
import { Settling } from './Settling'
import { arrowPath, cachedStrokePath, centerLine, inkScale } from './stroke'
import styles from './whiteboard.module.css'

/** How far the pointer must travel before a press on a mark becomes a move. */
const MOVE_SLOP = 3

interface Moving {
  id: string
  dx: number
  dy: number
  /** Where the ends of an arrow would stick if it were let go now. */
  ends?: Ends
  /** The ends that the pointer moves. */
  held?: readonly (keyof Ends)[]
}

interface Handlers {
  interactive: boolean
  movable: boolean
  onOpen(id: string): void
  onPress(event: PointerEvent<SVGGElement>, mark: Mark): void
  onKey(event: KeyboardEvent<SVGGElement>, mark: Mark): void
}

/** The visible ink and the wide invisible line that takes the pointer. Both follow the same outline. */
function shapeOf(mark: Mark, scale: number): { ink: ReactNode; hit: ReactNode } {
  if (mark.kind === 'stroke') {
    return { ink: <path className={styles.pen} d={cachedStrokePath(mark)} />, hit: <path className={styles.hit} d={centerLine(mark.points)} /> }
  }
  if (mark.kind === 'arrow') {
    const d = arrowPath(mark.from, mark.to, scale)
    return { ink: <path className={styles.shape} d={d} />, hit: <path className={styles.hit} d={d} /> }
  }
  const { x, y, width, height } = mark
  const e = { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 }
  return { ink: <ellipse className={styles.shape} {...e} />, hit: <ellipse className={styles.hit} {...e} /> }
}

const InkMark = memo(function InkMark({
  mark,
  name,
  scale,
  drawn,
  selected,
  offset,
  handlers,
}: {
  mark: Mark
  name: string
  /** How much larger the head of an arrow is on a map that is far away. 1 for every other mark, so a zoom does not draw it again. */
  scale: number
  /** The lines that this mark was just made of. It takes their place in a short change. */
  drawn: Tidied['lines'] | undefined
  selected: boolean
  offset: Point | undefined
  handlers: Handlers
}) {
  const { ink, hit } = shapeOf(mark, scale)
  return (
    <g
      className={`${styles.mark} nopan nodrag`}
      data-mark={mark.id}
      data-selected={selected || undefined}
      transform={offset ? `translate(${offset.x} ${offset.y})` : undefined}
      tabIndex={handlers.movable ? 0 : -1}
      role="button"
      aria-label={name}
      aria-pressed={selected}
      onPointerDown={(e) => handlers.onPress(e, mark)}
      // A mark that cannot move takes its click here: its press is left to the map, which pans on a drag.
      onClick={() => handlers.interactive && !handlers.movable && handlers.onOpen(mark.id)}
      onKeyDown={(e) => handlers.onKey(e, mark)}
    >
      {drawn ? (
        <Settling lines={drawn} mark={mark} scale={scale}>
          {ink}
        </Settling>
      ) : (
        ink
      )}
      {hit}
    </g>
  )
})

/** The saved drawings. They change only when the marks do, so a card drag never draws them again. */
const Drawings = memo(function Shapes({
  nameOf,
  marks,
  scale,
  tidied,
  selected,
  moving,
  handlers,
}: {
  /** What a screen reader calls a mark. */
  nameOf(mark: Mark): string
  marks: readonly Mark[]
  scale: number
  tidied: Tidied | undefined
  selected: string | undefined
  moving: Moving | undefined
  handlers: Handlers
}) {
  return (
    <>
      {marks.map((m) => (
        <InkMark
          key={m.id}
          mark={m}
          name={nameOf(m)}
          scale={m.kind === 'arrow' ? scale : 1}
          drawn={tidied?.id === m.id ? tidied.lines : undefined}
          selected={m.id === selected}
          offset={moving?.id === m.id && !moving.ends ? { x: moving.dx, y: moving.dy } : undefined}
          handlers={handlers}
        />
      ))}
    </>
  )
})

/** Radius of the dot at an end of the chosen arrow, and of the place around it that takes the pointer, in screen pixels. */
const END = { dot: 4, hit: 12 } as const

/** The two ends of the chosen arrow, the same size at every zoom. */
function EndHandles({ arrow, onPress }: { arrow: Arrow; onPress(event: PointerEvent<SVGGElement>, arrow: Arrow, end: keyof Ends): void }) {
  const zoom = useViewportStore((s) => s.transform[2])
  return (['from', 'to'] as const).map((end) => (
    <g key={end} className="nopan nodrag" data-end={end} onPointerDown={(e) => onPress(e, arrow, end)}>
      <circle className={styles.end} cx={arrow[end].x} cy={arrow[end].y} r={END.dot / zoom} />
      <circle className={styles.endHit} cx={arrow[end].x} cy={arrow[end].y} r={END.hit / zoom} />
    </g>
  ))
}

/** A clean shape that has just taken the place of lines of the pen. */
export interface Tidied {
  id: string
  /** The mark as the layer holds it. After an undo the layer holds another, which is drawn as it is. */
  mark: Mark
  lines: readonly (readonly Point[])[]
}

export interface InkLayerProps {
  /** What a screen reader calls a mark. */
  nameOf(mark: Mark): string
  marks: readonly Mark[]
  /** Where the parts and the groups are now, also while one is dragged: an arrow follows them. */
  boxes: Boxes
  tidied: Tidied | undefined
  selected: string | undefined
  /** The marks take the pointer: under Select, and under Hand. */
  interactive: boolean
  /** A press can move a mark, and the keyboard reaches it: under Select only. */
  movable: boolean
  /** A press chose this mark. */
  onSelect(id: string): void
  /** A click or a key asked for this mark. */
  onOpen(id: string): void
  onMoved(id: string, mark: Mark): void
  /** The map moves along with an end of an arrow. */
  edgePan?: StartEdgePan
}

/**
 * The pen lines, circles and arrows, in one SVG in board coordinates above the cards.
 * Only the lines take the pointer, through a wide invisible copy of each, so the cards under a circle stay reachable.
 */
export function InkLayer({ nameOf, marks, boxes, tidied, selected, interactive, movable, onSelect, onOpen, onMoved, edgePan }: InkLayerProps) {
  const flow = useReactFlow()
  const scale = useViewportStore((s) => inkScale(s.transform[2]))
  const [moving, setMoving] = useState<Moving | undefined>(undefined)
  const latest = useRef({ onSelect, onOpen, onMoved, selected, movable, marks, boxes })
  useLayoutEffect(() => {
    latest.current = { onSelect, onOpen, onMoved, selected, movable, marks, boxes }
  })
  /** Ends the hold that Escape has on a dragged mark. */
  const release = useRef<() => void>(undefined)
  useEffect(() => () => release.current?.(), [])

  /**
   * Follows the pointer from a press until it is let go. `at` says what a travel in board units does to the mark. With
   * `takesMap` the map moves along at its edges.
   */
  const carry = useCallback(
    (event: PointerEvent<SVGGElement>, id: string, at: (dx: number, dy: number, now: Moving | undefined) => Moving, takesMap = false) => {
      event.stopPropagation()
      const target = event.currentTarget
      target.setPointerCapture(event.pointerId)
      const start = { x: event.clientX, y: event.clientY }
      const from = flow.screenToFlowPosition(start)
      let pan: EdgePan | undefined
      let shift: Moving | undefined
      let cancelled = false
      let inHand: (() => void) | undefined
      const put = (pointer: Point) => {
        const to = flow.screenToFlowPosition(pointer)
        shift = at(Math.round((to.x - from.x) * 10) / 10, Math.round((to.y - from.y) * 10) / 10, shift)
        setMoving(shift)
      }
      const move = (e: globalThis.PointerEvent) => {
        if (cancelled || (!shift && Math.hypot(e.clientX - start.x, e.clientY - start.y) < MOVE_SLOP)) return
        if (!inHand) {
          const taken = takeInHand(() => {
            cancelled = true
            pan?.end(true)
            setMoving(undefined)
          })
          inHand = release.current = () => {
            taken()
            pan?.end()
          }
          if (takesMap) pan = edgePan?.(start, { x: e.clientX, y: e.clientY }, put)
        }
        put({ x: e.clientX, y: e.clientY })
      }
      const done = (e: globalThis.PointerEvent) => {
        target.removeEventListener('pointermove', move)
        target.removeEventListener('pointerup', done)
        target.removeEventListener('pointercancel', done)
        target.releasePointerCapture?.(e.pointerId)
        inHand?.()
        setMoving(undefined)
        if (e.type !== 'pointerup' || cancelled) return
        // A click that moved nothing opens the mark, unless Escape cleared the choice while the button was down.
        if (!shift) {
          if (latest.current.selected === id) latest.current.onOpen(id)
          return
        }
        const current = latest.current.marks.find((m) => m.id === id)
        if (current) latest.current.onMoved(id, current.kind === 'arrow' ? { ...current, ...shift.ends } : translateMark(current, shift.dx, shift.dy))
      }
      target.addEventListener('pointermove', move)
      target.addEventListener('pointerup', done)
      target.addEventListener('pointercancel', done)
    },
    [flow, edgePan],
  )
  const reach = useCallback(() => REACH / flow.getViewport().zoom, [flow])

  const onPress = useCallback(
    (event: PointerEvent<SVGGElement>, mark: Mark) => {
      if (!latest.current.movable || event.button !== 0) return
      latest.current.onSelect(mark.id)
      if (mark.kind !== 'arrow') {
        carry(event, mark.id, (dx, dy) => ({ id: mark.id, dx, dy }))
        return
      }
      // An arrow is carried by the two places that it points at, so a small move keeps it on its parts.
      const [a, b] = [aimOf(mark.from, latest.current.boxes), aimOf(mark.to, latest.current.boxes)]
      carry(event, mark.id, (dx, dy, now) => {
        const { from, to } = now?.ends ?? mark
        const ends = arrowAt({ x: a.x + dx, y: a.y + dy }, { x: b.x + dx, y: b.y + dy }, latest.current.boxes, reach(), { from: from.on, to: to.on })
        return { id: mark.id, dx, dy, ends, held: ['from', 'to'] }
      })
    },
    [carry, reach],
  )
  const onEndPress = useCallback(
    (event: PointerEvent<SVGGElement>, arrow: Arrow, end: keyof Ends) => {
      if (!latest.current.movable || event.button !== 0) return
      // The end goes to the pointer, so what it would stick to is what the pointer is on.
      const start = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY })
      const aim = (dx: number, dy: number, now: Moving | undefined): Moving => {
        const p = { x: start.x + dx, y: start.y + dy }
        return { id: arrow.id, dx, dy, ends: reaimed(arrow, end, p, latest.current.boxes, reach(), (now?.ends ?? arrow)[end].on), held: [end] }
      }
      carry(event, arrow.id, aim, true)
    },
    [carry, flow, reach],
  )
  const onKey = useCallback((event: KeyboardEvent<SVGGElement>, mark: Mark) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    latest.current.onOpen(mark.id)
  }, [])
  const open = useCallback((id: string) => latest.current.onOpen(id), [])
  // Changes only with the tool, so the memoized marks draw again only then.
  const handlers = useMemo<Handlers>(() => ({ interactive, movable, onOpen: open, onPress, onKey }), [interactive, movable, open, onPress, onKey])

  // An arrow is drawn where the boxes are now. Without one that moved, the list stays the same, so nothing is drawn again.
  const drawn = useMemo(() => {
    const placed = marks.map((m) => (m.kind !== 'arrow' ? m : moving?.id === m.id && moving.ends ? { ...m, ...moving.ends } : settled(m, boxes)))
    return placed.every((m, i) => m === marks[i]) ? marks : placed
  }, [marks, boxes, moving])
  const chosen = selected ? drawn.find((m) => m.id === selected) : undefined
  const box = chosen && chosen.kind !== 'arrow' ? markBounds(moving?.id === chosen.id ? translateMark(chosen, moving.dx, moving.dy) : chosen) : undefined

  return (
    <ViewportPortal>
      <svg
        className={styles.ink}
        style={{ '--ink-scale': scale } as CSSProperties}
        data-interactive={interactive || undefined}
        data-movable={movable || undefined}
        aria-label="Drawings"
        role="group"
      >
        {moving?.ends &&
          moving.held?.map((end) => {
            const ring = ringOf(boxes, moving.ends?.[end].on)
            return ring && <rect key={end} className={styles.target} data-on="" {...ring} />
          })}
        {/* A box around an arrow would frame half the map, so the chosen one has a glow along its line. */}
        {chosen?.kind === 'arrow' && <path className={styles.glow} d={arrowPath(chosen.from, chosen.to, scale)} />}
        <Drawings
          nameOf={nameOf}
          marks={drawn}
          scale={scale}
          tidied={tidied && marks.includes(tidied.mark) ? tidied : undefined}
          selected={selected}
          moving={moving}
          handlers={handlers}
        />
        {box && <rect className={styles.selection} {...inflate(box, 6)} rx={4} />}
        {chosen?.kind === 'arrow' && movable && <EndHandles arrow={chosen} onPress={onEndPress} />}
      </svg>
    </ViewportPortal>
  )
}
