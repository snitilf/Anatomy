import type { Board } from '../board/schema'
import { mergeLayers } from '../layer/merge'
import { emptyLayer, serializeLayer, userItemsOf, type Layer } from '../layer/model'
import { readLayer, upgradeNotice, type Upgrade } from '../layer/upgrade'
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
import { folderKey, windowSaves, type Place, type SaveLog } from './saveLog'

/**
 * The rules of `layer.json`. A save names the version it replaces, so a file that somebody else wrote is seen before it is
 * replaced. Then both versions become one, and what one layer cannot hold is kept as a copy first. So is a file of an older
 * version, before the first save of its upgrade. The layer of another board is parked until its board returns. A file that
 * cannot be read is never replaced.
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
  /** The files that could not be read, which a notice names. No save writes over one until it can be read. */
  blocked?: readonly FileName[]
  /** The layer of another board that `layer.json` held at open. The save that replaces it parks it first. */
  toPark?: Foreign
  /** The parked file whose notes the page holds, and the layer in it. It goes with the save that puts another text in `layer.json`. */
  parked?: { version: FileVersion; base: Layer; said?: true }
  /**
   * Texts whose write failed without an answer. One of them may be in the file all the same, with the layer it was made from.
   * `over` is the version that the write replaced, until the other windows were told that the file holds the text.
   */
  tried?: readonly { version: FileVersion; layer: Layer; over?: FileVersion | null }[]
  /** The kept copies that a save which then failed has spoken of. */
  told?: readonly FileVersion[]
  /** Where the saves of the windows stood before the page read `version`. The saves after it say who wrote what came later. */
  place?: Place
  /** The line of the file that the server told with `version`: the same line means that every version of it was written by a window. */
  line?: string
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
  outside: (copy: CopyFile) => `Another program changed ${FILES.layer}. Your notes from before are kept as ${copy}.`,
  upgraded: (upgrade: Upgrade) => (copy: CopyFile) => upgradeNotice(upgrade, `The old file is kept as ${copy}.`),
  parked: 'The notes of the board that was here before are kept. They come back when that board does.',
  blocked: (file: FileName) => `Anatomy cannot read ${file}, so it will not replace it. Your changes stay on this page.`,
  hidden: (file: FileName) => `Anatomy cannot read ${file}, so the notes in it are not shown.`,
  moved: 'This folder now holds another board. Your notes on this one are kept for when it returns.',
  busy: `Another program keeps changing ${FILES.layer}.`,
} as const

/** This module loads with the first folder, and the page merges with the code that the save merges with. */
export { mergeLayers }

type Say = (notice: string) => void

/** How often a save starts again because somebody else wrote the file meanwhile. */
const ROUNDS = 3
const MAX_TRIED = 16

/** A file that is there and cannot be read, or whose bytes are not text. */
class UnreadableError extends Error {
  readonly file: FileName
  constructor(file: FileName, cause?: unknown) {
    super(`${file} cannot be read.`, { cause })
    this.name = 'UnreadableError'
    this.file = file
  }
}

/** What a layer file holds. A file with no text is a missing one with a version. */
type Found = (
  | { kind: 'missing'; version: FileVersion | null }
  | { kind: 'layer'; text: string; version: FileVersion; layer: Layer; newer: boolean; upgraded?: Upgrade }
  | ({ kind: 'other' } & Foreign)
  | { kind: 'bad'; text: string; version: FileVersion }
) & { line?: string }

const inFolder = (error: unknown): StorageError =>
  error instanceof StorageError ? error : new StorageError('folder', 'Anatomy could not write to the folder.', { cause: error })

const isStopped = (error: unknown): boolean => error instanceof StorageError && error.kind === 'stopped'

function parse(text: string, board?: Board): { layer: Layer; newer: boolean; upgraded?: Upgrade } | undefined {
  try {
    const result = readLayer(JSON.parse(text), board)
    if (!result.ok) return undefined
    const { layer, dropped, upgraded } = result
    return { layer, newer: dropped !== undefined, ...(upgraded ? { upgraded } : {}) }
  } catch {
    return undefined
  }
}

/**
 * Reads a text. A file that is being replaced can fail one read, so a read that failed runs once more. Rejects for bytes that
 * are not text, since a copy of what was read would not hold them.
 */
