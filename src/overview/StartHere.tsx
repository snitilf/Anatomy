import { clsx } from 'clsx'
import { ArrowRight, Play } from 'lucide-react'
import { useState } from 'react'
import buttons from '../app/buttons.module.css'
import rowStyles from '../app/rows.module.css'
import { useCutTitle } from '../app/useCutTitle'
import type { Board } from '../board/schema'
import { plural } from './model'
import styles from './StartHere.module.css'

export interface StartHereProps {
  board: Board
  onPlay: (scenarioId: string, rowKey: string) => void
  /** Compact row height (--row-sm) for the sidebar; defaults to --row-md for the Overview. */
  compact?: boolean | undefined
  /** Optional cap on visible items (for example 5 in the sidebar), with a "Show all N" link. */
  limit?: number | undefined
  /** Optional class on the list wrapper (such as negative inline margins to align row text). */
  listClassName?: string | undefined
  /** Optional class on each row button. */
  rowClassName?: string | undefined
}

type Walk = { id: string; title: string; steps: number }

/*
 * In the sidebar (`compact`) a row is one line: the title ends in an ellipsis, the figure ends on the panel's edge with no
 * trailing slot, and the whole text is the native title only while it is cut. On a page a title may wrap, and the row
 * shows its arrow.
 */

function WalkRow({ entry, compact, className, onPlay }: { entry: Walk; compact: boolean; className: string | undefined; onPlay: StartHereProps['onPlay'] }) {
  const ref = useCutTitle<HTMLButtonElement>(entry.title)
  const steps = plural(entry.steps, 'step', 'steps')
  return (
    <button
      ref={ref}
      type="button"
      className={clsx(rowStyles.row, compact ? rowStyles.sm : rowStyles.wrap, className)}
      data-row={`walk:${entry.id}`}
      aria-label={`Play ${entry.title}, ${steps}`}
      onClick={() => onPlay(entry.id, `walk:${entry.id}`)}
    >
      <Play className={clsx(rowStyles.icon, styles.play)} size={14} strokeWidth={1.5} fill="currentColor" aria-hidden="true" />
      <span className={clsx(styles.title, compact && styles.cut)} data-cut={compact || undefined}>
        {entry.title}
      </span>{' '}
      <span className={rowStyles.meta}>{steps}</span>
      {!compact && <ArrowRight className={rowStyles.go} size={12} strokeWidth={1.5} aria-hidden="true" />}
    </button>
  )
}

/**
 * Shared "Start here" list of walkthroughs.
 * Used on the Overview page and ready for the sidebar board view.
 */
export function StartHere({ board, onPlay, compact = false, limit, listClassName, rowClassName }: StartHereProps) {
  const [expanded, setExpanded] = useState(false)
  const walks = board.scenarios.map((s): Walk => ({ id: s.id, title: s.title, steps: s.steps.length }))

  if (walks.length === 0) return null

  const capped = limit !== undefined && !expanded && walks.length > limit
  const shown = capped ? walks.slice(0, limit) : walks

  return (
    <>
      <ul className={clsx(styles.list, listClassName)}>
        {shown.map((entry) => (
          <li key={entry.id}>
            <WalkRow entry={entry} compact={compact} className={rowClassName} onPlay={onPlay} />
          </li>
        ))}
      </ul>
      {limit !== undefined && walks.length > limit && (
        <button
          type="button"
          className={clsx(buttons.button, buttons.link, buttons.small, styles.showAll)}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : `Show all ${walks.length}`}
        </button>
      )}
    </>
  )
}
