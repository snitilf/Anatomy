import { clsx } from 'clsx'
import { Copy } from '../icons/icons'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import styles from './EmptyState.module.css'
import { Tip } from './Tip'
import { toast } from './toast'

/** It works with and without an installed Anatomy, so the page never names a command that the user may not have. */
const COMMAND = 'npx @snitilf/anatomy'

/** The command of a project, to read. */
export function CommandName() {
  return <code className={styles.path}>{COMMAND}</code>
}

/** The command of a project, with a button that copies it. */
export function CommandField() {
  const copy = () => void copyText(COMMAND).then((ok) => (ok ? toast('Copied') : toast.error('Could not copy')))
  return (
    <span className={styles.command}>
      <CommandName />
      <Tip label="Copy command">
        <button type="button" className={clsx(buttons.button, buttons.small, buttons.quiet, buttons.icon)} aria-label="Copy command" onClick={copy}>
          <Copy size={14} />
        </button>
      </Tip>
    </span>
  )
}
