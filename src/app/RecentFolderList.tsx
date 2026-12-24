import { clsx } from 'clsx'
import { useId } from 'react'
import { Folder } from '../icons/icons'
import { plain, plainPath } from '../workspace/plain'
import { unreadableMessage } from '../workspace/recent'
import styles from './RecentFolderList.module.css'
import rows from './rows.module.css'
import { useCutTitle } from './useCutTitle'
import { useWorkspace, type RecentRow } from './workspaceContext'

/** Folders opened before, for the menu of the title. The whole row opens the folder. One that may not be read says so, and a press tries again. */
export function RecentFolderList({ folders, onChosen }: { folders: readonly RecentRow[]; onChosen: () => void }) {
  const { openRecent } = useWorkspace()
  const id = useId()
  return (
    <ul className={styles.list}>
      {folders.map((row) => {
        const under = `${id}${row.key}`
        return (
          <li key={row.key}>
            <button
              type="button"
              className={clsx(rows.row, rows.nav)}
              aria-label={`Open ${plain(row.name)}`}
              aria-describedby={under}
              onClick={() => {
                onChosen()
                openRecent(row.key)
              }}
            >
              <Folder className={clsx(rows.icon, styles.glyph)} size={14} />
              <span className={styles.info}>
                <Line className={styles.name}>{plain(row.name)}</Line>
                <Line id={under} className={styles.path}>
                  {row.unreadable ? unreadableMessage(row.path) : plainPath(row.path)}
                </Line>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** One line, cut short where the menu ends, and only then with its whole text as the title. */
function Line({ children, id, className }: { children: string; id?: string; className: string | undefined }) {
  const ref = useCutTitle<HTMLSpanElement>(children)
  return (
    <span ref={ref} id={id} className={className} data-cut>
      {children}
    </span>
  )
}
