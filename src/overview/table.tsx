import { clsx } from 'clsx'
import { ChevronRight } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { GroupMarker } from '../app/GroupMarker'
import type { MarkerTarget } from '../app/markerTarget'
import styles from './Overview.module.css'
import type { RowSelection } from './rowState'

interface RowProps {
  rowKey: string
  selection?: RowSelection | undefined
  selected: boolean
  yours?: boolean | undefined
  tabStop: boolean
  title?: string | undefined
  onSelect: (selection: RowSelection) => void
  onOpen: () => void
  onHover?: ((row: HTMLElement) => void) | undefined
  children: ReactNode
}

/** One row of a table: a click selects it, a double click or Enter opens it on the map. */
export function Row({ rowKey, selection, selected, yours, tabStop, title, onSelect, onOpen, onHover, children }: RowProps) {
  return (
    <li
      role="option"
      aria-selected={selected}
      className={styles.row}
      data-row={rowKey}
      data-type={selection?.type}
      data-id={selection?.id}
      data-yours={yours || undefined}
      title={title}
      tabIndex={tabStop ? 0 : -1}
      onClick={() => selection && onSelect(selection)}
      onMouseEnter={onHover && ((event) => onHover(event.currentTarget))}
      onDoubleClick={onOpen}
      onKeyDown={(event: KeyboardEvent<HTMLLIElement>) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.target !== event.currentTarget) return
        if (event.key === 'Enter') {
          event.preventDefault()
          onOpen()
        } else if (event.key === ' ' && selection) {
          event.preventDefault()
          onSelect(selection)
        }
      }}
    >
      {children}
    </li>
  )
}

interface GroupBarProps {
  groupKey: string
  label: string
  count: number
  closed: boolean
  /** The marker of the group. A bar with none, such as the questions, has no marker. */
  marker?: MarkerTarget | undefined
  /** `yours` takes the color of the user, `plain` a neutral fill. With neither, the bar is a neutral step. */
  tone?: 'yours' | 'plain' | undefined
  onToggle: () => void
}

/** The full-bleed bar over a group of rows. It sticks under the column header. */
export function GroupBar({ groupKey, label, count, closed, marker, tone, onToggle }: GroupBarProps) {
  return (
    <h3 className={styles.groupBar} data-hue={marker?.form === 'group' ? marker.hue : undefined} data-tone={tone}>
      <button type="button" className={styles.groupToggle} data-head={groupKey} aria-expanded={!closed} onClick={onToggle}>
        <ChevronRight className={styles.chevron} size={12} strokeWidth={1.5} aria-hidden="true" />
        {marker && <GroupMarker target={marker} size="head" />}
        <span className={styles.groupLabel} dir="auto">
          {label}
        </span>
        <span className={styles.count}>{count}</span>
      </button>
    </h3>
  )
}

/** The column header row of a table. Its tracks are the table's `--cols`, the same as the rows' tracks. */
export function ColumnHeader({ labels }: { labels: readonly { text: string; right?: boolean }[] }) {
  return (
    <div className={styles.columnHeader} data-column-header="" aria-hidden="true">
      {labels.map(({ text, right }) => (
        <span key={text} className={clsx(right && styles.colRight)}>
          {text}
        </span>
      ))}
    </div>
  )
}
