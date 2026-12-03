import type { Folder, FolderAccess, Permission } from './folder'
import { shelfFiles, type MemoryFile } from './shelf'

export type { MemoryFile }

/**
 * A folder that lives in memory, for tests. `onWrite` sees every write, so a caller can keep the files somewhere.
 * `clock` gives the modification time of each write.
 */
export function createMemoryFolder(
  name: string,
  files: Map<string, MemoryFile> = new Map(),
  options: { permission?: Permission; onWrite?: (files: Map<string, MemoryFile>) => void; clock?: () => number } = {},
): Folder & { files: Map<string, MemoryFile>; grant(permission: Permission): void } {
  let permission: Permission = options.permission ?? 'granted'
  const clock = options.clock ?? (() => Date.now())
  const check = () => {
    if (permission !== 'granted') throw new DOMException('Permission is needed.', 'NotAllowedError')
  }
  return {
    name,
    files,
    grant(next) {
      permission = next
    },
    async permission(ask) {
      if (ask && permission === 'prompt') permission = 'granted'
      return permission
    },
    ...shelfFiles(
      {
        get: (file) => files.get(file),
        set(file, text) {
          files.set(file, { text, lastModified: clock() })
          options.onWrite?.(files)
        },
        delete(file) {
          files.delete(file)
          options.onWrite?.(files)
        },
        names: () => [...files.keys()],
      },
      check,
    ),
  }
}

/** Folder access that always picks the same folder and remembers it in memory. */
export function memoryFolderAccess(folder: Folder | undefined, remembered?: Folder): FolderAccess & { remembered: Folder | undefined } {
  const access = {
    remembered,
    async pick() {
      return folder
    },
    async remember(f: Folder | undefined) {
      access.remembered = f
    },
    async recall() {
      return access.remembered
    },
  }
  return access
}
