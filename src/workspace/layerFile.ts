import type { Board } from '../board/schema'
import { mergeLayers } from '../layer/merge'
import { emptyLayer, serializeLayer, type Layer } from '../layer/model'
import { readLayer } from '../layer/upgrade'
import { StorageError } from './db'
import {
  copyFile,
  FileChangedError,
  FILES,
  FileTooLargeError,
  parkedFile,
  versionOfText,
  type CopyFile,
  type FileName,
  type FileVersion,
  type Folder,
} from './folder'

/**
 * The rules of `layer.json`. A save names the version it replaces, so a file that somebody else wrote is seen before it is
 * replaced. Then both versions become one, and what one layer cannot hold is kept as a copy first. The layer of another board
 * is parked until its board returns. A file that cannot be read is never replaced.
 */

/** The layer of another board, found in `layer.json`. */
interface Foreign {
  boardId: string
  text: string
  version: FileVersion
}

/** What the page knows about the layer file of a folder. */
export interface LayerFileState {
  /** The version the next save replaces. Null when there is no file. */
  version: FileVersion | null
  /** The last layer that the page and the file shared. Undefined when they never did. */
  base: Layer | undefined
  /** The file could not be read. No save writes over it until one can read it. */
  blocked?: true
  /** The layer of another board that could not be parked. The next save does it first. */
  toPark?: Foreign
  /** The parked file whose notes the page holds, and the layer in it. It goes once they are in `layer.json`. */
  parked?: { version: FileVersion; base: Layer; said?: true }
  /** Texts whose write failed without an answer. One of them may be in the file all the same, with the layer it was made from. */
  tried?: readonly { version: FileVersion; layer: Layer }[]
  /** The kept copies that a save which then failed has spoken of. */
  told?: readonly FileVersion[]
}

/** The layer could not be written. `cause` is what the folder said, and `state` is for the next save. */
export class LayerSaveError extends Error {
  readonly state: LayerFileState
  constructor(cause: unknown, state: LayerFileState) {
    super('The layer could not be written.', { cause })
    this.name = 'LayerSaveError'
    this.state = state
  }
}

const SAY = {
  unreadable: (copy: CopyFile) => `${FILES.layer} could not be read, so it was kept as ${copy} and a new one starts.`,
  newer: (copy: CopyFile) => `Some saved work is from a newer version of Anatomy. It was kept as ${copy}.`,
  conflict: (copy: CopyFile) => `Another window changed the same notes. Its version was kept as ${copy}.`,
  parked: 'The notes of the board that was here before are kept. They come back when that board does.',
  blocked: `Anatomy cannot read ${FILES.layer}, so it will not replace it. Your changes stay on this page.`,
  moved: 'This folder now holds another board. Your notes on this one are kept for when it returns.',
  busy: `Another program keeps changing ${FILES.layer}.`,
} as const

/** This module loads with the first folder, and the page merges with the code that the save merges with. */
export { mergeLayers }

type Say = (notice: string) => void

/** How often a save starts again because somebody else wrote the file meanwhile. */
const ROUNDS = 3
const MAX_TRIED = 4

/** What a layer file holds. A file with no text is a missing one with a version. */
type Found =
  | { kind: 'missing'; version: FileVersion | null }
  | { kind: 'layer'; text: string; version: FileVersion; layer: Layer; newer: boolean }
  | ({ kind: 'other' } & Foreign)
  | { kind: 'bad'; text: string; version: FileVersion }

const inFolder = (error: unknown): StorageError =>
  error instanceof StorageError ? error : new StorageError('folder', 'Anatomy could not write to the folder.', { cause: error })

const isStopped = (error: unknown): boolean => error instanceof StorageError && error.kind === 'stopped'

function parse(text: string, board?: Board): { layer: Layer; newer: boolean } | undefined {
  try {
    const result = readLayer(JSON.parse(text), board)
    return result.ok ? { layer: result.layer, newer: result.dropped !== undefined } : undefined
  } catch {
    return undefined
  }
}

