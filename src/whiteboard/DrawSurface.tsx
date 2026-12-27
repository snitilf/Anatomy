import { useReactFlow, ViewportPortal } from '@xyflow/react'
import { useEffect, useRef, type PointerEvent, type RefObject } from 'react'
import { takeInHand, type EdgePan, type StartEdgePan } from '../app/inHand'
import type { Point } from '../layout/geometry'
import { arrowAt, pick, REACH, ringOf, type Boxes, type Ends } from '../layer/arrow'
import { simplifyStroke } from '../layer/edits'
import type { Hold, Mark } from '../layer/model'
import { arrowPath, inkScale, strokePath } from './stroke'
import type { Tool } from './tools'
import styles from './whiteboard.module.css'

/** A press that moves less than this, in screen pixels, is a click. */
export const CLICK_PX = 4

/** A mark as drawn, before it has an ID and a date. */
export type Drawn = { [K in Mark['kind']]: Omit<Extract<Mark, { kind: K }>, 'id' | 'createdAt'> }[Mark['kind']]

interface Gesture {
  pointer: number
  startScreen: Point
  points: Point[]
  /** The arrow as it would be let go now. Its ends stick with `now` in the next frame, so they do not jump about. */
  arrow?: Ends
  /** The map that moves along at its edges, while an arrow is drawn. */
  pan?: EdgePan | undefined
  frame: number
  /** Escape dropped it. The pointer may still be down, and its moves and its release then do nothing. */
  dropped?: boolean
  release?: () => void
}

/**
 * Takes the pointer while a drawing tool is in use. The line or arrow in progress is kept in a ref and drawn once per
 * frame by setting attributes, never through React state. Letting go hands the result to `onDrawn` once.
 * The arrow lights what it would stick to, before the press and until the release, and is drawn as it will be saved.
 * The wheel and a pinch zoom, as on the map itself. The wheel never reaches the surface: the map takes it first.
 */
export function DrawSurface({
  tool,
  boxes,
  onDrawn,
  edgePan,
}: {
  tool: Tool
  boxes: Boxes
  onDrawn: (drawn: Drawn) => void
  /** The map moves along with the end of the arrow that is drawn. */
  edgePan?: StartEdgePan
}) {
  const flow = useReactFlow()
  const gesture = useRef<Gesture | undefined>(undefined)
  const ink = useRef<SVGSVGElement>(null)
  const pen = useRef<SVGPathElement>(null)
  const arrow = useRef<SVGPathElement>(null)
  const tail = useRef<SVGRectElement>(null)
  const head = useRef<SVGRectElement>(null)

  useEffect(
    () => () => {
      if (!gesture.current) return
      cancelAnimationFrame(gesture.current.frame)
      gesture.current.release?.()
      gesture.current.pan?.end()
    },
    [],
  )

  const toBoard = (e: { clientX: number; clientY: number }) => flow.screenToFlowPosition({ x: e.clientX, y: e.clientY })
  const reach = () => REACH / flow.getViewport().zoom

  const light = (ring: RefObject<SVGRectElement | null>, on: Hold | undefined) => {
    const at = ringOf(boxes, on)
    ring.current?.toggleAttribute('data-on', at !== undefined)
    for (const [name, value] of Object.entries(at ?? {})) ring.current?.setAttribute(name, String(value))
  }

  const draw = () => {
    const g = gesture.current
    if (!g) return
    g.frame = 0
    const scale = inkScale(flow.getViewport().zoom)
    ink.current?.style.setProperty('--ink-scale', String(scale))
    if (tool === 'pen') pen.current?.setAttribute('d', strokePath(g.points, false))
    else if (g.arrow) {
      arrow.current?.setAttribute('d', arrowPath(g.arrow.from, g.arrow.to, scale))
      light(tail, g.arrow.from.on)
      light(head, g.arrow.to.on)
    }
  }
  const schedule = () => {
    const g = gesture.current
    if (g && g.frame === 0) g.frame = requestAnimationFrame(draw)
  }
  const clear = () => {
    pen.current?.setAttribute('d', '')
    arrow.current?.setAttribute('d', '')
    light(tail, undefined)
    light(head, undefined)
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || gesture.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    const g: Gesture = { pointer: event.pointerId, startScreen: { x: event.clientX, y: event.clientY }, points: [toBoard(event)], frame: 0 }
    gesture.current = g
    g.release = takeInHand(() => {
      g.dropped = true
      g.pan?.end(true)
      cancelAnimationFrame(g.frame)
      clear()
    })
    if (tool === 'arrow') light(tail, pick(boxes, g.points[0] as Point, reach()))
    schedule()
  }

  /** Whether the pointer has left the place of the press, so an arrow has a direction. */
  const travelled = (g: Gesture, e: { clientX: number; clientY: number }) => Math.hypot(e.clientX - g.startScreen.x, e.clientY - g.startScreen.y) >= CLICK_PX

  const aim = (g: Gesture, e: { clientX: number; clientY: number }) => {
    if (!g.arrow && !travelled(g, e)) return
    g.arrow = arrowAt(g.points[0] as Point, toBoard(e), boxes, reach(), { from: g.arrow?.from.on, to: g.arrow?.to.on })
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const g = gesture.current
    if (!g) {
      // Before the press: what the tail would stick to. A finger has no such moment.
      if (tool === 'arrow' && event.pointerType !== 'touch') light(tail, pick(boxes, toBoard(event), reach()))
      return
    }
    if (g.dropped || event.pointerId !== g.pointer) return
    if (tool === 'pen') {
      // A pen or a fast mouse sends several points per frame. All of them make the line.
      const events = typeof event.nativeEvent.getCoalescedEvents === 'function' ? event.nativeEvent.getCoalescedEvents() : []
      for (const e of events.length > 0 ? events : [event.nativeEvent]) g.points.push(toBoard(e))
    } else {
      aim(g, event)
      // The end of the arrow is in hand, so the map moves along with it. The pen draws on the map as it lies.
      if (g.arrow && !g.pan)
        g.pan = edgePan?.(g.startScreen, { x: event.clientX, y: event.clientY }, ({ x, y }) => {
          aim(g, { clientX: x, clientY: y })
          draw()
        })
    }
    schedule()
  }

  const finish = (event: PointerEvent<HTMLDivElement>, commit: boolean) => {
    const g = gesture.current
    if (!g || event.pointerId !== g.pointer) return
    gesture.current = undefined
    g.release?.()
    g.pan?.end()
    if (g.frame) cancelAnimationFrame(g.frame)
    clear()
    if (!commit || g.dropped) return
    if (tool === 'pen') {
      onDrawn({ kind: 'stroke', points: simplifyStroke([...g.points, toBoard(event)], 0.75 / flow.getViewport().zoom) })
      return
    }
    aim(g, event)
    // A click points at nothing, and an arrow that came back to where it began does not either.
    if (g.arrow && (g.pan?.moved() || travelled(g, event))) onDrawn({ kind: 'arrow', ...g.arrow })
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
        onPointerLeave={() => !gesture.current && light(tail, undefined)}
        onContextMenu={(e) => e.preventDefault()}
      />
      <ViewportPortal>
        <svg ref={ink} className={styles.ink} aria-hidden="true">
          <rect ref={tail} className={styles.target} data-target="tail" />
          <rect ref={head} className={styles.target} data-target="head" />
          <path ref={pen} className={styles.previewPen} />
          <path ref={arrow} className={styles.preview} />
        </svg>
      </ViewportPortal>
    </>
  )
}
