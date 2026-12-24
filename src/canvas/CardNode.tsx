import { Handle, NodeResizeControl, Position, useViewportStore, type Node, type NodeProps } from '@xyflow/react'
import { memo, type CSSProperties } from 'react'
import { CARD_MAX, CARD_MIN } from '../layout/cards'
import { isPlanned } from '../board/planned'
import { nameScale, titleScale } from './titleScale'
import { RevisionMark } from '../status/RevisionMark'
import { REVISION_WORDS } from '../status/revisionWords'
import { useTipClamp } from './useTipClamp'
import { EDGE_IN_HANDLE, EDGE_OUT_HANDLE, type CardData, type GhostData } from './buildGraph'
import styles from './CardNode.module.css'

export const CardNode = memo(function CardNode({ data, selected }: NodeProps<Node<CardData>>) {
  // How large the name draws at the title level: the largest size that holds it whole. It changes only on a few zooms.
  const grown = useViewportStore((s) => (data.far ? 1 : titleScale(s.transform[2], data.label, data)))
  // How large it draws at the full level, so that it holds its least size on screen.
  const lifted = useViewportStore((s) => (data.far ? 1 : nameScale(s.transform[2], data.label, data)))
  const tip = useTipClamp(data.far, selected || data.highlighted)
  return (
    <>
      <Handle id={EDGE_IN_HANDLE} type="target" position={Position.Top} isConnectable={false} className={styles.handle} />
      <Handle id={EDGE_OUT_HANDLE} type="source" position={Position.Top} isConnectable={false} className={styles.handle} />
      <div
        className={styles.card}
        data-card=""
        data-selected={selected || undefined}
        data-highlighted={data.highlighted ? 'true' : undefined}
        data-dimmed={data.dimmed ? 'true' : undefined}
        data-faded={data.faded ? 'true' : undefined}
        data-bare={!data.summary || undefined}
        data-marked={data.revision || undefined}
        data-proposal={isPlanned(data.sourceKind) || undefined}
        data-arriving={data.arriving && data.revision === 'new' ? '' : undefined}
        style={{ '--title-scale': grown, '--name-scale': lifted } as CSSProperties}
      >
        {data.far && (
          <div className={styles.tileName} aria-hidden="true">
            {data.label}
          </div>
        )}
        <div className={styles.label}>{data.label}</div>
        {data.summary && <p className={styles.summary}>{data.summary}</p>}
      </div>
      {/* What the open revision did to this part: a bead on the top right corner, which opens to its word. The card clips its own paint, so the bead sits beside it. The description says it to a screen reader. */}
      {data.revision && (
        <span className={styles.revision} data-revision={data.revision} data-arriving={data.arriving || undefined} aria-hidden="true">
          <RevisionMark kind={data.revision} />
        </span>
      )}
      {/* The name of the part in the far view, where the tile has no text. The card clips its own paint, so it sits beside it. */}
      {data.far && (
        <div ref={tip} className={styles.tip} data-name-tag="" aria-hidden="true">
          {data.revision ? `${data.label}, ${REVISION_WORDS[data.revision]}` : data.label}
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
  const grown = useViewportStore((s) => titleScale(s.transform[2], data.label, data))
  // The bead stays at full strength. Only the card fades.
  return (
    <>
      <div className={styles.ghost} data-ghost="" data-arriving={data.arriving || undefined} style={{ '--title-scale': grown } as CSSProperties}>
        <span className={styles.ghostName}>{data.label}</span>
      </div>
      <span
        className={styles.revision}
        data-revision="removed"
        data-foot={data.foot || undefined}
        data-arriving={data.arriving || undefined}
        aria-hidden="true"
      >
        <RevisionMark kind="removed" />
      </span>
    </>
  )
})
