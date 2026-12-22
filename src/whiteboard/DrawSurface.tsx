import { useReactFlow, ViewportPortal } from '@xyflow/react'
import { useEffect, useRef, type PointerEvent } from 'react'
import { takeInHand } from '../app/inHand'
import type { Point } from '../layout/geometry'
import { simplifyStroke } from '../layer/edits'
import type { Mark } from '../layer/model'
import { dragBox } from './geometry'
import { strokePath } from './stroke'
import type { Tool } from './tools'
import styles from './whiteboard.module.css'

/** A press that moves less than this, in screen pixels, is a click. */
const CLICK_PX = 4
/** The size of a circle made by a click with no drag: wide enough to go round a few words. */
const CLICK_CIRCLE = { width: 160, height: 96 } as const

/** A mark as drawn, before it has an ID and a date. */
export type Drawn = { [K in Mark['kind']]: Omit<Extract<Mark, { kind: K }>, 'id' | 'createdAt'> }[Mark['kind']]

interface Gesture {
  pointer: number
  start: Point
  startScreen: Point
  last: Point
  shift: boolean
  points: Point[]
  frame: number
  /** Escape dropped it. The pointer may still be down, and its moves and its release then do nothing. */
  dropped?: boolean
  release?: () => void
}

/**
 * Takes the pointer while a drawing tool is in use. The line or circle in progress is kept in a ref and drawn once per
 * frame by setting attributes, never through React state. Letting go hands the result to `onDrawn` once.
 * The wheel and a pinch zoom, as on the map itself. The wheel never reaches the surface: the map takes it first.
 */
export function DrawSurface({ tool, onDrawn }: { tool: Tool; onDrawn: (drawn: Drawn) => void }) {
  const flow = useReactFlow()
  const gesture = useRef<Gesture | undefined>(undefined)
  const pen = useRef<SVGPathElement>(null)
  const circle = useRef<SVGPathElement>(null)

  useEffect(
    () => () => {
      if (!gesture.current) return
      cancelAnimationFrame(gesture.current.frame)
      gesture.current.release?.()
    },
    [],
  )

  const toBoard = (e: { clientX: number; clientY: number }) => flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })

  const draw = () => {
    const g = gesture.current
    if (!g) return
    g.frame = 0
    if (tool === 'pen') {
      pen.current?.setAttribute('d', strokePath(g.points, false))
      return
    }
    const b = dragBox(g.start, g.last, g.shift)
    circle.current?.setAttribute(
      'd',
      `M${b.x},${b.y + b.height / 2}a${b.width / 2},${b.height / 2} 0 1,0 ${b.width},0a${b.width / 2},${b.height / 2} 0 1,0 ${-b.width},0Z`,
    )
  }
  const schedule = () => {
    const g = gesture.current
    if (g && g.frame === 0) g.frame = requestAnimationFrame(draw)
  }
  const clear = () => {
    pen.current?.setAttribute('d', '')
    circle.current?.setAttribute('d', '')
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || gesture.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const start = toBoard(event)
    const g: Gesture = {
      pointer: event.pointerId,
      start,
      startScreen: { x: event.clientX, y: event.clientY },
      last: start,
      shift: event.shiftKey,
      points: [start],
      frame: 0,
    }
    gesture.current = g
    g.release = takeInHand(() => {
      g.dropped = true
      cancelAnimationFrame(g.frame)
      clear()
    })
    schedule()
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g || g.dropped || event.pointerId !== g.pointer) return
    // A pen or a fast mouse sends several points per frame. All of them make the line.
    const events = tool === 'pen' && typeof event.nativeEvent.getCoalescedEvents === 'function' ? event.nativeEvent.getCoalescedEvents() : [event.nativeEvent]
    for (const e of events.length > 0 ? events : [event.nativeEvent]) {
      const p = toBoard(e)
      if (tool === 'pen') g.points.push(p)
      g.last = p
    }
    g.shift = event.shiftKey
    schedule()
  }

  const finish = (event: PointerEvent<HTMLDivElement>, commit: boolean) => {
    const g = gesture.current
    if (!g || event.pointerId !== g.pointer) return
    gesture.current = undefined
    g.release?.()
    if (g.frame) cancelAnimationFrame(g.frame)
    clear()
    if (!commit || g.dropped) return
    const end = toBoard(event)
    const zoom = flow.getViewport().zoom
    const click = Math.hypot(event.clientX - g.startScreen.x, event.clientY - g.startScreen.y) < CLICK_PX
    if (tool === 'pen') {
      onDrawn({ kind: 'stroke', points: simplifyStroke([...g.points, end], 0.75 / zoom) })
    } else {
      const box = click
        ? { x: Math.round(end.x - CLICK_CIRCLE.width / 2), y: Math.round(end.y - CLICK_CIRCLE.height / 2), ...CLICK_CIRCLE }
        : dragBox(g.start, end, event.shiftKey)
      onDrawn({ kind: 'ellipse', ...box })
    }
  }

  return (
    <>
      <div
        className={`${styles.surface} nopan nodrag`}
        data-tool={tool}
        data-draw-surface=""
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, true)}
        onPointerCancel={(e) => finish(e, false)}
        onContextMenu={(e) => e.preventDefault()}
      />
      <ViewportPortal>
        <svg className={styles.ink} aria-hidden="true">
          <path ref={pen} className={styles.previewPen} />
          <path ref={circle} className={styles.preview} />
        </svg>
      </ViewportPortal>
    </>
  )
}
