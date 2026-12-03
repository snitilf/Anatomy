import { useMemo, type CSSProperties } from 'react'
import type { Selection } from '../app/state'
import type { Board } from '../board/schema'
import type { Layer } from '../layer/model'
import { connectionRows, filterConnections, type Between, type PartFilter } from './pageModel'
import styles from './Overview.module.css'
import { isSelected, useRoving, type RowSelection } from './rowState'
import { ColumnHeader, Row } from './table'

const COLUMNS = 'minmax(0, 200px) minmax(0, 200px) minmax(0, 1fr) minmax(0, 140px)'

interface Props {
  board: Board
  layer: Layer
  filter: PartFilter
  between: Between | undefined
  selection: Selection | undefined
  onSelect: (selection: RowSelection) => void
  open: (selection: RowSelection, key: string) => void
}

/** Every connection on one line: where it starts, where it ends, what it carries, and what kind it is. */
export function ConnectionsSection({ board, layer, filter, between, selection, onSelect, open }: Props) {
  const all = useMemo(() => connectionRows(board, layer), [board, layer])
  const rows = useMemo(() => filterConnections(all, filter, between), [all, filter, between])
  const roving = useRoving(
    board.id,
    rows.map((r) => r.key),
  )
  if (rows.length === 0) {
    const q = filter.query.trim()
    return <p className={styles.empty}>{all.length === 0 ? 'No connections yet.' : `No connections match${q !== '' ? ` "${q}"` : ''}.`}</p>
  }
  return (
    <div className={styles.table} style={{ '--cols': COLUMNS } as CSSProperties} data-table="connections" data-flat="" onFocus={roving.onFocus}>
      <ColumnHeader labels={[{ text: 'From' }, { text: 'To' }, { text: 'What it carries' }, { text: 'Kind' }]} />
      <ul className={styles.rows} role="listbox" aria-label="Connections" data-shortcuts="">
        {rows.map((r) => (
          <Row
            key={r.key}
            rowKey={r.key}
            selection={r.selection}
            selected={isSelected(selection, r.selection)}
            yours={r.mine}
            tabStop={r.key === roving.stop}
            onSelect={onSelect}
            onOpen={() => open(r.selection, r.key)}
          >
            <span className={styles.cellName}>
              <span className={styles.ellipsis} dir="auto">
                {r.from}
              </span>
            </span>
            <span className={styles.cellName}>
              <span className={styles.ellipsis} dir="auto">
                {r.to}
              </span>
            </span>
            <span className={styles.cellSummary} dir="auto">
              {r.label}
            </span>
            <span className={styles.cellKind} data-yours={r.mine || undefined}>
              {r.kind}
            </span>
          </Row>
        ))}
      </ul>
    </div>
  )
}
