import { useMemo, useState, type CSSProperties } from 'react'
import { ITEM_LABEL } from '../app/labels'
import type { Selection } from '../app/state'
import { overviewMemory } from './memory'
import { filterQuestions, type QuestionGroup } from './pageModel'
import styles from './Overview.module.css'
import { isSelected, useRoving, type RowSelection } from './rowState'
import { ColumnHeader, GroupBar, Row } from './table'

const COLUMNS = 'minmax(0, 1fr) minmax(0, 200px)'

interface Props {
  groups: readonly QuestionGroup[]
  query: string
  boardId: string
  selection: Selection | undefined
  onSelect: (selection: RowSelection) => void
  open: (selection: RowSelection, key: string) => void
}

/** Every open item of the board by kind, one line each, with the part or connection it is about. */
export function QuestionsSection({ groups, query, boardId, selection, onSelect, open }: Props) {
  const memory = overviewMemory(boardId)
  const [, redraw] = useState(0)
  const shown = useMemo(() => filterQuestions(groups, query), [groups, query])
  const keys = shown.flatMap((g) => (memory.closed.has(`questions:${g.kind}`) ? [] : g.rows.map((r) => `question:${r.id}`)))
  const roving = useRoving(boardId, keys)
  // Several questions can be about one part, and the selection is that part. The one row that shows it is the row in use, or the first.
  const about = shown
    .flatMap((g) => g.rows.filter((r) => isSelected(selection, r.about?.selection)).map((r) => `question:${r.id}`))
    .filter((key) => keys.includes(key))
  const selectedRow = about.find((key) => key === roving.current) ?? about[0]
  if (shown.length === 0) {
    return <p className={styles.empty}>{groups.length === 0 ? 'No open questions.' : `No questions match "${query.trim()}".`}</p>
  }
  const toggle = (key: string) => {
    if (memory.closed.has(key)) memory.closed.delete(key)
    else memory.closed.add(key)
    redraw((n) => n + 1)
  }
  return (
    <div className={styles.table} style={{ '--cols': COLUMNS } as CSSProperties} data-table="questions" onFocus={roving.onFocus}>
      <ColumnHeader labels={[{ text: 'Question' }, { text: 'About' }]} />
      {shown.map((g) => {
        const groupKey = `questions:${g.kind}`
        const closed = memory.closed.has(groupKey)
        return (
          <div key={g.kind} className={styles.group}>
            <GroupBar
              groupKey={groupKey}
              label={`${ITEM_LABEL[g.kind]}s`}
              count={g.rows.length}
              closed={closed}
              tone="plain"
              onToggle={() => toggle(groupKey)}
            />
            {!closed && (
              <ul className={styles.rows} role="listbox" aria-label={`${ITEM_LABEL[g.kind]}s`} data-shortcuts="">
                {g.rows.map((r) => {
                  const key = `question:${r.id}`
                  const sel = r.about?.selection
                  return (
                    <Row
                      key={r.id}
                      rowKey={key}
                      selection={sel}
                      selected={key === selectedRow}
                      tabStop={key === roving.stop}
                      title={r.text}
                      onSelect={onSelect}
                      onOpen={() => sel && open(sel, key)}
                    >
                      <span className={styles.cellText} dir="auto">
                        {r.text}
                      </span>
                      <span className={styles.cellKind} dir="auto">
                        {r.about?.label}
                      </span>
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
