import { clsx } from 'clsx'
import { MoveRight } from 'lucide-react'
import { useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import rowsCss from '../app/rows.module.css'
import { useAppStore } from '../app/store'
import type { Board } from '../board/schema'
import { frameConnection } from '../canvas/bundleFrame'
import { bundleWords } from '../canvas/bundleWords'
import { bundleGroups } from '../canvas/bundles'
import { useCommands } from '../commands/context'
import type { Layer } from '../layer/model'
import { Heading, Prop, Props } from './bits'
import { endsOf } from './flowRows'
import { partName } from './names'
import { usePanel } from './panelContext'
import { spotProps } from './spotlight'
import styles from './view.module.css'

interface Row {
  id: string
  label: string
  from: string
  to: string
}

function rowsOf(board: Board, layer: Layer | undefined, ids: readonly string[]): Row[] {
  return ids.flatMap((id): Row[] => {
    const r = board.relationships.find((x) => x.id === id)
    if (!r) return []
    const now = endsOf(layer, r)
    return [{ id, label: r.label, from: now.from, to: now.to }]
  })
}

/** What the sidebar shows for a bundle: the pair, how many connections it holds, and each one as a row that opens it on the map. */
export function BundleView({ board, a, b }: { board: Board; a: string; b: string }) {
  const { layer } = useAppStore(useShallow((s) => ({ layer: s.layer })))
  const { choose } = usePanel()
  const { context } = useCommands()
  const reconnects = layer?.reconnects
  const pair = useMemo(() => bundleGroups(board, reconnects ?? []).find((p) => p.a === a && p.b === b), [board, reconnects, a, b])
  if (!pair) return null
  const words = bundleWords(board, pair)
  const rows = rowsOf(board, layer, pair.connectionIds)
  const name = (id: string) => partName(board, id) ?? id
  /** Opens the connection: selects it and frames it so its text reads. */
  const open = (row: Row) => {
    choose({ type: 'relationship', id: row.id })
    requestAnimationFrame(() => {
      const camera = context().camera
      if (camera) frameConnection(camera, camera.rectOf(row.from), camera.rectOf(row.to))
    })
  }
  return (
    <div className={styles.view}>
      <div className={styles.head}>
        <Heading>{words.title}</Heading>
      </div>
      <Props>
        <Prop label="Connections">{pair.count}</Prop>
      </Props>
      <ul className={styles.rows}>
        {rows.map((row) => (
          <li key={row.id} {...spotProps({ parts: [row.from, row.to], edges: [row.id] })}>
            <button type="button" className={clsx(rowsCss.row, rowsCss.sm, styles.multiRow)} data-row={`conn:${row.id}`} onClick={() => open(row)}>
              <MoveRight className={styles.rowIcon} size={14} strokeWidth={1.5} aria-hidden="true" />
              <span className={styles.rowMain}>
                <span className={styles.rowTitle}>{row.label}</span>
                <span className={`${styles.rowMeta} ${styles.rowMetaWrap}`}>
                  {name(row.from)} to {name(row.to)}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
