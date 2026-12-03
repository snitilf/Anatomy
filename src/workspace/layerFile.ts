import type { Board } from '../board/schema'
import { emptyLayer, serializeLayer, type Layer } from '../layer/model'
import { readLayer } from '../layer/upgrade'
import { StorageError } from './db'
import { FILES, FileTooLargeError, type FileName, type Folder } from './folder'

/** What the page knows about `layer.json` in a folder. */
export interface LayerFileState {
  /** The text it last read or wrote. Undefined when there was no file. */
  knownText: string | undefined
  /** True after a write that failed. Until one is confirmed, the file may have changed without the page. */
  doubt: boolean
}

/** Said once when a save found another version of the layer file in the folder. */
const CHANGED_NOTICE = `${FILES.layer} changed on disk. The other version is in ${FILES.layerBackup}.`

/** The layer could not be written. `cause` is what the folder said, and `state` is for the next save. */
export class LayerSaveError extends Error {
  readonly state: LayerFileState
  /** What to say although the save failed. */
  readonly notices: string[]
  constructor(cause: unknown, state: LayerFileState, notices: string[]) {
    super('The layer could not be written.', { cause })
    this.name = 'LayerSaveError'
    this.state = state
    this.notices = notices
  }
}

/**
 * Reads the user layer from the folder. A file that cannot be used is kept as a backup and an empty layer starts. A file
 * from a later version opens without the fields this version does not know, and the whole file is kept as a backup, since
 * the next save leaves those fields out.
 */
export async function openLayerFile(folder: Folder, board: Board): Promise<{ layer: Layer; state: LayerFileState; notices: string[] }> {
  const file = await folder.read(FILES.layer)
  const state: LayerFileState = { knownText: file?.text, doubt: false }
  if (!file) return { layer: emptyLayer(board.id), state, notices: [] }
  let result
  try {
    result = readLayer(JSON.parse(file.text), board)
  } catch {
    result = undefined
  }
  if (result?.ok && result.layer.boardId === board.id) {
    if (!result.dropped) return { layer: result.layer, state, notices: [] }
    await folder.write(FILES.layerBackup, file.text)
    return { layer: result.layer, state, notices: [`Some saved work from a newer version of Anatomy was kept in ${FILES.layerBackup}.`] }
  }
  await folder.write(FILES.layerBackup, file.text)
  return {
    layer: emptyLayer(board.id),
    state,
    notices: [`${FILES.layer} could not be read, so it was kept as ${FILES.layerBackup} and a new one starts.`],
  }
}

/**
 * Writes the user layer to the folder. After a failed write it first looks at the file, and keeps one that changed as a
 * backup. Rejects with a `LayerSaveError` when the layer itself could not be written. Any other rejection leaves the state
 * as it was.
 */
export async function saveLayerFile(
  folder: Folder,
  _board: Board,
  state: LayerFileState,
  layer: Layer,
): Promise<{ state: LayerFileState; merged?: { base: Layer | undefined; theirs: Layer }; notices: string[] }> {
  let { knownText } = state
  const notices: string[] = []
  if (state.doubt) {
    const changed = await keepChanged(folder, knownText)
    if (changed !== undefined) {
      knownText = changed
      notices.push(CHANGED_NOTICE)
    }
  }
  const text = serializeLayer(layer)
  try {
    await folder.write(FILES.layer, text)
  } catch (error) {
    throw new LayerSaveError(error, { knownText, doubt: true }, notices)
  }
  return { state: { knownText: text, doubt: false }, notices }
}

/**
 * Keeps the layer file of a folder as a backup when it is not the text the page knows, because somebody else wrote it while
 * the page could not save. Gives the text it kept, or undefined when there was nothing to keep. Rejects when the file cannot
 * be read or kept, so the save that follows waits.
 */
async function keepChanged(folder: Folder, knownText: string | undefined): Promise<string | undefined> {
  try {
    const found = await folder.read(FILES.layer)
    if (!found || found.text === knownText) return undefined
    await folder.write(FILES.layerBackup, found.text)
    return found.text
  } catch (error) {
    throw error instanceof StorageError ? error : new StorageError('folder', 'Anatomy could not write to the folder.', { cause: error })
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
