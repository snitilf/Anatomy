import { clsx } from 'clsx'
import buttons from './buttons.module.css'
import { Modal } from './Modal'
import styles from './Modal.module.css'
import { useWorkspace } from './workspaceContext'

/** The questions the app can ask before it changes or leaves work. */
export function Dialogs() {
  const { deleting, leaving, askDelete, confirmDelete, resolveLeaving, exportNow } = useWorkspace()
  return (
    <>
      {deleting && (
        <Modal title={`Delete ${deleting.title}?`} onCancel={() => askDelete(undefined)}>
          <p className={styles.text}>Removes the board and your notes from this browser.</p>
          <div className={styles.actions}>
            <button type="button" className={buttons.button} onClick={() => askDelete(undefined)}>
              Cancel
            </button>
            <button type="button" className={clsx(buttons.button, styles.danger)} onClick={confirmDelete}>
              Delete board
            </button>
          </div>
        </Modal>
      )}
      {leaving !== undefined && (
        <Modal title={`Leave ${leaving} without saving?`} onCancel={() => resolveLeaving(false)}>
          <p className={styles.text}>Your changes are only on this page and will be lost.</p>
          <div className={styles.actions}>
            <button type="button" className={buttons.button} onClick={() => resolveLeaving(false)}>
              Stay
            </button>
            <button type="button" className={buttons.button} onClick={exportNow}>
              Download a copy
            </button>
            <button type="button" className={clsx(buttons.button, styles.danger)} onClick={() => resolveLeaving(true)}>
              Leave without saving
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
