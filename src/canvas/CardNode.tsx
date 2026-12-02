import { Handle, NodeResizeControl, Position, useStore, type Node, type NodeProps } from '@xyflow/react'
import { GraduationCap } from 'lucide-react'
import { memo, useRef, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { CARD_MAX, CARD_MIN } from '../layout/cards'
import { StatusGlyph } from '../status/StatusGlyph'
import { noteBadgeLabel, stateTextColor } from '../status/state'
import { useCommands } from '../commands/context'
import { startsLabel } from '../scenarios/starts'
import { nameLines, titleLines } from './far'
import { Tip } from '../app/Tip'
import { useTipClamp } from './useTipClamp'
import { EDGE_IN_HANDLE, EDGE_OUT_HANDLE, type CardData, type GhostData, type Side } from './buildGraph'
import { SIDE_POSITION } from './sidePosition'
import styles from './CardNode.module.css'

/** How far a press may move and still be a click on the start mark. Further, it was a drag of the card. */
const PRESS_SLOP = 3

const SIDES = Object.keys(SIDE_POSITION) as Side[]

export const CardNode = memo(function CardNode({ data, selected }: NodeProps<Node<CardData>>) {
  const mine = data.noteCount
  // A tile wide enough on screen carries the part's name in the far view. It renders on the crossing, not on every zoom.
  const lines = useStore((s) => (data.far ? nameLines(s.transform[2], data.width, data.height) : 0))
  // How many title lines a title-only card holds. It changes only on a few zooms just above the far view.
  const foot = data.hasLesson || mine > 0
  // Without a lesson, the count of notes has no row: at the full level it sits in the corner, beside the title.
  const corner = mine > 0 && !data.hasLesson
  const heading = useStore((s) => (data.far ? 3 : titleLines(s.transform[2], data.height, foot)))
  const tip = useTipClamp(data.far, selected || data.highlighted)
  const { context } = useCommands()
  // Where the press on the start mark began, so a press that moved (a drag of the card) plays nothing.
  const pressed = useRef({ x: 0, y: 0 })
  const playStart = (event: MouseEvent) => {
    // A click on the mark is not a click on the card: it neither selects the part nor opens the drawer.
    event.stopPropagation()
    if (data.startId === undefined) return
    if (Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y) >= PRESS_SLOP) return
    // Focus goes back to the card when the walkthrough closes, never to the mark, which the screen reader does not see.
    event.currentTarget.closest<HTMLElement>('.react-flow__node')?.focus({ preventScroll: true })
    context().shell.playWalkthrough(data.startId)
  }
  // Where a walkthrough starts: a small outlined play mark inside the card, in the ink of the other icons. A shape, not a color.
  // A click plays the first walkthrough it names. The keyboard has the command menu and the sidebar, so the mark is no Tab stop and the screen reader hears it in the description of the part.
  const start = data.starts.length > 0 && !data.far && (
    <Tip label={startsLabel(data.starts)} side="top">
      <button
        type="button"
        className={styles.start}
        data-flow-start=""
        data-corner={data.startCorner}
        tabIndex={-1}
        aria-hidden="true"
        onPointerDown={(event: PointerEvent) => {
          pressed.current = { x: event.clientX, y: event.clientY }
        }}
        onClick={playStart}
      >
        <svg viewBox="0 0 16 16" width="100%" height="100%">
          <path d="M6.3 4.9 L11.2 8 L6.3 11.1 Z" />
        </svg>
      </button>
    </Tip>
  )
  // A mark at the bottom left of a card with a lesson leads the row of badges, so the row keeps the left edge of the text.
  const startInRow = data.startCorner === 'bl' && data.hasLesson
  // The dots sit beside the card, not inside it: the card clips its own paint.
  return (
    <>
      <Handle id={EDGE_IN_HANDLE} type="target" position={Position.Top} isConnectable={false} className={styles.handle} />
      <Handle id={EDGE_OUT_HANDLE} type="source" position={Position.Top} isConnectable={false} className={styles.handle} />
      {SIDES.map((side) => (
        <Handle key={`out-${side}`} id={`out-${side}`} type="source" position={SIDE_POSITION[side]} className={styles.drawHandle} />
      ))}
      <div
        className={styles.card}
        data-card=""
        data-selected={selected || undefined}
        data-highlighted={data.highlighted ? 'true' : undefined}
        data-dimmed={data.dimmed ? 'true' : undefined}
        data-faded={data.faded ? 'true' : undefined}
        data-count-corner={corner || undefined}
        data-proposal={data.sourceKind === 'agent-proposal' || undefined}
        data-start={data.starts.length > 0 && !data.far ? data.startCorner : undefined}
        data-arriving={data.arriving && data.revision === 'new' ? '' : undefined}
        /* The tile carries its own name in the far view: a walkthrough step then leaves its tag off. */
        data-tile-name={lines > 0 ? '' : undefined}
        style={{ '--title-lines': heading } as CSSProperties}
      >
        {data.far && mine > 0 && <span className={styles.dot} aria-hidden="true" />}
        {!startInRow && start}
        {lines > 0 && (
          <div className={styles.tileName} data-lines={lines} aria-hidden="true">
            {data.label}
          </div>
        )}
        <div className={styles.label}>{data.label}</div>
        <p className={styles.summary} style={{ WebkitLineClamp: data.summaryLines }}>
          {data.summary}
        </p>
        {foot && (
          <div className={styles.foot}>
            {startInRow && start}
            {data.hasLesson && (
              <Tip label="Has a lesson" side="top">
                <span className={styles.lesson} role="img" aria-label="Has a lesson">
                  <GraduationCap size={14} strokeWidth={1.5} aria-hidden="true" />
                </span>
              </Tip>
            )}
            {mine > 0 && (
              <span
                className={styles.mine}
                data-state={data.noteState}
                style={stateTextColor(data.noteState)}
                role="img"
                aria-label={noteBadgeLabel(mine, data.noteState, data.noteStateCount)}
              >
                <StatusGlyph state={data.noteState} withWord />
                <span aria-hidden="true">{mine}</span>
              </span>
            )}
          </div>
        )}
      </div>
      {/* What the open revision did to this part, in a word on a tab across the top edge. The card clips its own paint, so the tab sits beside it. The description says it to a screen reader. */}
      {data.revision && (
        <span className={styles.revision} data-revision={data.revision} data-arriving={data.arriving || undefined} aria-hidden="true">
          {data.revision === 'new' ? 'New' : 'Changed'}
        </span>
      )}
      {/* The name of the part in the far view, where the tile has no text. The card clips its own paint, so it sits beside it. */}
      {data.far && (
        <div ref={tip} className={styles.tip} data-name-tag="" aria-hidden="true">
          {data.label}
        </div>
      )}
      <NodeResizeControl
        position="bottom-right"
        className={styles.resize ?? ''}
        minWidth={CARD_MIN.width}
        minHeight={CARD_MIN.height}
        maxWidth={CARD_MAX.width}
        maxHeight={CARD_MAX.height}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M9 3 L3 9 M9 6.5 L6.5 9" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" fill="none" />
        </svg>
      </NodeResizeControl>
    </>
  )
})

/** A part the open revision removed: a faint, hollow card with its name struck through, where it was, until the revision is marked seen. */
export const GhostNode = memo(function GhostNode({ data }: NodeProps<Node<GhostData>>) {
  // The tab stays at full strength, so its word reads as well as the others. Only the card fades.
  return (
    <>
      <div className={styles.ghost} data-ghost="" data-arriving={data.arriving || undefined}>
        <span className={styles.ghostName}>{data.label}</span>
      </div>
      <span className={styles.revision} data-revision="removed" data-arriving={data.arriving || undefined}>
        Removed
      </span>
    </>
  )
})