/**
 * Reads a text. A file that is being replaced can fail one read, so a read that failed runs once more. Rejects for bytes that
 * are not text, since a copy of what was read would not hold them.
 */
async function readText(folder: Folder, file: FileName): Promise<{ text: string; version: FileVersion } | undefined> {
  const found = await folder.read(file).catch((error: unknown) => {
    if (isStopped(error) || error instanceof FileTooLargeError) throw error
    return folder.read(file)
  })
  if (found?.text.includes('�') && (await versionOfText(found.text)) !== found.version) throw new Error(`${file} is not text.`)
  return found
}

async function look(folder: Folder, file: FileName, board: Board): Promise<Found> {
  const found = await readText(folder, file)
  if (!found?.text) return { kind: 'missing', version: found?.version ?? null }
  const { text, version } = found
  const { layer, newer = false } = parse(text, board) ?? {}
  if (!layer) return { kind: 'bad', text, version }
  return layer.boardId === board.id ? { kind: 'layer', text, version, layer, newer } : { kind: 'other', boardId: layer.boardId, text, version }
}

/** Writes over one version of a file. An answer that was lost counts: then the file holds this very text. */
async function replace(folder: Folder, file: FileName, text: string, ifVersion: FileVersion | null): Promise<FileVersion> {
  try {
    return (await folder.write(file, text, { ifVersion })).version
  } catch (error) {
    if (error instanceof FileChangedError && error.actual !== null && error.actual === (await versionOfText(text))) return error.actual
    throw error
  }
}

/** Keeps a text under a name that is made from it, so the same text is kept once. */
async function keep(folder: Folder, text: string): Promise<CopyFile> {
  const name = copyFile(await versionOfText(text))
  await folder.write(name, text)
  return name
}

/** Keeps a copy of each layer that the page could not merge, and says so. */
export async function keepLayers(folder: Folder, layers: readonly Layer[], say: Say): Promise<void> {
  for (const layer of layers) {
    try {
      say(SAY.conflict(await keep(folder, serializeLayer(layer))))
    } catch (error) {
      throw inFolder(error)
    }
  }
}

/** Puts the layer of another board where it waits for its board. Another text that waits there is kept as a copy first. */
async function park(folder: Folder, { boardId, text }: Foreign): Promise<void> {
  const file = parkedFile(boardId)
  for (let round = 1; ; round++) {
    const there = await readText(folder, file)
    if (there?.text === text) return
    if (there?.text) await keep(folder, there.text)
    try {
      await replace(folder, file, text, there?.version ?? null)
      return
    } catch (error) {
      if (!(error instanceof FileChangedError) || round === ROUNDS) throw error
    }
  }
}

/**
 * Parks the layer in the backup that an earlier version of Anatomy kept, when nothing is parked for its board. `live` is the
 * board whose layer is in the folder. The backup stays. The copy says that it was adopted, so it is adopted once. A failure
 * leaves it for the next time.
 */
async function adoptBackup(folder: Folder, live: string | undefined): Promise<void> {
  try {
    const backup = await readText(folder, FILES.layerBackup)
    const boardId = backup && parse(backup.text)?.layer.boardId
    if (!backup || boardId === undefined || boardId === live) return
    const adopted = copyFile(await versionOfText(backup.text))
    const file = parkedFile(boardId)
    if ((await folder.stat(adopted)) || (await folder.stat(file))) return
    await replace(folder, file, backup.text, null)
    await keep(folder, backup.text)
  } catch {
    // The backup is where it was.
  }
}

