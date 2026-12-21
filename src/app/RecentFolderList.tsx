import { clsx } from 'clsx'
import { useId } from 'react'
import { plain, plainPath } from '../workspace/plain'
import { goneMessage, unreadableMessage } from '../workspace/recent'
import { openedAgo } from './openedAgo'
import buttons from './buttons.module.css'
import rows from './rows.module.css'
import styles from './SavedBoards.module.css'
import { useCutTitle } from './useCutTitle'
import { useWorkspace } from './workspaceContext'

/** The folders that the list shows. The browser keeps more of them, for the maps of the home page. */
const SHOWN = 5

/**
 * The folders opened before, each with Open. A folder that is not there says so in its own row, with the one thing to do about
 * it: take it out of the list. A folder that may not be read says so, and keeps Open to try again. `lead` gives the rows the lead of an icon row, as in `SavedBoardList`.
 */
export function RecentFolderList({ onChosen, lead }: { onChosen?: () => void; lead?: boolean }) {
  const { recentFolders, openRecent, forgetRecent } = useWorkspace()
  const id = useId()
  return (
    <ul className={clsx(styles.list, lead && styles.lead)}>
      {recentFolders.slice(0, SHOWN).map((row) => {
        const said = `${id}${row.key}`
        const when = openedAgo(row.openedAt)
        return (
          <li key={row.key} className={clsx(rows.row, rows.nav, styles.item)}>
            <span className={styles.info}>
              <FolderName name={plain(row.name)} cut={lead === true} />
              {row.gone || row.unreadable ? (
                <span className={styles.meta} id={said}>
                  {row.gone ? goneMessage(row.path) : unreadableMessage(row.path)}
                </span>
              ) : (
                <>
                  <span className={styles.meta}>{plainPath(row.path)}</span>
                  {when && <span className={styles.meta}>{when}</span>}
                </>
              )}
            </span>
            <span className={styles.actions}>
              {row.gone ? (
                <button
                  type="button"
                  className={clsx(buttons.button, buttons.quiet, buttons.small)}
                  aria-describedby={said}
                  onClick={() => forgetRecent(row.key)}
                >
                  Remove from the list
                </button>
              ) : (
                <button
                  type="button"
                  className={clsx(buttons.button, buttons.small)}
                  aria-label={`Open ${plain(row.name)}`}
                  aria-describedby={row.unreadable ? said : undefined}
                  onClick={() => {
                    onChosen?.()
                    openRecent(row.key)
                  }}
                >
                  Open
                </button>
              )}
            </span>
          </li>
        )
      })}
    </ul>
  )
}

function FolderName({ name, cut }: { name: string; cut: boolean }) {
  const ref = useCutTitle<HTMLSpanElement>(name)
  return (
    <span ref={ref} className={styles.title} data-cut={cut || undefined}>
      {name}
    </span>
  )
}
