import { clsx } from 'clsx'
import { Question } from '../icons/icons'
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { BaseEdge, EdgeLabelRenderer, useReactFlowStoreApi, useViewportStore, type Edge, type EdgeProps } from '@xyflow/react'
import { useAppDispatch } from '../app/store'
import type { Point } from '../layout/geometry'
import { BEAD, beadPlace } from './beadPlace'
import type { EdgeData } from './buildGraph'
import { prefersStillness } from './cameraContext'
import { drawMs } from './drawTiming'
import { labelStep, nextFar } from './far'
import { LINE_INK, LINE_WIDTH, PLANNED_DASH, SELECTED_WIDTH } from './kinds'
import { LabelCutout } from './LabelCutout'
import { paintedRect } from './labelPlacement'
import { LitContext } from './litLabels'
import { RevisionMark } from '../status/RevisionMark'
import styles from './RelationshipEdge.module.css'

/** The tip of a line moves across the map, so it starts and lands softly (`--ease-in-out` in the tokens). */
const drawEase = (el: Element) => getComputedStyle(el).getPropertyValue('--ease-in-out').trim() || 'ease-in-out'
/** The longest a draw waits for the camera to land. The map says when it has; this only backs that up. */
const WAIT_MS = 600

/** The lengths of an SVG dash pattern such as `6 4`. Empty for a solid line. */
const dashLengths = (dash: string) =>
  dash
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(parseFloat)
    .filter((n) => n > 0)

/**
 * The dash that draws a line of `length` units from its start, and the offset that hides all of it. The line's own dash
 * repeats over its whole length and is followed by a gap as long as the line, so moving the offset from `hidden` to 0
 * shows the line from its source in its own dash, and at 0 the pattern is exactly the line's own: nothing snaps at the end.
 */
function drawPattern(dash: string, length: number): { pattern: string; hidden: number } {
  const unit = dashLengths(dash)
  const period = unit.reduce((sum, n) => sum + n, 0)
  if (period === 0) return { pattern: `${length} ${length}`, hidden: length }
  const reps = Math.ceil(length / period)
  return { pattern: [...Array.from({ length: reps }, () => unit).flat(), 0, length].join(' '), hidden: reps * period }
}

/** Puts the middle of a bead on a point of its line. Its word grows from there, to the left or to the right. */
function beadTransform(at: Point, opensLeft: boolean): string {
  const half = `${BEAD / 2}px * var(--label-scale, 1)`
  return `translate(${at.x}px, ${at.y}px) translate(${opensLeft ? `calc(-100% + ${half})` : `calc(-1 * ${half})`}, -50%)`
}

