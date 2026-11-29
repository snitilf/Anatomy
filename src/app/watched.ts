import { useWorkspace } from './workspaceContext'

/**
 * The name of the folder whose board the app watches, while a repository folder is open. Undefined for a board from a
 * file or an example, and for a folder that waits to be allowed again.
 */
export function useWatched(): string | undefined {
  const { folder } = useWorkspace()
  return folder && folder.state !== 'reopen' ? folder.name : undefined
}
