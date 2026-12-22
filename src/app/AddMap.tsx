import { bridgeToken } from '../workspace/bridge'
import { CommandField } from './CommandField'
import styles from './EmptyState.module.css'
import { useWorkspace } from './workspaceContext'

/**
 * How another map is added, beside the title of the maps. A page with no bridge, or whose server stopped, offers no command to
 * copy as if it worked from here.
 */
export function AddMap() {
  const { stopped } = useWorkspace()
  const command = <code className={styles.path}>anatomy</code>
  if (bridgeToken() === undefined) return <p className={styles.add}>To add one, install Anatomy on your computer, then run {command} in its folder.</p>
  if (stopped) return <p className={styles.add}>To add one, run {command} in its folder.</p>
  return (
    <p className={styles.add}>
      To add one, run <CommandField /> in its folder.
    </p>
  )
}
