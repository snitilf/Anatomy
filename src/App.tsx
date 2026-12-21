import { AppStoreProvider } from './app/AppStoreProvider'
import { LazyToaster } from './app/LazyToaster'
import { Shell } from './app/Shell'
import { WorkspaceProvider } from './app/workspace'
import { testFolderAccess } from './workspace/testFolder'

// End-to-end builds (`vite build --mode e2e`) can stand in a folder kept in this browser for the command's folder.
// In every other build the condition is false at build time, and the test folder is not bundled.
const folderAccess = import.meta.env.MODE === 'e2e' ? testFolderAccess() : undefined

export default function App() {
  return (
    <AppStoreProvider>
      <WorkspaceProvider folderAccess={folderAccess}>
        <Shell />
      </WorkspaceProvider>
      <LazyToaster />
    </AppStoreProvider>
  )
}
