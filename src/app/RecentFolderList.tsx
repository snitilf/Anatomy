import { clsx } from 'clsx'
import { useId } from 'react'
import { goneMessage } from '../workspace/recent'
import buttons from './buttons.module.css'
import styles from './SavedBoards.module.css'
import { useCutTitle } from './useCutTitle'
import { useWorkspace } from './workspaceContext'

/**
 * The folders opened before, each with Open. A folder that is not there says so in its own row, with the one thing to do about
 * it: take it out of the list. `lead` gives the rows the lead of an icon row, as in `SavedBoardList`.
 */
export function RecentFolderList({ onChosen, lead }: { onChosen?: () => void; lead?: boolean }) {
  const { recentFolders, openRecent, forgetRecent } = useWorkspace()
  const id = useId()
  return (
    <ul className={clsx(styles.list, lead && styles.lead)}>
      {recentFolders.map((row) => {
        const said = `${id}${row.key}`
        return (
          <li key={row.key} className={styles.item}>
            <span className={styles.info}>
              <FolderName name={row.name} cut={lead === true} />
              {row.gone ? (
                <span className={styles.meta} id={said}>
                  {goneMessage(row.name, row.path)}
                </span>
              ) : (
                row.path !== undefined && <span className={styles.meta}>{row.path}</span>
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
                  aria-label={`Open ${row.name}`}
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
