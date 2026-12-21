import { clsx } from 'clsx'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import buttons from './buttons.module.css'
import { copyText } from './clipboard'
import styles from './EmptyState.module.css'

/** The command of a project, with a button that copies it. */
export function CommandField() {
  const copy = () => void copyText('anatomy').then((ok) => (ok ? toast('Command copied') : toast.error('Could not copy the command')))
  return (
    <span className={styles.command}>
      <code className={styles.path}>anatomy</code>
      <button type="button" className={clsx(buttons.button, buttons.small, buttons.quiet)} aria-label="Copy command" onClick={copy}>
        <Copy size={14} strokeWidth={1.5} aria-hidden="true" />
        Copy
      </button>
    </span>
  )
}
