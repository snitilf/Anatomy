import { clsx } from 'clsx'
import { Popover } from '@base-ui/react/popover'
import { useState, type ReactElement } from 'react'
import { useCommand } from '../commands/context'
import { normalPath } from '../workspace/normalPath'
import { ExampleList } from './ExamplesMenu'
import styles from './OpenMenu.module.css'
import rows from './rows.module.css'
import { RecentFolderList } from './RecentFolderList'
import { useWorkspace } from './workspaceContext'

/** A press leaves focus on the trigger. Only a keyboard opening moves it into the panel, so no ring flashes on the first button. */
const focusOnKeyboard = (openType: string) => openType === 'keyboard'

/**
 * The menu of the title: the other project folders opened before, the examples, a copy of this board, and the way home.
 * A folder that is gone, an older one, and a board that only this browser keeps are on the home page.
 * It is a popover and not a menu because Tab walks its rows, which stand in lists with a heading.
 */
export function OpenMenu({
  trigger,
  title,
}: {
  trigger: ReactElement
  /** The whole title, when the bar shows only a part of it. */ title?: string | undefined
}) {
  const { recentFolders, folder, folderPath } = useWorkspace()
  const here = folder && folderPath !== undefined ? normalPath(folderPath) : undefined
  const folders = recentFolders.filter((row) => !row.older && !row.gone && row.path !== here)
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner className={styles.positioner} side="bottom" align="start" sideOffset={4} collisionPadding={12}>
          <Popover.Popup className={styles.panel} aria-label="Open" data-dismissible initialFocus={focusOnKeyboard}>
            {title !== undefined && (
              <p className={styles.whole} dir="auto">
                {title}
              </p>
            )}
            {folders.length > 0 && (
              <section className={styles.section} aria-labelledby="open-recent-folders">
                <h2 className={styles.heading} id="open-recent-folders">
                  Recent folders
                </h2>
                <RecentFolderList folders={folders} onChosen={close} />
              </section>
            )}
            <section className={styles.section} aria-labelledby="open-examples">
              <h2 className={styles.heading} id="open-examples">
                Examples
              </h2>
              <ExampleList onChosen={close} />
            </section>
            <div className={styles.section}>
              <CommandRow id="download" onChosen={close} />
              <CommandRow id="start" onChosen={close} />
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

/** A command as a row of the menu. */
function CommandRow({ id, onChosen }: { id: string; onChosen: () => void }) {
  const { command, label, run } = useCommand(id)
  const Icon = command.icon
  return (
    <button
      type="button"
      className={clsx(rows.row, rows.nav)}
      onClick={() => {
        onChosen()
        run()
      }}
    >
      <Icon className={rows.icon} size={14} />
      {label}
    </button>
  )
}
