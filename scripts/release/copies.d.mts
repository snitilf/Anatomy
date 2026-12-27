export interface SafetyCopy {
  /** 32 hex characters. It names the same text also after the copy became a dated one. */
  id: string
  /** The real path of the project folder the copy comes from. It may be gone. */
  folder: string
  /** Whether that is the folder of the question. */
  here: boolean
  /** ISO time. */
  savedAt: string
  /** How many items it holds: notes, links, marks, proposals, reconnects and archive entries. At least 1. */
  items: number
}

export interface CopyStore {
  /**
   * Keeps a copy of a layer that was written in this folder. A text with no valid board ID is left out. Never rejects, and the copies
   * are made one after the other in the order of the calls. Resolves when the copy is done, or after 10 seconds.
   */
  keep: (rootPath: string, bytes: Buffer, replaced?: string | null) => Promise<void>
  /**
   * Up to 5 copies of this folder, newest first, with the one that has the most items among them. Then the newest one of each other
   * folder with this board, newest first. A copy that cannot be read or holds no item is left out.
   */
  list: (rootPath: string, boardId: string) => Promise<SafetyCopy[]>
  /** The text of one copy of this board. */
  read: (boardId: string, id: string) => Promise<string | undefined>
  /** The SHA-256 of the latest copy of this folder, also when it holds no item. */
  last?: (rootPath: string, boardId: string) => Promise<string | undefined>
}

export interface CopyOptions {
  now?: () => number
  /** Told once of the first copy that fails. */
  log?: (text: string) => void
  /** How long a caller waits at most. */
  waitMs?: number
}

export function copyStore(homeDir: string, options?: CopyOptions): CopyStore
