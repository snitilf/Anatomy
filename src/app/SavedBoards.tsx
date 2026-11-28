import clsx from 'clsx'
import type { BoardSummary } from '../workspace/db'
import buttons from './buttons.module.css'
import { useWorkspace } from './workspaceContext'
import styles from './SavedBoards.module.css'

const DAY = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/** The meta line of a Recent entry: the revision, then the day of the save.
 * A recent save is from this year, so the year is noise; an older one says it. */
export function recentMeta(board: BoardSummary): string {
  const date = new Date(board.savedAt)
  if (Number.isNaN(date.getTime())) return `Revision ${board.revision}`
  const year = date.getFullYear() === new Date().getFullYear() ? '' : `, ${date.getFullYear()}`
  return `Revision ${board.revision} · saved ${DAY.format(date)}${year}`
}

/** Boards saved in this space, each with Open and Delete.
 * `lead` gives the rows the 20 px lead of an icon row, for the menu that sits among icon rows. */
export function SavedBoardList({ onChosen, lead }: { onChosen?: () => void; lead?: boolean }) {
  const { saved, openSaved, askDelete } = useWorkspace()
  return (
    <ul className={clsx(styles.list, lead && styles.lead)}>
      {saved.map((board) => (
        <li key={board.id} className={styles.item}>
          <span className={styles.info}>
            <span className={styles.title}>{board.title}</span>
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
