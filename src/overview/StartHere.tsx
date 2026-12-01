import { clsx } from 'clsx'
import { ArrowRight, GraduationCap, Play } from 'lucide-react'
import { useState } from 'react'
import buttons from '../app/buttons.module.css'
import rowStyles from '../app/rows.module.css'
import { useCutTitle } from '../app/useCutTitle'
import type { Board } from '../board/schema'
import { plural, startHereLessons } from './model'
import styles from './StartHere.module.css'

export interface StartHereProps {
  board: Board
  onPlay: (scenarioId: string, rowKey: string) => void
  onOpenLesson: (lessonId: string, partId: string) => void
  /** Compact row height (--row-sm) for the sidebar; defaults to --row-md for the Overview. */
  compact?: boolean | undefined
  /** Optional cap on visible items (for example 5 in the sidebar), with a "Show all N" link. */
  limit?: number | undefined
  /** Optional class on the list wrapper (such as negative inline margins to align row text). */
  listClassName?: string | undefined
  /** Optional class on each row button. */
  rowClassName?: string | undefined
}

type WalkEntry = { kind: 'walk'; id: string; title: string; steps: number }
type LessonEntry = { kind: 'lesson'; partId: string; partLabel: string; lessonId: string; title: string }
type Entry = WalkEntry | LessonEntry

/*
 * In the sidebar (`compact`) a row is one line: the title ends in an ellipsis, the figure ends on the panel's edge with no
 * trailing slot, and the whole text is the native title only while it is cut. On a page a title may wrap, and the row
 * shows its arrow.
 */

function WalkRow({
  entry,
  compact,
  className,
  onPlay,
}: {
  entry: WalkEntry
  compact: boolean
  className: string | undefined
  onPlay: StartHereProps['onPlay']
}) {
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

function LessonRow({
  entry,
  compact,
  className,
  onOpenLesson,
}: {
  entry: LessonEntry
  compact: boolean
  className: string | undefined
  onOpenLesson: StartHereProps['onOpenLesson']
}) {
  const ref = useCutTitle<HTMLButtonElement>(`${entry.title} on ${entry.partLabel}`)
  return (
    <button
      ref={ref}
      type="button"
      className={clsx(rowStyles.row, compact ? rowStyles.sm : rowStyles.wrap, className)}
      data-row={`lesson:${entry.partId}`}
      data-lesson-opener={entry.partId}
      onClick={() => onOpenLesson(entry.lessonId, entry.partId)}
    >
      <GraduationCap className={rowStyles.icon} size={14} strokeWidth={1.5} aria-hidden="true" />
      <span className={clsx(styles.title, compact && styles.cut)} data-cut={compact || undefined}>
        {entry.title}
      </span>
      <span className={clsx(rowStyles.meta, compact && styles.cutMeta)} data-cut={compact || undefined}>
        on {entry.partLabel}
      </span>
      {!compact && <span className={rowStyles.end} aria-hidden="true" />}
    </button>
  )
}

/**
 * Shared "Start here" list of walkthroughs and interactive lessons.
 * Used on the Overview page and ready for the sidebar board view.
 */
export function StartHere({ board, onPlay, onOpenLesson, compact = false, limit, listClassName, rowClassName }: StartHereProps) {
  const [expanded, setExpanded] = useState(false)
  const lessons = startHereLessons(board)
  const entries: Entry[] = [
    ...board.scenarios.map((s) => ({ kind: 'walk' as const, id: s.id, title: s.title, steps: s.steps.length })),
    ...lessons.map(({ part, lesson }) => ({ kind: 'lesson' as const, partId: part.id, partLabel: part.label, lessonId: lesson.id, title: lesson.title })),
  ]

  if (entries.length === 0) return null

  const capped = limit !== undefined && !expanded && entries.length > limit
  const shown = capped ? entries.slice(0, limit) : entries

  return (
    <>
      <ul className={clsx(styles.list, listClassName)}>
        {shown.map((entry) =>
          entry.kind === 'walk' ? (
            <li key={`walk:${entry.id}`}>
              <WalkRow entry={entry} compact={compact} className={rowClassName} onPlay={onPlay} />
            </li>
          ) : (
            <li key={`lesson:${entry.partId}`}>
              <LessonRow entry={entry} compact={compact} className={rowClassName} onOpenLesson={onOpenLesson} />
            </li>
          ),
        )}
      </ul>
      {limit !== undefined && entries.length > limit && (
        <button
          type="button"
          className={clsx(buttons.button, buttons.link, buttons.small, styles.showAll)}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : `Show all ${entries.length}`}
        </button>
      )}
    </>
  )
}
