import { clsx } from 'clsx'
import { MapTrifold } from '../icons/icons'
import buttons from './buttons.module.css'
import rows from './rows.module.css'
import { useCutTitle } from './useCutTitle'
import { recentMeta } from './recent'
import { useWorkspace } from './workspaceContext'
import styles from './SavedBoards.module.css'

/** Boards saved in this browser, each with Open, Download, and Delete, for the Open menu. */
export function SavedBoardList({ onChosen }: { onChosen?: () => void }) {
  const { saved, openSaved, downloadSaved, askDelete } = useWorkspace()
  return (
    <ul className={styles.list}>
      {saved.map((board) => (
        <li key={board.id} className={clsx(rows.row, rows.nav, styles.item)}>
          <MapTrifold className={clsx(rows.icon, styles.glyph)} size={14} />
          <span className={styles.info}>
            <BoardTitle title={board.title} />
            <span className={styles.meta}>{recentMeta(board)}</span>
          </span>
          <span className={styles.actions}>
            <button
              type="button"
              className={clsx(buttons.button, buttons.small)}
              aria-label={`Open ${board.title}`}
              onClick={() => {
                onChosen?.()
                openSaved(board.id)
              }}
            >
              Open
            </button>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, buttons.small)}
              aria-label={`Download ${board.title}`}
              onClick={() => {
                onChosen?.()
                downloadSaved(board.id)
              }}
            >
              Download
            </button>
            <button
              type="button"
              className={clsx(buttons.button, buttons.quiet, buttons.small, styles.delete)}
              aria-label={`Delete ${board.title}`}
              onClick={() => {
                onChosen?.()
                askDelete(board)
              }}
            >
              Delete
            </button>
          </span>
        </li>
      ))}
    </ul>
  )
}

/** A board's name. The row is one line: a long name is cut short, and only then it has its full text as the title (D233). */
function BoardTitle({ title }: { title: string }) {
  const ref = useCutTitle<HTMLSpanElement>(title)
  return (
    <span ref={ref} className={styles.title} data-cut>
      {title}
    </span>
  )
}
