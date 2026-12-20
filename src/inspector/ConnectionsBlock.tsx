import { clsx } from 'clsx'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { useCutTitle } from '../app/useCutTitle'
import { connectionRows, type ConnectionRow } from './flowRows'
import { partName } from './names'
import styles from './Flow.module.css'
import { usePanel } from './panelContext'
import { Group } from './bits'
import { spotProps } from './spotlight'

/**
 * One connection at a part: the row is one surface. The other part is its name and takes the whole row as its target; the
 * line's label, at the right, is a text link to the line and never a second fill.
 */
function Row({ row, names }: { row: ConnectionRow; names: (id: string) => string | undefined }) {
  const { choose } = usePanel()
  const Glyph = row.side === 'in' ? ArrowLeft : ArrowRight
  const name = names(row.part)
  const whatRef = useCutTitle<HTMLButtonElement>(row.what)
  const nameRef = useCutTitle<HTMLButtonElement>(name ?? row.part)
  const select = row.select
  return (
    <li
      className={clsx(rowsCss.row, styles.row, name === undefined && styles.gone)}
      data-side={row.side}
      {...spotProps({ parts: [row.part], ...(row.edge ? { edges: [row.edge] } : {}) })}
    >
      <Glyph className={styles.arrow} size={14} strokeWidth={1.5} aria-hidden="true" />
      {name === undefined ? (
        <span className={styles.name}>{row.part}</span>
      ) : (
        <button type="button" className={styles.part} ref={nameRef} onClick={() => choose({ type: 'component', id: row.part })}>
          <span className={styles.name} data-cut>
            {name}
          </span>
        </button>
      )}
      {select && (
        <button type="button" className={styles.what} ref={whatRef} onClick={() => choose(select)}>
          <span className={styles.whatText} data-cut>
            {row.what}
          </span>
        </button>
      )}
    </li>
  )
}

/** One Connections section for incoming and outgoing rows together, incoming first, with the direction arrow as the row icon and the line's label as meta. */
export function ConnectionsBlock({ partId }: { partId: string }) {
  const board = useAppStore((s) => s.board)
  if (!board) return null
  const rows = connectionRows(board, partId)
  if (rows.length === 0) return null
  const names = (id: string) => partName(board, id)

  return (
    <Group name="connections" title="Connections" count={rows.length}>
      <ul className={styles.rows}>
        {rows.map((row) => (
          <Row key={row.key} row={row} names={names} />
        ))}
      </ul>
    </Group>
  )
}