async function readText(folder: Folder, file: FileName): Promise<{ text: string; version: FileVersion; line?: string } | undefined> {
  const unreadable = (error: unknown) => {
    throw isStopped(error) ? error : new UnreadableError(file, error)
  }
  const found = await folder.read(file).catch((error: unknown) => {
    if (isStopped(error) || error instanceof FileTooLargeError) return unreadable(error)
    return folder.read(file).catch(unreadable)
  })
  if (found?.text.includes('�') && (await versionOfText(found.text)) !== found.version) throw new UnreadableError(file)
  return found
}

async function look(folder: Folder, file: FileName, board: Board): Promise<Found> {
  const found = await readText(folder, file)
  const line = found?.line === undefined ? {} : { line: found.line }
  if (!found?.text) return { kind: 'missing', version: found?.version ?? null, ...line }
  const { text, version } = found
  const read = parse(text, board)
  if (!read) return { kind: 'bad', text, version, ...line }
  const { layer } = read
  return layer.boardId === board.id ? { kind: 'layer', text, version, ...read, ...line } : { kind: 'other', boardId: layer.boardId, text, version, ...line }
}

/** Writes over one version of a file. An answer that was lost counts: then the file holds this very text. */
async function replace(folder: Folder, file: FileName, text: string, ifVersion: FileVersion | null): Promise<{ version: FileVersion; line?: string }> {
  try {
    const { version, line } = await folder.write(file, text, { ifVersion })
    return line === undefined ? { version } : { version, line }
  } catch (error) {
    if (error instanceof FileChangedError && error.actual !== null && error.actual === (await versionOfText(text))) return { version: error.actual }
    throw error
  }
}

/** An item as text. The order of its keys does not count, since the file holds them in another one. */
const textOf = (item: unknown) =>
  JSON.stringify(item, (_, value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1))) : value,
  )

/** The items that the user made, and what the archive holds, each as one text. */
const itemTexts = (layer: Layer): Set<string> =>
  new Set([...userItemsOf(layer).map(({ type, item }) => `${type} ${textOf(item)}`), ...layer.archive.map((entry) => `archive ${textOf(entry)}`)])

/** Whether `after` holds another value, or none, for a card that has one in `before`. */
const movesBack = <T>(before: Record<string, T>, after: Record<string, T>) =>
  Object.entries(before).some(([id, value]) => !Object.hasOwn(after, id) || textOf(after[id]) !== textOf(value))

/** Whether `after` shows again changes of the board that were reviewed in `before`: it has no reviewed state, or an older one. */
function unreviews(before: Layer['reviewed'], after: Layer['reviewed']): boolean {
  if (before === undefined) return false
  if (after === undefined || after.revision < before.revision) return true
  return after.revision === before.revision && textOf(after) !== textOf(before)
}

/**
 * Whether `after` takes away work of the user in `before`: an item that it lacks or holds in other words, a card that it puts
 * back or makes another size, an answer that is no longer kept, or changes of the board that were reviewed (D314).
 */
export function losesWork(before: Layer, after: Layer): boolean {
  const kept = itemTexts(after)
  if ([...itemTexts(before)].some((text) => !kept.has(text))) return true
  if (movesBack(before.positions, after.positions) || movesBack(before.sizes, after.sizes)) return true
  const answers = new Set(after.kept)
  return before.kept.some((id) => !answers.has(id)) || unreviews(before.reviewed, after.reviewed)
}

/**
 * The base of a merge without what the page changed and changed back while its writes had no answer. Another window can have
 * taken such a write, and then its change is this page's own.
 */
function settled(base: Layer, mine: Layer, tried: readonly { layer: Layer }[]): Layer {
  const settledList = <T>(list: (l: Layer) => readonly T[]): T[] => {
    const told = (l: Layer) => new Set(list(l).map(textOf))
    const now = told(mine)
    const then = tried.map((t) => told(t.layer))
    return list(base).filter((item) => {
      const it = textOf(item)
      return !now.has(it) || then.every((items) => items.has(it))
    })
  }
  return {
    ...base,
    notes: settledList((l) => l.notes),
    marks: settledList((l) => l.marks),
    reconnects: settledList((l) => l.reconnects),
    archive: settledList((l) => l.archive),
    answers: settledList((l) => l.answers),
  }
}