/** Reads the layer of a board from its folder, and brings back a parked one. Rejects only while the server is stopped. */
export async function openLayerFile(folder: Folder, board: Board): Promise<{ layer: Layer; state: LayerFileState; notices: string[] }> {
  const notices: string[] = []
  let layer = emptyLayer(board.id)
  let found: Found
  try {
    found = await look(folder, FILES.layer, board)
  } catch (error) {
    if (isStopped(error)) throw error
    return { layer, state: { version: null, base: undefined, blocked: true }, notices: [SAY.blocked] }
  }
  const state: LayerFileState = { version: found.version, base: undefined }
  await adoptBackup(folder, found.kind === 'layer' ? board.id : undefined)

  if (found.kind === 'other') {
    const { boardId, text, version } = found
    notices.push(SAY.parked)
    try {
      await park(folder, { boardId, text, version })
    } catch (error) {
      if (isStopped(error)) throw error
      state.toPark = { boardId, text, version }
    }
  }
  const parked = async () => {
    const there = await look(folder, parkedFile(board.id), board).catch(() => undefined)
    return there?.kind === 'layer' ? there : undefined
  }
  let own = await parked()
  if (own && (found.kind === 'missing' || found.kind === 'other') && !state.toPark) {
    try {
      found = { ...own, version: await replace(folder, FILES.layer, own.text, found.version) }
    } catch (error) {
      if (isStopped(error)) throw error
      // The page has the notes, and the next save puts them in place.
    }
  }

  if (found.kind === 'layer' || found.kind === 'bad') {
    state.version = found.version
    if (found.kind === 'layer') state.base = layer = found.layer
    if (found.kind === 'bad' || found.newer) {
      try {
        notices.push(SAY[found.kind === 'bad' ? 'unreadable' : 'newer'](await keep(folder, found.text)))
      } catch (error) {
        if (isStopped(error)) throw error
        // The first save finds the file again, and keeps it before it writes.
        state.version = null
      }
    }
  }

  if (own && found.kind === 'layer' && own.text === found.text) {
    const same = await folder.remove(parkedFile(board.id), { ifVersion: own.version }).then(
      () => true,
      () => false,
    )
    own = same ? undefined : await parked()
  }
  if (own && !(found.kind === 'layer' && own.text === found.text)) {
    const merged = mergeLayers(undefined, layer, own.layer)
    try {
      if (!merged.ok || !merged.keepsTheirs || own.newer) notices.push(SAY[own.newer ? 'newer' : 'conflict'](await keep(folder, own.text)))
      if (merged.ok) layer = merged.layer
      state.parked = { version: own.version, base: own.layer }
    } catch (error) {
      if (isStopped(error)) throw error
      // It waits in its own file for the next open.
    }
  }
  return { layer, state, notices }
}

/**
 * Writes the layer to the folder, over the version the page knows. When somebody else wrote the file, both versions become
 * one, and `merged` is what the page takes: the layer it handed in, and the one that is in the file now. Rejects with a
 * `LayerSaveError` when the layer is not written, and then nothing in the folder is lost.
 */
