import { clsx } from 'clsx'
import { Eye } from 'lucide-react'
import styles from './WatchBadge.module.css'
import { useWatched } from './watched'

/** The watched file on one line: a long folder name gives way at its end, and `/.anatomy/board.json` always shows whole. */
export function WatchedPath({ folder, lead }: { folder: string; lead?: string }) {
  return (
    <span className={styles.path} title={`${folder}/.anatomy/board.json`}>
      <span className={styles.name}>
        {lead}
        {folder}
      </span>
      <span className={styles.rest}>/.anatomy/board.json</span>
    </span>
  )
}

/**
 * A quiet line that names the file the app watches, while a repository folder is open: a new revision, or a first board,
 * opens on its own.
 */
export function WatchBadge({ className }: { className?: string | undefined }) {
  const folder = useWatched()
  if (folder === undefined) return null
  return (
    <p className={clsx(styles.badge, className)} data-watching="">
      <Eye className={styles.icon} size={12} strokeWidth={1.5} aria-hidden="true" />
      <WatchedPath folder={folder} lead="Watching " />
    </p>
  )
}
