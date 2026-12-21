import { clsx } from 'clsx'
import { useCommand } from '../commands/context'
import { ExampleList } from './ExamplesMenu'
import styles from './OpenMenu.module.css'
import rows from './rows.module.css'
import { RecentFolderList } from './RecentFolderList'
import { SavedBoardList } from './SavedBoards'
import { useWorkspace } from './workspaceContext'

export interface OpenMenuListsProps {
  /** Closes the menu. */
  onChosen: () => void
}

/** The lists of the Open menu. They have a script of their own, which loads once the page is idle (`preloadWhenIdle`). */
export function OpenMenuLists({ onChosen }: OpenMenuListsProps) {
  const { saved, recentFolders } = useWorkspace()
  const start = useCommand('start')
  const StartIcon = start.command.icon
  return (
    <>
      {recentFolders.some((row) => !row.older) && (
        <section className={styles.section} aria-labelledby="open-recent-folders">
          <h2 className={styles.heading} id="open-recent-folders">
            Recent folders
          </h2>
          <RecentFolderList onChosen={onChosen} />
        </section>
      )}
      {saved.length > 0 && (
        <section className={styles.section} aria-labelledby="open-saved">
          <h2 className={styles.heading} id="open-saved">
            Recent
          </h2>
          <SavedBoardList onChosen={onChosen} />
        </section>
      )}
      <section className={styles.section} aria-labelledby="open-examples">
        <h2 className={styles.heading} id="open-examples">
          Examples
        </h2>
        <ExampleList onChosen={onChosen} />
      </section>
      {start.visible && (
        <div className={styles.section}>
          <button
            type="button"
            className={clsx(rows.row, rows.nav)}
            onClick={() => {
              onChosen()
              start.run()
            }}
          >
            <StartIcon className={rows.icon} size={14} strokeWidth={1.5} aria-hidden="true" />
            {start.label}
          </button>
        </div>
      )}
    </>
  )
}
