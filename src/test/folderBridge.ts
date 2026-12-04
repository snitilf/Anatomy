import type * as FolderModule from '../workspace/folder'
import type { BridgeEvents } from '../workspace/bridge'
import type { FolderAccess } from '../workspace/folder'

// This module holds no value import from the workspace, so a `vi.mock` of `../workspace/folder` can load it while the mock is built.

/** The folder access of a page that looks for its own, and what it hears of the server. */
export const bridge = { access: undefined as FolderAccess | undefined, events: undefined as BridgeEvents | undefined }

/** The module of the folder access with a detector that hands the page `bridge.access` and keeps what it hears of the server. */
export function withBridge(original: typeof FolderModule): typeof FolderModule {
  return {
    ...original,
    detectFolderAccess: (_ask, _win, _doc, events) => {
      bridge.events = events
      return bridge.access
    },
  }
}