export const RelationshipEdge = memo(function RelationshipEdge(props: EdgeProps<Edge<EdgeData>>) {
  const { id, data, selected, markerEnd, interactionWidth, source, target } = props
  const dispatch = useAppDispatch()
  const { viewportStore } = useReactFlowStoreApi()
  const [hover, setHover] = useState(false)
  const store = useContext(LitContext)
  useLayoutEffect(() => {
    if (!hover) return
    store.point({ line: id })
    return () => store.point({ line: undefined })
  }, [hover, store, id])
  // A lit label has the place that the lit labels share out, at the scale it is drawn at.
  const lit = useSyncExternalStore(store.subscribe, () => store.get(id))
  const line = useRef<SVGGElement>(null)
  const label = useRef<HTMLDivElement>(null)
  const highlighted = data?.highlighted === true
  // The line's own dash now, which the draw hands the line back to, even when a new revision changed its kind meanwhile.
  // Kept before any passive effect runs, so the end of a draw in the same commit already reads the new one.
  const dash = data?.planned ? PLANNED_DASH : ''
  const ownDash = useRef(dash)
  useLayoutEffect(() => {
    ownDash.current = dash
  })

  // A connection the step follows draws once, from its source to its target, and then rests. The camera moves first and the
  // line draws once it has landed, so the eye follows one thing at a time; the arrowhead arrives with the tip, and the label
  // fades in as the line draws, so no label floats without its line. The end state is an attribute on the path: `done` once the draw has finished, `still` when reduced motion skipped it. No frame is sampled.
  useEffect(() => {
    const path = line.current?.querySelector<SVGPathElement>(':scope > .react-flow__edge-path') ?? null
    if (!path) return
    delete path.dataset.drawn
    if (!highlighted) return
    if (prefersStillness()) {
      path.dataset.drawn = 'still'
      return
    }
    const map = path.closest('.react-flow')
    // A line with no label on the map has none of this. The label's own opacity transition stays off until the draw ends, so
    // the opacity the label rests at is read whole, never part way through a transition the step began.
    const pill = label.current
    let draw: Animation | undefined
    let fade: Animation | undefined
    let watch: MutationObserver | undefined
    let timer: number | undefined
    const rest = () => {
      fade?.cancel()
      pill?.style.removeProperty('visibility')
      pill?.style.removeProperty('transition')
      path.style.removeProperty('visibility')
      path.style.removeProperty('marker-end')
      path.style.removeProperty('stroke-dasharray')
      if (ownDash.current) path.style.setProperty('stroke-dasharray', ownDash.current)
    }
    const start = () => {
      watch?.disconnect()
      window.clearTimeout(timer)
      // The map zooms with a CSS transform on the viewport, which `vector-effect: non-scaling-stroke` does not see: the dash
      // is measured in the path's own units, and the zoom the camera landed on only sets how long the line is on screen.
      const zoom = viewportStore.getState().transform[2]
      const length = path.getTotalLength()
      const screen = length * zoom
      if (!(screen > 0)) {
        rest()
        path.dataset.drawn = 'done'
        return
      }
      // The dash the line rests in: its own, or solid in the far view, which draws the agent's lines solid. It is set
      // as important for the draw, so the far view's own solid rule does not hide the draw.
      const far = nextFar(path.closest('[data-far]') !== null, zoom)
      const { pattern, hidden } = drawPattern(far ? '' : ownDash.current, length)
      path.style.setProperty('stroke-dasharray', pattern, 'important')
      path.style.removeProperty('visibility')
      const timing = { duration: drawMs(screen), easing: drawEase(path), fill: 'none' } as const
      draw = path.animate([{ strokeDashoffset: hidden }, { strokeDashoffset: 0 }], timing)
      if (pill) {
        pill.style.removeProperty('visibility')
        // The label ends at its own opacity: a dimmed or faded label stays so.
        fade = pill.animate([{ opacity: 0 }, { opacity: getComputedStyle(pill).opacity }], timing)
      }
      draw.onfinish = () => {
        rest()
        path.dataset.drawn = 'done'
      }
    }
    // Until the draw starts the line, its arrowhead and its label are not shown. The arrowhead stays away until the tip reaches it.
    path.style.setProperty('visibility', 'hidden', 'important')
    pill?.style.setProperty('visibility', 'hidden', 'important')
    pill?.style.setProperty('transition', 'none')
    path.style.setProperty('marker-end', 'none', 'important')
    // One frame on, every effect of this step has run, so the map says whether its camera glides.
    const frame = requestAnimationFrame(() => {
      if (!map || map.getAttribute('data-camera') !== 'gliding') return start()
      watch = new MutationObserver(() => {
        if (map.getAttribute('data-camera') !== 'gliding') start()
      })
      watch.observe(map, { attributes: true, attributeFilter: ['data-camera'] })
      timer = window.setTimeout(start, WAIT_MS)
    })
    return () => {
      // A new step ends this draw: the line goes back to its own dash.
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      watch?.disconnect()
      draw?.cancel()
      rest()
    }
  }, [highlighted, viewportStore])
  // Only a line with a mark follows the label scale, so no other line renders again as the map zooms.
  const step = useViewportStore((s) => (data?.revision ? labelStep(s.transform[2]) : 0))
  // Where the label is: the layout's place, or the one it was given as a lit label. `undefined` while it is not on the map:
  // held back or with no room at this scale, or lit and with no free place.
  const spot = useMemo(() => {
    if (lit) return lit.spot ?? undefined
    if (!data || data.labelHidden || data.noRoom.split(' ').includes(String(step))) return undefined
    return { x: data.labelX, y: data.labelY, width: data.labelWidth, lines: data.labelLines }
  }, [lit, data, step])
  const bead = useMemo(() => {
    if (!data?.revision || data.moving) return undefined
    const label = spot ? paintedRect(spot, step / 10) : undefined
    return beadPlace(data.path, { label, cards: data.cards ?? [], scale: step / 10 })
  }, [data, spot, step])
  // The word grows away from the label.
  const opensLeft = bead !== undefined && spot !== undefined && bead.x < spot.x
  if (!data) return null
  const at = lit?.spot
  const unknown = data.kind === 'unknown'
  const text = unknown ? `Meaning unknown: ${data.label}` : data.label
  const ends = `${source} ${target}`
  const emphasized = selected || data.active || data.highlighted
  const ink = `var(--line-ink, ${LINE_INK})`
  return (
    <>
      <g
        ref={line}
        className={styles.line}
        onPointerEnter={() => setHover(true)}
        onPointerLeave={() => setHover(false)}
        data-dimmed={data.dimmed || undefined}
        data-faded={data.faded || undefined}
        data-highlighted={data.highlighted || undefined}
        data-active={emphasized || undefined}
        data-ends={ends}
        data-edge={id}
        style={{ '--lit': data.lit } as CSSProperties}
      >
        <BaseEdge
          id={id}
          path={data.path}
          {...(markerEnd ? { markerEnd } : {})}
          interactionWidth={interactionWidth ?? 28}
          style={{
            stroke: emphasized ? 'var(--lit)' : ink,
            strokeWidth: emphasized ? SELECTED_WIDTH : LINE_WIDTH,
            strokeDasharray: dash || undefined,
          }}
        />
      </g>
      <EdgeLabelRenderer>
        <div
          ref={label}
          className={clsx(styles.pill, 'nodrag nopan')}
          data-label=""
          data-ends={ends}
          data-edge={id}
          data-selected={selected || undefined}
          data-active={data.active || undefined}
          data-highlighted={data.highlighted || undefined}
          data-dimmed={data.dimmed || undefined}
          data-faded={data.faded || undefined}
          data-moving={data.moving || undefined}
          data-hidden={data.labelHidden || undefined}
          data-hover={hover || undefined}
          data-no-room={data.noRoom || undefined}
          data-lit={lit ? (at ? 'at' : 'none') : undefined}
          data-kind={data.kind}
          data-revision={data.revision}
          style={
            {
              transform: `translate(-50%, -50%) translate(${at?.x ?? data.labelX}px, ${at?.y ?? data.labelY}px)`,
              ...(at || !data.labelHidden ? { '--label-width': `${at?.width ?? data.labelWidth}px` } : {}),
            } as CSSProperties
          }
          title={text}
          aria-hidden="true"
          onPointerEnter={() => setHover(true)}
          onPointerLeave={() => setHover(false)}
          onClick={() => dispatch({ type: 'select', selection: { type: 'relationship', id: data.relationshipId } })}
        >
          <LabelCutout tint={at ? lit.tint : data.tint}>
            {unknown && <Question className={styles.unknown} size={12} />}
            {data.shown || data.label}
          </LabelCutout>
        </div>
        {/*
          What the open revision did to this connection: a bead on its line. It is not part of the label, so a selected label
          that clips its text never clips the bead. The line's name says it to a screen reader.
        */}
        {data.revision && (
          <div
            className={clsx(styles.revision, 'nodrag nopan')}
            data-edge-revision={data.revision}
            data-bead-host=""
            data-edge={id}
            data-ends={ends}
            data-no-room={data.noRoom || undefined}
            data-lit={lit ? 'at' : undefined}
            data-selected={selected || undefined}
            data-active={data.active || undefined}
            data-highlighted={data.highlighted || undefined}
            data-hover={hover || undefined}
            data-moving={data.moving || undefined}
            data-faded={data.faded || undefined}
            data-arriving={data.arriving || undefined}
            data-opens={opensLeft ? 'left' : 'right'}
            style={bead && { transform: beadTransform(bead, opensLeft) }}
            aria-hidden="true"
          >
            <RevisionMark kind={data.revision} />
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  )
})