/** What the page and a version that another window wrote share, as the save merges them, also while writes of the page had no answer. */
export function sharedBase(state: LayerFileState, mine: Layer): Layer | undefined {
  return state.base && state.tried ? settled(state.base, mine, state.tried) : state.base
}

/** Keeps a text under a name that is made from it, so the same text is kept once. */
async function keep(folder: Folder, text: string): Promise<CopyFile> {
  const name = copyFile(await versionOfText(text))
  await folder.write(name, text)
  return name
}

/** Keeps a copy of each layer that the page could not merge, and says so, by default as the layer of another window. */
export async function keepLayers(folder: Folder, layers: readonly Layer[], say: Say, notice: (copy: CopyFile) => string = SAY.conflict): Promise<void> {
  for (const layer of layers) {
    try {
      say(notice(await keep(folder, serializeLayer(layer))))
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

/** Parks the layer of another board again when the parked file went away while `layer.json` was replaced. */
async function parkAgain(folder: Folder, { boardId, text }: Foreign): Promise<void> {
  try {
    await folder.write(parkedFile(boardId), text, { ifVersion: null })
  } catch {
    // It is still there, or it was there before the write.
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

/**
 * Reads the layer of a board from its folder, and brings back a parked one. `unsaved` says that the layer holds notes which are
 * not in `layer.json` yet. Rejects only while the server is stopped.
 */
export async function openLayerFile(
  folder: Folder,
  board: Board,
  log: SaveLog = windowSaves,
): Promise<{ layer: Layer; state: LayerFileState; notices: string[]; unsaved: boolean }> {
  const notices: string[] = []
  const key = folderKey(folder)
  // Before the file is read, so a save that is told later still counts.
  const place = log.place(key)
  const mine = parkedFile(board.id)
  let layer = emptyLayer(board.id)
  let unsaved = false
  let found: Found
  try {
    found = await look(folder, FILES.layer, board)
  } catch (error) {
    if (isStopped(error)) throw error
    return { layer, state: { version: null, base: undefined, blocked: [FILES.layer] }, notices: [SAY.blocked(FILES.layer)], unsaved }
  }
  const state: LayerFileState = { version: found.version, base: undefined, place, ...(found.line === undefined ? {} : { line: found.line }) }
  await adoptBackup(folder, found.kind === 'layer' ? board.id : undefined)

  let free = found.kind === 'missing'
  if (found.kind === 'other') {
    const { boardId, text, version } = found
    state.toPark = { boardId, text, version }
    notices.push(SAY.parked)
    try {
      await park(folder, state.toPark)
      free = true
    } catch (error) {
      if (isStopped(error)) throw error
      if (error instanceof UnreadableError) {
        state.blocked = [error.file]
        notices.push(SAY.blocked(error.file))
      }
    }
  }
  const parked = async () => {
    try {
      const there = await look(folder, mine, board)
      return there.kind === 'layer' ? there : undefined
    } catch (error) {
      if (isStopped(error)) throw error
      notices.push(SAY.hidden(mine))
      return undefined
    }
  }
  let own = await parked()
  if (own && free) {
    try {
      const { version, line } = await replace(folder, FILES.layer, own.text, found.version)
      log.announce(key, found.version, version)
      found = { ...own, version, ...(line === undefined ? {} : { line }) }
      if (state.toPark) await parkAgain(folder, state.toPark)
      delete state.toPark
      own = await parked()
    } catch (error) {
      if (isStopped(error)) throw error
      // The page has the notes, and the next save puts them in place.
    }
  }

  if (found.kind === 'layer' || found.kind === 'bad') {
    state.version = found.version
    if (found.line === undefined) delete state.line
    else state.line = found.line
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

  if (found.kind === 'layer' && found.upgraded) {
    // The first save writes the upgrade, so the next open has nothing left to tell.
    unsaved = true
    try {
      const said = SAY.upgraded(found.upgraded)(await keep(folder, found.text))
      if (said) notices.push(said)
    } catch (error) {
      if (isStopped(error)) throw error
      // The first save finds the file again, and keeps it before it writes.
      state.version = null
    }
  }

  if (own) {
    const merged = mergeLayers(undefined, layer, own.layer)
    try {
      if (!(found.kind === 'layer' && own.text === found.text)) {
        if (!merged.ok || !merged.keepsTheirs || own.newer) notices.push(SAY[own.newer ? 'newer' : 'conflict'](await keep(folder, own.text)))
        if (own.upgraded) {
          const said = SAY.upgraded(own.upgraded)(await keep(folder, own.text))
          if (said) notices.push(said)
        }
        if (merged.ok) layer = merged.layer
        unsaved = true
      }
      state.parked = { version: own.version, base: own.layer }
    } catch (error) {
      if (isStopped(error)) throw error
      // It waits in its own file for the next open.
    }
  }
  return { layer, state, notices, unsaved }
}

/**
 * Writes the layer to the folder, over the version the page knows. When somebody else wrote the file, both versions become
 * one, and `merged` is what the page takes: the layer it handed in, and the one that is in the file now. Rejects with a
 * `LayerSaveError` when the layer is not written, and then nothing in the folder is lost. `over` are the notices of files that
 * can be read again.
 */
export async function saveLayerFile(
  folder: Folder,
  board: Board,
  before: LayerFileState,
  layer: Layer,
  say: Say,
  log: SaveLog = windowSaves,
): Promise<{ state: LayerFileState; merged?: { base: Layer | undefined; theirs: Layer }; over: readonly string[] }> {
  const state = { ...before }
  const key = folderKey(folder)
  let mine = layer
  let base = state.base && state.tried ? settled(state.base, layer, state.tried) : state.base
  let { version } = state
  /** Where the saves of the windows stood when the page learned `version`, and the line the server told with it. */
  let at = state.place
  let line = state.line
  /** Where they stood before the file that `read` found was read. */
  let readAt: Place | undefined
  /** What the save gives back when it worked. A copy that was told of was made for a layer that is gone now. */
  const done = (after: LayerFileState) => {
    const { blocked = [], ...rest } = after
    delete rest.told
    return { state: rest, ...(mine === layer ? {} : { merged: { base: layer, theirs: mine } }), over: blocked.map(SAY.blocked) }
  }
  /** What a failure of the folder is for the page. A file that cannot be read is named once. */
  const failed = (error: unknown): StorageError => {
    if (error instanceof UnreadableError && !state.blocked?.includes(error.file)) {
      state.blocked = [...(state.blocked ?? []), error.file]
      say(SAY.blocked(error.file))
    }
    return inFolder(error)
  }

  /** Keeps a copy of a version, and says so unless the last save did. */
  const keepFound = async (text: string, notice: (copy: CopyFile) => string | undefined) => {
    try {
      const copy = await keep(folder, text)
      const id = await versionOfText(text)
      if (state.told?.includes(id)) return
      state.told = [...(state.told ?? []), id]
      const said = notice(copy)
      if (said) say(said)
    } catch (error) {
      throw failed(error)
    }
  }
  const read = async (): Promise<Found> => {
    try {
      readAt = log.place(key)
      return await look(folder, FILES.layer, board)
    } catch (error) {
      throw failed(error)
    }
  }
  /**
   * Makes one of both versions. What one layer cannot hold of theirs is kept first. So is the layer of the page, when the version is
   * not one that a window saved and it takes away work that the page holds: nobody took that away, and the page will not know it.
   */
  const take = async (found: Found & { kind: 'layer' }, shared: Layer | undefined, explained: boolean) => {
    const result = mergeLayers(shared, mine, found.layer)
    if (result.ok && !explained && losesWork(mine, result.layer)) await keepFound(serializeLayer(mine), SAY.outside)
    if (found.newer) await keepFound(found.text, SAY.newer)
    else if (!result.ok || !result.keepsTheirs) await keepFound(found.text, SAY.conflict)
    if (found.upgraded) await keepFound(found.text, SAY.upgraded(found.upgraded))
    if (result.ok) mine = result.layer
    return result.ok
  }
  /** The layer that a version of the file was made from, when this page made it. */
  const origin = (of: FileVersion) => (state.parked?.version === of ? state.parked.base : state.tried?.find((t) => t.version === of)?.layer)

  /**
   * Whether a window of this browser or of this server wrote the version that was found, so what it lacks was deleted by a user.
   * A version that the page made itself, and a lost answer that turns out to be a write, are explained too.
   */
  const isExplained = (found: Found & { kind: 'layer' }): boolean => {
    const attempt = state.tried?.find((t) => t.version === found.version)
    if (attempt?.over !== undefined) {
      log.announce(key, attempt.over, found.version)
      state.tried = (state.tried ?? []).map((t) => (t === attempt ? { version: t.version, layer: t.layer } : t))
    }
    return origin(found.version) !== undefined || (found.line !== undefined && found.line === line) || log.explains(key, at, version, found.version)
  }

  /** True while a parked layer of the board is still there, so the layer that is in place was not made from it. */
  const waits = async () => Boolean(state.parked && (await readText(folder, parkedFile(board.id)).catch(() => true)))
  const remember = async (text: string, over?: FileVersion | null) => {
    const tried = { version: await versionOfText(text), layer, ...(over === undefined ? {} : { over }) }
    state.tried = [...(state.tried ?? []).filter((t) => t.version !== tried.version), tried].slice(-MAX_TRIED)
  }

  const parkMine = async () => {
    const file = parkedFile(board.id)
    const there = await look(folder, file, board)
    if (there.kind === 'layer') await take(there, origin(there.version), true)
    else if (there.kind !== 'missing') await keep(folder, there.text)
    const text = serializeLayer(mine)
    try {
      const { version: parked } = await replace(folder, file, text, there.version)
      if (!state.parked?.said) say(SAY.moved)
      state.parked = { version: parked, base: mine, said: true }
      // The layer that comes back for the board is made from this one.
      state.base = base = mine
    } catch (error) {
      if (!(error instanceof FileChangedError)) await remember(text)
      throw error
    }
  }

  try {
    let found = state.blocked || state.toPark ? await read() : undefined
    if (state.toPark && found) {
      // Whoever replaced the layer of the other board saw it, so it is not this page's to park.
      if (found.version === state.toPark.version) found = undefined
      else {
        delete state.toPark
        // That layer may come back as the same text, and nothing would park it then.
        state.version = null
      }
    }
    for (let round = 1; ; round++) {
      let changed: FileChangedError | undefined
      if (!found) {
        const text = serializeLayer(mine)
        if (state.toPark) {
          try {
            await park(folder, state.toPark)
          } catch (error) {
            throw failed(error)
          }
        }
        try {
          // Before the write, so the save of this page is after it in the log.
          const place = log.place(key)
          const { version: written, line: told } = await replace(folder, FILES.layer, text, version)
          log.announce(key, version, written)
          if (state.toPark) await parkAgain(folder, state.toPark)
          const { parked, blocked } = state
          const after = { version: written, base: mine, place, ...(told === undefined ? {} : { line: told }), ...(blocked ? { blocked } : {}) }
          // While both files hold one text, a window on another board may count on the parked one.
          if (parked?.version === written) return done({ ...after, parked })
          // A parked file that somebody changed stays, and opens with the board the next time.
          if (parked) await folder.remove(parkedFile(board.id), { ifVersion: parked.version }).catch(() => {})
          return done(after)
        } catch (error) {
          if (!(error instanceof FileChangedError)) {
            await remember(text, version)
            throw error
          }
          changed = error
        }
      }
      if (round > ROUNDS || (changed && round === ROUNDS)) throw new StorageError('failed', SAY.busy, { cause: changed })
      found ??= await read()
      const explained = found.kind === 'layer' && isExplained(found)
      ;({ version } = found)
      at = readAt
      line = found.line
      if (found.kind === 'layer') {
        const shared = origin(found.version) ?? ((await waits()) ? undefined : base)
        if (await take(found, shared, explained)) base = found.layer
      } else if (found.kind === 'bad') {
        await keepFound(found.text, SAY.unreadable)
      } else if (found.kind === 'other') {
        try {
          await parkMine()
        } catch (error) {
          if (error instanceof FileChangedError) continue
          throw failed(error)
        }
        // The board may have returned meanwhile, and whoever opened it did not see what was just parked.
        const next = await read().catch(() => undefined)
        if (!next || next.kind === 'other') {
          delete state.told
          return done(state)
        }
        found = next
        continue
      }
      found = undefined
    }
  } catch (error) {
    // The page did not take what this save merged, so what it parked was made from the layer of the page.
    if (state.parked && state.parked !== before.parked) {
      state.parked = { ...state.parked, base: layer }
      state.base = layer
    }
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
