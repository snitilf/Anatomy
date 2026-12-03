import { CircleHelp, GraduationCap } from 'lucide-react'
import { useMemo, useState, type CSSProperties } from 'react'
import { SourceNote } from '../app/SourceNote'
import type { Selection } from '../app/state'
import { markerTarget } from '../app/markerTarget'
import { StatusGlyph } from '../status/StatusGlyph'
import { overviewMemory } from './memory'
import { rowSlots, type PartGroup, type PartRow } from './model'
import { filterGroups, partRowFlowText, type PartFilter } from './pageModel'
import styles from './Overview.module.css'
import { isSelected, useRoving, type RowSelection } from './rowState'
import { ColumnHeader, GroupBar, Row } from './table'

interface Props {
  groups: readonly PartGroup[]
  /** The IDs of the board's groups in order, which pick the hue of each group's bar. */
  groupIds: readonly string[]
  filter: PartFilter
  boardId: string
  selection: Selection | undefined
  onSelect: (selection: RowSelection) => void
  open: (row: PartRow, key: string) => void
}

const COLUMNS = '220px minmax(0, 1fr) 56px 56px 56px'

/** The tooltip of a row: its name with its counts, and the whole summary once the summary is cut. */
function rowTitle(row: HTMLElement, base: string, summary: string) {
  const text = row.querySelector<HTMLElement>('[data-part-summary]')
  const title = text && text.scrollWidth > text.clientWidth ? [base, summary].filter(Boolean).join('\n') : base
  if (title) row.title = title
  else row.removeAttribute('title')
}

/**
 * Every part, grouped like Linear's issue list: a sticky bar per group that collapses, a quiet column header, and one
 * line per part. A click selects the part in the sidebar. Enter or a double click opens it on the map.
 */
export function PartsSection({ groups, groupIds, filter, boardId, selection, onSelect, open }: Props) {
  const memory = overviewMemory(boardId)
  const [, redraw] = useState(0)
  const shown = useMemo(() => filterGroups(groups, filter), [groups, filter])
  const count = shown.reduce((n, g) => n + g.rows.length, 0)
  const keys = shown.flatMap((g) => (memory.closed.has(g.key) ? [] : g.rows.map((r) => `part:${r.id}`)))
  const roving = useRoving(boardId, keys)

  const toggle = (key: string) => {
    if (memory.closed.has(key)) memory.closed.delete(key)
    else memory.closed.add(key)
    redraw((n) => n + 1)
  }

  if (count === 0) return <p className={styles.empty}>No parts match{filter.query.trim() !== '' ? ` "${filter.query.trim()}"` : ''}.</p>

  return (
    <div className={styles.table} style={{ '--cols': COLUMNS } as CSSProperties} data-table="parts" onFocus={roving.onFocus}>
      <ColumnHeader
        labels={[{ text: 'Part' }, { text: 'What it does' }, { text: 'Lesson', right: true }, { text: 'Open', right: true }, { text: 'Yours', right: true }]}
      />
      {shown.map((g) => {
        const closed = memory.closed.has(g.key)
        const at = groupIds.indexOf(g.key)
        return (
          <div key={g.key} className={styles.group}>
            <GroupBar
              groupKey={g.key}
              label={g.label}
              count={g.rows.length}
              closed={closed}
              marker={markerTarget(g, at)}
              tone={g.yours ? 'yours' : undefined}
              onToggle={() => toggle(g.key)}
            />
            {!closed && (
              <ul className={styles.rows} role="listbox" aria-label={g.label} data-shortcuts="">
                {g.rows.map((r) => {
                  const key = `part:${r.id}`
                  const slots = rowSlots(r)
                  const flow = partRowFlowText(r)
                  const base = flow ? `${r.label} (${flow})` : ''
                  const sel: RowSelection = { type: r.type, id: r.id }
                  return (
                    <Row
                      key={r.id}
                      rowKey={key}
                      selection={sel}
                      selected={isSelected(selection, sel)}
                      yours={r.type === 'proposal'}
                      tabStop={key === roving.stop}
                      title={base || undefined}
                      onSelect={onSelect}
                      onOpen={() => open(r, key)}
                      onHover={(row) => rowTitle(row, base, r.summary)}
                    >
                      <span className={styles.cellName}>
                        <span className={styles.ellipsis} data-part-title="" dir="auto">
                          {r.label}
                        </span>
                        {slots.source && <SourceNote kind={r.source} iconOnly className={styles.sourceMark} />}
                      </span>
                      <span className={styles.cellSummary} data-part-summary="" dir="auto">
                        {r.summary}
                      </span>
                      <span className={styles.slot} data-slot="lesson">
                        {slots.lesson && (
                          <>
                            <GraduationCap size={14} strokeWidth={1.5} aria-hidden="true" />
                            <span className="sr-only">Has a lesson</span>
                          </>
                        )}
                      </span>
                      <span className={styles.slot} data-slot="open">
                        {slots.open !== undefined && (
                          <>
                            <CircleHelp size={14} strokeWidth={1.5} aria-hidden="true" />
                            <span>{slots.open}</span>
                            <span className="sr-only">{slots.open === 1 ? 'open item' : 'open items'}</span>
                          </>
                        )}
                      </span>
                      <span className={styles.slot} data-slot="notes" data-yours="">
                        {slots.yours && (
                          <>
                            <StatusGlyph state={slots.yours.state} />
                            <span>{slots.yours.count}</span>
                            <span className="sr-only">{slots.yours.count === 1 ? 'note of yours' : 'notes of yours'}</span>
                          </>
                        )}
                      </span>
                      {flow && <span className="sr-only">, {flow}</span>}
                    </Row>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </div>
  )
}
