import type { FolderAccess, Folder } from './folder'
import { shelfFiles, type MemoryFile } from './shelf'

/** The localStorage key an end-to-end test sets to stand in a project folder. */
export const TEST_FOLDER_KEY = 'anatomy:test-folder'

/** Set in a tab that shows something else than the folder, as a tab of the command forgets its folder. */
const LEFT_KEY = 'anatomy:test-folder-left'

interface Stored {
  name: string
  files: Record<string, MemoryFile>
  remembered: boolean
}

const isFile = (value: unknown): value is MemoryFile =>
  typeof value === 'object' &&
  value !== null &&
  'text' in value &&
  typeof value.text === 'string' &&
  'lastModified' in value &&
  typeof value.lastModified === 'number'

/** What a test stored, or undefined when it is not a stand-in folder. */
const isStored = (value: unknown): value is Stored =>
  typeof value === 'object' &&
  value !== null &&
  'name' in value &&
  typeof value.name === 'string' &&
  'remembered' in value &&
  typeof value.remembered === 'boolean' &&
  'files' in value &&
  typeof value.files === 'object' &&
  value.files !== null &&
  Object.values(value.files).every(isFile)

function read(): Stored | undefined {
  try {
    const raw = localStorage.getItem(TEST_FOLDER_KEY)
    const stored = raw === null ? undefined : (JSON.parse(raw) as unknown)
    return isStored(stored) ? stored : undefined
  } catch {
    return undefined
  }
}

const save = (stored: Stored) => localStorage.setItem(TEST_FOLDER_KEY, JSON.stringify(stored))

/**
 * A project folder kept in localStorage, for end-to-end tests of folder mode in a page with no server behind it.
 * Every read goes back to localStorage, so a test can write a new revision of the board as an agent would.
 * Only `vite build --mode e2e` includes it. It is used only when a test has set TEST_FOLDER_KEY.
 */
export function testFolderAccess(): FolderAccess | undefined {
  const first = read()
  if (!first) return undefined
  const change = (edit: (files: Stored['files']) => void) => {
    const stored = read() ?? { ...first, files: {} }
    edit(stored.files)
    save(stored)
  }
  const folder: Folder = {
    name: first.name,
    path: `/${first.name}`,
    ...shelfFiles({
      get(name) {
        const files = read()?.files
        return files !== undefined && Object.hasOwn(files, name) ? files[name] : undefined
      },
      set: (name, text) =>
        change((files) => {
          files[name] = { text, lastModified: Date.now() }
        }),
      delete: (name) =>
        change((files) => {
          delete files[name]
        }),
    }),
  }
  const remember = (on: boolean) => {
    const stored = read()
    if (stored) save({ ...stored, remembered: on })
  }
  // As with the command: the page opens with the folder, and a tab keeps it until it shows something else.
  return {
    launched: async () => (sessionStorage.getItem(LEFT_KEY) === null ? { folder } : undefined),
    leave: () => sessionStorage.setItem(LEFT_KEY, ''),
    remember: async (f) => {
      if (f) sessionStorage.removeItem(LEFT_KEY)
      remember(f !== undefined)
    },
    recall: async () => (read()?.remembered ? folder : undefined),
  }
}
