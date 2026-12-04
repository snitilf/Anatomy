import type { FileVersion, Folder } from './folder'

/**
 * The saves of `layer.json` that the windows of this browser made, one log for each folder. A version that these saves explain was
 * written by a window, and what it lacks was deleted by a user. Any other version was put there by something else: a checkout of
 * git, a sync service, a person. The page that finds it keeps its own notes as a copy first.
 *
 * Windows tell each other over a `BroadcastChannel`, which may be late, out of order, or lost. So the rule only ever says "explained"
 * for an unbroken row of saves, and every doubt costs one more copy, never a note.
 */

/** Where the log of a folder stood at some moment. */
export interface Place {
  /** Names the log. A log that was dropped and made again has another one, so no old place fits it. */
  readonly epoch: string
  /** How many saves the log has taken in all, also those that were dropped from its start. */
  readonly at: number
}

/** One save: it replaced `from` (null: no file) and wrote `to`. */
export interface Save {
  readonly from: FileVersion | null
  readonly to: FileVersion
}

/** What a window tells the others, and what a window reads from them. */
export interface Announcement extends Save {
  readonly key: string
}

interface Row {
  readonly epoch: string
  /** The number of the save at the start of `saves`. */
  first: number
  saves: Save[]
}

/** Saves that a folder keeps. A page whose place is older than that is not explained, so it keeps a copy. */
const MAX_SAVES = 256
/** Folders that are kept. The one that was used longest ago goes first. */
const MAX_FOLDERS = 16
const MAX_KEY_LENGTH = 512
const VERSION = /^[0-9a-f]{64}$/

export interface SaveLog {
  /** Where the log of the folder stands now. A page reads it before it reads the file, and keeps it with what it read. */
  place(key: string): Place
  /** A window wrote `to` over `from`. Tells the other windows. */
  announce(key: string, from: FileVersion | null, to: FileVersion): void
  /**
   * Whether the saves after `place` lead from the version that the page knew (`known`) to the one it found. The leading save may
   * be the one that gave the page its version, and that one can come late, so a row that starts after it counts too. The row must end
   * at `found`: a version that was saved over later is not the file as the windows left it.
   */
  explains(key: string, place: Place | undefined, known: FileVersion | null, found: FileVersion): boolean
  /** What another window announced. Anything that is not an announcement is dropped. */
  receive(data: unknown): void
}

const newEpoch = (): string => {
  const bytes = new Uint8Array(8)
  if (typeof crypto === 'undefined') return Math.random().toString(16).slice(2)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const isVersion = (value: unknown): value is FileVersion => typeof value === 'string' && VERSION.test(value)

function asAnnouncement(data: unknown): Announcement | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const { key, from, to } = data as Record<string, unknown>
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) return undefined
  if (!isVersion(to) || (from !== null && !isVersion(from))) return undefined
  return { key, from, to }
}

/**
 * The name that the windows of one folder share: what the server calls it, else its path, else its name. A folder that the browser
 * picked has only its name, so two folders of one name share a log. That can only cost a copy, since a save is told by the
 * hashes of its texts.
 */
export const folderKey = (folder: Pick<Folder, 'key' | 'path' | 'name'>): string => (folder.key ?? folder.path ?? folder.name).slice(0, MAX_KEY_LENGTH)

/** A log. `post` tells the other windows. */
export function createSaveLog(post?: (message: Announcement) => void): SaveLog {
  const rows = new Map<string, Row>()
  const rowOf = (key: string): Row => {
    let row = rows.get(key)
    if (row) rows.delete(key)
    else row = { epoch: newEpoch(), first: 0, saves: [] }
    rows.set(key, row)
    if (rows.size > MAX_FOLDERS) {
      const oldest = rows.keys().next()
      if (!oldest.done) rows.delete(oldest.value)
    }
    return row
  }
  const note = (key: string, save: Save) => {
    const row = rowOf(key)
    // Two windows can write the same bytes, each over the version that it knew. The file went to `to` once, so a save that ends
    // where the one before it ended adds no step, and the row stays a chain.
    if (row.saves.at(-1)?.to === save.to) return
    row.saves.push(save)
    if (row.saves.length > MAX_SAVES) {
      row.saves.shift()
      row.first++
    }
  }
  const log: SaveLog = {
    place(key) {
      const row = rowOf(key)
      return { epoch: row.epoch, at: row.first + row.saves.length }
    },
    announce(key, from, to) {
      note(key, { from, to })
      try {
        post?.({ key, from, to })
      } catch {
        // A window that cannot tell the others costs them a copy, which is what a lost message costs.
      }
    },
    explains(key, place, known, found) {
      const row = rows.get(key)
      if (!row || !place || place.epoch !== row.epoch || place.at < row.first) return false
      const rest = row.saves.slice(place.at - row.first)
      const leads = (saves: readonly Save[]) => {
        let now = known
        for (const save of saves) {
          if (save.from !== now) return false
          now = save.to
        }
        return saves.length > 0 && now === found
      }
      return leads(rest) || leads(rest.slice(rest.findIndex((save) => save.to === known) + 1))
    },
    receive(data) {
      const message = asAnnouncement(data)
      if (message) note(message.key, { from: message.from, to: message.to })
    },
  }
  return log
}

function browserLog(): SaveLog {
  if (typeof BroadcastChannel === 'undefined') return createSaveLog()
  const channel = new BroadcastChannel('anatomy-saves')
  const log = createSaveLog((message) => channel.postMessage(message))
  channel.onmessage = (event: MessageEvent<unknown>) => log.receive(event.data)
  // A channel that is open keeps a process alive.
  ;(channel as { unref?: () => void }).unref?.()
  return log
}

let shared: SaveLog | undefined
const own = () => (shared ??= browserLog())

/** The log of this page. It is made when the first folder is opened, and listens on the channel from then on. */
export const windowSaves: SaveLog = {
  place: (key) => own().place(key),
  announce: (key, from, to) => own().announce(key, from, to),
  explains: (key, place, known, found) => own().explains(key, place, known, found),
  receive: (data) => own().receive(data),
}
