import { clsx } from 'clsx'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import styles from './EmptyState.module.css'
import { Tip } from './Tip'
import { toast } from './toast'
import { useCopied } from './useCopied'

/** It works with and without an installed Anatomy, so the page never names a command that the user may not have. */
const COMMAND = 'npx @snitilf/anatomy'

/** The command of a project, to read. */
export function CommandName() {
  return <code className={styles.path}>{COMMAND}</code>
}

/** The command of a project, with a button that copies it. */
export function CommandField() {
  const { icon, said, copied } = useCopied()
  const copy = () => void copyText(COMMAND).then((ok) => (ok ? copied() : toast.error('Could not copy')))
  return (
    <span className={styles.command}>
      <CommandName />
      <Tip label="Copy command">
        <button type="button" className={clsx(buttons.button, buttons.small, buttons.quiet, buttons.icon)} aria-label="Copy command" onClick={copy}>
          {icon}
        </button>
      </Tip>
      {said}
    </span>
  )
}
