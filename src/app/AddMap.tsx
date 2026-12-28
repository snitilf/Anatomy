import { bridgeToken } from '../workspace/bridge'
import { CommandField, CommandName } from './CommandField'
import styles from './EmptyState.module.css'
import { useWorkspace } from './workspaceContext'

/**
 * How another map is added, beside the title of the maps. A page with no bridge, or whose server stopped, offers no command to
 * copy as if it worked from here.
 */
export function AddMap() {
  const { stopped } = useWorkspace()
  const isHere = bridgeToken() !== undefined && !stopped
  return <p className={styles.add}>To add one, run {isHere ? <CommandField /> : <CommandName />} in its folder.</p>
}
