import { clsx } from 'clsx'
import { Popover } from '@base-ui/react/popover'
import { useState, type ReactElement } from 'react'
import { useCommand } from '../commands/context'
import { ExampleList } from './ExamplesMenu'
import styles from './OpenMenu.module.css'
import rows from './rows.module.css'
import { RecentFolderList } from './RecentFolderList'
import { SavedBoardList } from './SavedBoards'
import { useWorkspace } from './workspaceContext'

/** A press leaves focus on the trigger. Only a keyboard opening moves it into the panel, so no ring flashes on the first button. */
const focusOnKeyboard = (openType: string) => openType === 'keyboard'

/**
 * What this page can open: a project folder opened before, a board saved in this browser, or an example.
 * It is a popover and not a menu because saved boards carry two buttons each, which a menu's single list cannot hold.
 * The top bar's folder crumb is its trigger.
 */
export function OpenMenu({ trigger }: { trigger: ReactElement }) {
  const { saved, recentFolders } = useWorkspace()
  const start = useCommand('start')
  const StartIcon = start.command.icon
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="bottom" align="start" sideOffset={4} collisionPadding={12}>
          <Popover.Popup className={styles.panel} aria-label="Open" data-dismissible initialFocus={focusOnKeyboard}>
            {recentFolders.some((row) => !row.older) && (
              <section className={styles.section} aria-labelledby="open-recent-folders">
                <h2 className={styles.heading} id="open-recent-folders">
                  Recent folders
                </h2>
                <RecentFolderList onChosen={close} lead />
              </section>
            )}
            {saved.length > 0 && (
              <section className={styles.section} aria-labelledby="open-saved">
                <h2 className={styles.heading} id="open-saved">
                  Recent
                </h2>
                <SavedBoardList onChosen={close} lead />
              </section>
            )}
            <section className={styles.section} aria-labelledby="open-examples">
              <h2 className={styles.heading} id="open-examples">
                Examples
              </h2>
              <ExampleList onChosen={close} />
            </section>
            {start.visible && (
              <div className={styles.section}>
                <button
                  type="button"
                  className={clsx(rows.row, rows.nav)}
                  onClick={() => {
                    close()
                    start.run()
                  }}
                >
                  <StartIcon className={rows.icon} size={14} strokeWidth={1.5} aria-hidden="true" />
                  {start.label}
                </button>
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
