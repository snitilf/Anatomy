import clsx from 'clsx'
import { Eye } from 'lucide-react'
import styles from './WatchBadge.module.css'
import { useWorkspace } from './workspaceContext'

/**
 * A quiet line that names the file the app watches, while a repository folder is open: a new revision, or a first board,
 * opens on its own. Nothing shows for a board from a file or an example, or for a folder that waits to be allowed again.
 */
export function WatchBadge({ className }: { className?: string | undefined }) {
  const { folder } = useWorkspace()
  if (!folder || folder.state === 'reopen') return null
  return (
    <p className={clsx(styles.badge, className)} data-watching="">
      <Eye className={styles.icon} size={12} strokeWidth={1.5} aria-hidden="true" />
      <span>Watching {folder.name}/.anatomy/board.json</span>
    </p>
  )
}
