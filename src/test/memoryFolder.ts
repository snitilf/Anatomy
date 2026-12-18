import { copiesToRemove, MAX_COPIES, MAX_READ_BYTES, workIn } from '../../scripts/release/bridge.mjs'
import { StorageError } from '../workspace/db'
import { KEPT_DIR, type Folder, type FolderAccess } from '../workspace/folder'
import { shelfFiles, type MemoryFile } from '../workspace/shelf'

export type { MemoryFile }

/**
 * A folder that lives in memory, for tests. `onWrite` sees every write, so a caller can keep the files somewhere.
 * `clock` gives the modification time of each write.
 */
export function createMemoryFolder(
  name: string,
  files: Map<string, MemoryFile> = new Map(),
  options: { onWrite?: (files: Map<string, MemoryFile>) => void; clock?: () => number } = {},
): Folder & { files: Map<string, MemoryFile> } {
  const clock = options.clock ?? (() => Date.now())
  const prefix = `${KEPT_DIR}/copy.`
  /** The limit of the kept copies, by the rule of the server itself. */
  const makeRoom = (copy: string) => {
    if (files.has(copy)) return
    const copies = [...files].filter(([file]) => file.startsWith(prefix))
    if (copies.length < MAX_COPIES) return
    const go = copiesToRemove(
      copies.map(([base, { text, lastModified }]) => ({
        base,
        time: lastModified,
        work: new TextEncoder().encode(text).length > MAX_READ_BYTES ? undefined : workIn(text),
      })),
    )
    if (!go) {
      const cause = new Error(`The folder holds ${MAX_COPIES} kept copies already.`)
      throw new StorageError('folder', 'Anatomy could not write to the folder.', { cause })
    }
    for (const file of go) files.delete(file)
  }
  return {
    name,
    path: `/${name}`,
    files,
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
      },
      undefined,
      makeRoom,
    ),
  }
}

/**
 * Folder access over folders in memory, for tests. `launched` is the folder that the command opened the page with, and
 * `remembered` the one of the last visit. `next` is the folder of the one recent row, which a test sets before it opens that row.
 */
export function memoryFolderAccess(
  launched: Folder | undefined,
  remembered?: Folder,
): FolderAccess & { remembered: Folder | undefined; next: Folder | undefined } {
  let ticket = launched
  const access = {
    remembered,
    next: launched,
    async launched() {
      const folder = ticket
      ticket = undefined
      return folder && { folder }
    },
    async remember(f: Folder | undefined) {
      access.remembered = f
    },
    async recall() {
      return access.remembered
    },
    async recent() {
      const listed = access.next
      if (!listed) return []
      return [
        {
          key: 'next',
          name: listed.name,
          path: listed.path,
          gone: async () => false,
          unreadable: async () => false,
          open: async () => ({ folder: access.next ?? listed }),
          forget: async () => {},
        },
      ]
    },
  }
  return access
}
