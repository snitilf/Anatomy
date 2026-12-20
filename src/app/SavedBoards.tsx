import { clsx } from 'clsx'
import buttons from './buttons.module.css'
import rows from './rows.module.css'
import { useCutTitle } from './useCutTitle'
import { recentMeta } from './recent'
import { useWorkspace } from './workspaceContext'
import styles from './SavedBoards.module.css'

/** Boards saved in this browser, each with Open, Download, and Delete.
 * `lead` gives the rows the 20 px lead of an icon row, for the menu that sits among icon rows. */
export function SavedBoardList({ onChosen, lead }: { onChosen?: () => void; lead?: boolean }) {
  const { saved, openSaved, downloadSaved, askDelete } = useWorkspace()
  return (
    <ul className={clsx(styles.list, lead && styles.lead)}>
      {saved.map((board) => (
        <li key={board.id} className={clsx(rows.row, rows.nav, styles.item)}>
          <span className={styles.info}>
            <BoardTitle title={board.title} cut={lead === true} />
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

/** A board's name. Where the row is one line (`lead`) a long name is cut short, and only then it has its full text as the title (D233). */
function BoardTitle({ title, cut }: { title: string; cut: boolean }) {
  const ref = useCutTitle<HTMLSpanElement>(title)
  return (
    <span ref={ref} className={styles.title} data-cut={cut || undefined}>
      {title}
    </span>
  )
}