export async function saveLayerFile(
  folder: Folder,
  board: Board,
  before: LayerFileState,
  layer: Layer,
  say: Say,
): Promise<{ state: LayerFileState; merged?: { base: Layer | undefined; theirs: Layer } }> {
  const state = { ...before }
  let mine = layer
  let base = state.base
  let { version } = state
  const merged = () => (mine === layer ? {} : { merged: { base: layer, theirs: mine } })

  /** Keeps a copy of a version, and says so unless the last save did. */
  const keepFound = async (text: string, notice: (copy: CopyFile) => string) => {
    try {
      const copy = await keep(folder, text)
      const id = await versionOfText(text)
      if (state.told?.includes(id)) return
      state.told = [...(state.told ?? []), id]
      say(notice(copy))
    } catch (error) {
      throw inFolder(error)
    }
  }
  const read = async (): Promise<Found> => {
    try {
      const found = await look(folder, FILES.layer, board)
      delete state.blocked
      return found
    } catch (error) {
      if (isStopped(error)) throw error
      if (!state.blocked) say(SAY.blocked)
      state.blocked = true
      throw inFolder(error)
    }
  }
  /** Makes one of both versions. What one layer cannot hold of theirs is kept first. */
  const take = async (found: Found & { kind: 'layer' }, shared: Layer | undefined) => {
    const result = mergeLayers(shared, mine, found.layer)
    if (found.newer) await keepFound(found.text, SAY.newer)
    else if (!result.ok || !result.keepsTheirs) await keepFound(found.text, SAY.conflict)
    if (result.ok) mine = result.layer
    return result.ok
  }
  /** The layer that a version of the file was made from, when this page made it. */
  const origin = (of: FileVersion) => (state.parked?.version === of ? state.parked.base : state.tried?.find((t) => t.version === of)?.layer)

  const parkMine = async () => {
    const file = parkedFile(board.id)
    const there = await look(folder, file, board)
    if (there.kind === 'layer') await take(there, origin(there.version))
    else if (there.kind !== 'missing') await keep(folder, there.text)
    const parked = await replace(folder, file, serializeLayer(mine), there.version)
    if (!state.parked?.said) say(SAY.moved)
    state.parked = { version: parked, base: mine, said: true }
  }

  try {
    if (state.toPark) {
      try {
        await park(folder, state.toPark)
      } catch (error) {
        throw inFolder(error)
      }
      delete state.toPark
    }
    let found = state.blocked ? await read() : undefined
    for (let round = 1; ; round++) {
      let changed: FileChangedError | undefined
      if (!found) {
        const text = serializeLayer(mine)
        try {
          const written = await replace(folder, FILES.layer, text, version)
          // A parked file that somebody changed stays, and opens with the board the next time.
          if (state.parked) await folder.remove(parkedFile(board.id), { ifVersion: state.parked.version }).catch(() => {})
          return { state: { version: written, base: mine }, ...merged() }
        } catch (error) {
          if (!(error instanceof FileChangedError)) {
            state.tried = [...(state.tried ?? []), { version: await versionOfText(text), layer }].slice(-MAX_TRIED)
            throw error
          }
          changed = error
        }
      }
      if (round > ROUNDS || (changed && round === ROUNDS)) throw new StorageError('failed', SAY.busy, { cause: changed })
      found ??= await read()
      ;({ version } = found)
      if (found.kind === 'layer') {
        if (await take(found, origin(found.version) ?? base)) base = found.layer
      } else if (found.kind === 'bad') {
        await keepFound(found.text, SAY.unreadable)
      } else if (found.kind === 'other') {
        try {
          await parkMine()
        } catch (error) {
          if (error instanceof FileChangedError) continue
          throw inFolder(error)
        }
        // The board may have returned meanwhile, and whoever opened it did not see what was just parked.
        const next = await read().catch(() => undefined)
        if (!next || next.kind === 'other') {
          delete state.told
          return { state, ...merged() }
        }
        found = next
        continue
      }
      found = undefined
    }
  } catch (error) {
    throw new LayerSaveError(error, state)
  }
}

/**
 * Writes one file into a folder's `.anatomy`. `onlyIfMissing` leaves any existing file alone, and `keep` leaves an
 * existing file alone when it returns true. A file too large to be one of Anatomy's is somebody else's, so it is kept
 * without being read. False when the write failed.
 */
export async function writeKept(
  folder: Folder,
  file: FileName,
  text: string,
  options: { onlyIfMissing?: boolean; keep?: (existing: string) => boolean } = {},
): Promise<boolean> {
  try {
    if (options.onlyIfMissing && (await folder.stat(file)) !== undefined) return true
    if (options.keep) {
      const existing = await folder.read(file).catch((error: unknown) => {
        if (error instanceof FileTooLargeError) return { text: '', stamp: undefined, large: true as const }
        throw error
      })
      if (existing && ('large' in existing || options.keep(existing.text))) return true
    }
    await folder.write(file, text)
    return true
  } catch {
    return false
  }
}
