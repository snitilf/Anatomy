import { useReactFlow, ViewportPortal } from '@xyflow/react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { takeInHand } from '../app/inHand'
import { inflate, type Point } from '../layout/geometry'
import { MARK_WORDS } from '../layer/markWords'
import type { Mark } from '../layer/model'
import { markBounds, translateMark } from './geometry'
import { cachedStrokePath, centerLine } from './stroke'
import styles from './whiteboard.module.css'

/** How far the pointer must travel before a press on a mark becomes a move. */
const MOVE_SLOP = 3

interface Moving {
  id: string
  dx: number
  dy: number
}

interface Handlers {
  interactive: boolean
  movable: boolean
  onSelect(id: string): void
  onPress(event: PointerEvent<SVGGElement>, mark: Mark): void
  onKey(event: KeyboardEvent<SVGGElement>, mark: Mark): void
}

/** The visible ink and the wide invisible line that takes the pointer. Both follow the same outline. */
function shapeOf(mark: Mark): { ink: ReactNode; hit: ReactNode } {
  if (mark.kind === 'stroke') {
    return { ink: <path className={styles.pen} d={cachedStrokePath(mark)} />, hit: <path className={styles.hit} d={centerLine(mark.points)} /> }
  }
  const { x, y, width, height } = mark
  const e = { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2 }
  return { ink: <ellipse className={styles.shape} {...e} />, hit: <ellipse className={styles.hit} {...e} /> }
}

const InkMark = memo(function InkMark({ mark, selected, offset, handlers }: { mark: Mark; selected: boolean; offset: Point | undefined; handlers: Handlers }) {
  const { ink, hit } = shapeOf(mark)
  return (
    <g
      className={`${styles.mark} nopan nodrag`}
      data-mark={mark.id}
      data-selected={selected || undefined}
      transform={offset ? `translate(${offset.x} ${offset.y})` : undefined}
      tabIndex={handlers.movable ? 0 : -1}
      role="button"
      aria-label={MARK_WORDS[mark.kind]}
      aria-pressed={selected}
      onPointerDown={(e) => handlers.onPress(e, mark)}
      // A mark that cannot move takes its click here: its press is left to the map, which pans on a drag.
      onClick={() => handlers.interactive && !handlers.movable && handlers.onSelect(mark.id)}
      onKeyDown={(e) => handlers.onKey(e, mark)}
    >
      {ink}
      {hit}
    </g>
  )
})

/** The saved drawings. They change only when the marks do, so a card drag never draws them again. */
const Drawings = memo(function Shapes({
  marks,
  selected,
  moving,
  handlers,
}: {
  marks: readonly Mark[]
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
          selected={m.id === selected}
          offset={moving?.id === m.id ? { x: moving.dx, y: moving.dy } : undefined}
          handlers={handlers}
        />
      ))}
    </>
  )
})

export interface InkLayerProps {
  marks: readonly Mark[]
  selected: string | undefined
  /** The marks take the pointer: under Select, and under Hand. */
  interactive: boolean
  /** A press can move a mark, and the keyboard reaches it: under Select only. */
  movable: boolean
  onSelect(id: string): void
  onMoved(id: string, mark: Mark): void
  /** Drawn on top of the marks, in board coordinates: the end handles of the selection. */
  children?: ReactNode
}

/**
 * The pen lines and circles, in one SVG in board coordinates above the cards.
 * Only the lines take the pointer, through a wide invisible copy of each, so the cards under a circle stay reachable.
 */
export function InkLayer({ marks, selected, interactive, movable, onSelect, onMoved, children }: InkLayerProps) {
  const flow = useReactFlow()
  const [moving, setMoving] = useState<Moving | undefined>(undefined)
  const latest = useRef({ onSelect, onMoved, movable, marks })
  useLayoutEffect(() => {
    latest.current = { onSelect, onMoved, movable, marks }
  })
  /** Ends the hold that Escape has on a dragged mark. */
  const release = useRef<() => void>(undefined)
  useEffect(() => () => release.current?.(), [])

  const onPress = useCallback(
    (event: PointerEvent<SVGGElement>, mark: Mark) => {
      if (!latest.current.movable || event.button !== 0) return
      event.stopPropagation()
      latest.current.onSelect(mark.id)
      const target = event.currentTarget
      target.setPointerCapture(event.pointerId)
      const start = { x: event.clientX, y: event.clientY }
      const zoom = flow.getViewport().zoom
      let shift: Moving | undefined
      let cancelled = false
      let inHand: (() => void) | undefined
      const move = (e: globalThis.PointerEvent) => {
        const dx = (e.clientX - start.x) / zoom
        const dy = (e.clientY - start.y) / zoom
        if (cancelled || (!shift && Math.hypot(e.clientX - start.x, e.clientY - start.y) < MOVE_SLOP)) return
        inHand ??= release.current = takeInHand(() => {
          cancelled = true
          setMoving(undefined)
        })
        shift = { id: mark.id, dx: Math.round(dx * 10) / 10, dy: Math.round(dy * 10) / 10 }
        setMoving(shift)
      }
      const done = (e: globalThis.PointerEvent) => {
        target.removeEventListener('pointermove', move)
        target.removeEventListener('pointerup', done)
        target.removeEventListener('pointercancel', done)
        target.releasePointerCapture?.(e.pointerId)
        inHand?.()
        setMoving(undefined)
        if (e.type === 'pointerup' && shift && !cancelled) {
          const current = latest.current.marks.find((m) => m.id === mark.id)
          if (current) latest.current.onMoved(mark.id, translateMark(current, shift.dx, shift.dy))
        }
      }
      target.addEventListener('pointermove', move)
      target.addEventListener('pointerup', done)
      target.addEventListener('pointercancel', done)
    },
    [flow],
  )
  const onKey = useCallback((event: KeyboardEvent<SVGGElement>, mark: Mark) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    latest.current.onSelect(mark.id)
  }, [])
  const select = useCallback((id: string) => latest.current.onSelect(id), [])
  // Changes only with the tool, so the memoized marks draw again only then.
  const handlers = useMemo<Handlers>(() => ({ interactive, movable, onSelect: select, onPress, onKey }), [interactive, movable, select, onPress, onKey])

  const chosen = selected ? marks.find((m) => m.id === selected) : undefined
  const box = chosen ? markBounds(moving?.id === chosen.id ? translateMark(chosen, moving.dx, moving.dy) : chosen) : undefined

  return (
    <ViewportPortal>
      <svg className={styles.ink} data-interactive={interactive || undefined} aria-label="Drawings" role="group">
        <Drawings marks={marks} selected={selected} moving={moving} handlers={handlers} />
        {box && <rect className={styles.selection} {...inflate(box, 6)} rx={4} />}
        {children}
      </svg>
    </ViewportPortal>
  )
}
