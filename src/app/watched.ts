import { useWorkspace } from './workspaceContext'

/**
 * The name of the folder whose board the app watches, while a project folder is open. Undefined for a saved board or an example.
 */
export function useWatched(): string | undefined {
  const { folder } = useWorkspace()
  return folder?.name
}
