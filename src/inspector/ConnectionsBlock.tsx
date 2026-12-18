import { clsx } from 'clsx'
import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import buttons from '../app/buttons.module.css'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import { useCutTitle } from '../app/useCutTitle'
import { connectionRows, type ConnectionRow } from './flowRows'
import { partName } from './names'
import styles from './Flow.module.css'
import { usePanel } from './panelContext'
import { Group } from './bits'
import { spotProps } from './spotlight'

/** One connection at a part: direction arrow as row icon, other part as name, line's label as meta at the right. */
function Row({ row, names }: { row: ConnectionRow; names: (id: string) => string | undefined }) {
  const { choose } = usePanel()
  const Glyph = row.side === 'in' ? ArrowLeft : ArrowRight
  const name = names(row.part)
  const whatRef = useCutTitle<HTMLButtonElement>(row.what)
  const nameRef = useCutTitle<HTMLButtonElement>(name ?? row.part)
  const select = row.select
  return (
    <li className={styles.row} data-yours={row.yours} data-side={row.side} {...spotProps({ parts: [row.part], ...(row.edge ? { edges: [row.edge] } : {}) })}>
      {name === undefined ? (
        <span className={clsx(rowsCss.row, rowsCss.sm, styles.part, styles.gone)}>
          <Glyph className={styles.arrow} size={14} strokeWidth={1.5} aria-hidden="true" />
          <span className={styles.name}>{row.part}</span>
        </span>
      ) : (
        <button type="button" className={clsx(rowsCss.row, rowsCss.sm, styles.part)} ref={nameRef} onClick={() => choose({ type: 'component', id: row.part })}>
          <Glyph className={styles.arrow} size={14} strokeWidth={1.5} aria-hidden="true" />
          <span className={styles.name} data-cut>
            {name}
          </span>
          {row.was !== undefined && (
            <>
              <s className={styles.was}>{names(row.was) ?? row.was}</s>
              <span className="sr-only"> moved from</span>
            </>
          )}
        </button>
      )}
      {select && (
        <button type="button" className={clsx(buttons.button, buttons.quiet, buttons.small, styles.what)} ref={whatRef} onClick={() => choose(select)}>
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
  const { board, layer } = useAppStore(useShallow((s) => ({ board: s.board, layer: s.layer })))
  if (!board) return null
  const rows = connectionRows(board, layer, partId)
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
