import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLayer, serializeLayer, type Layer } from '../layer/model'
import { refundBoard, urlShortenerBoard } from '../layer/testBoards'
import { StorageError } from './db'
import { FILES } from './folder'
import { LayerSaveError, openLayerFile, saveLayerFile, writeKept } from './layerFile'
import { createMemoryFolder, type MemoryFile } from './memoryFolder'

const board = refundBoard()
const CHANGED = 'layer.json changed on disk. The other version is in layer.backup.json.'

function repo(files: Record<string, string> = {}) {
  let time = 1000
  const map = new Map<string, MemoryFile>(Object.entries(files).map(([name, text]) => [name, { text, lastModified: time }]))
  return createMemoryFolder('shop', map, { clock: () => ++time })
}

const text = (folder: ReturnType<typeof repo>, name: string) => folder.files.get(name)?.text

/** A layer that differs from the empty one in what `x` says. */
const layerAt = (x: number): Layer => ({ ...emptyLayer(board.id), positions: { [board.components[0]!.id]: { x, y: 0 } } })

describe('opening the layer file', () => {
  it('starts an empty layer when there is no file, and writes nothing', async () => {
    const folder = repo()
    const { layer, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(emptyLayer(board.id))
    expect(notices).toEqual([])
    expect(folder.files.size).toBe(0)
  })

  it('opens the layer of the board, and writes nothing', async () => {
    const saved = serializeLayer(layerAt(7))
    const folder = repo({ [FILES.layer]: saved })
    const write = vi.spyOn(folder, 'write')
    const { layer, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(layerAt(7))
    expect(notices).toEqual([])
    expect(write).not.toHaveBeenCalled()
  })

  it.each([
    ['is not JSON', '{ not json'],
    ['is no layer', '{"format":"something-else"}'],
    ['belongs to another board', serializeLayer(emptyLayer(urlShortenerBoard().id))],
  ])('keeps a file that %s in the backup slot, and starts an empty layer', async (_, found) => {
    const folder = repo({ [FILES.layer]: found })
    const { layer, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(emptyLayer(board.id))
    expect(notices).toEqual(['layer.json could not be read, so it was kept as layer.backup.json and a new one starts.'])
    expect(text(folder, FILES.layerBackup)).toBe(found)
    // The file itself stays until the next save.
    expect(text(folder, FILES.layer)).toBe(found)
  })

  it('opens the fields it knows of a later version, and keeps the whole file in the backup slot', async () => {
    const found = JSON.stringify({ ...layerAt(3), somethingNew: { kept: true } })
    const folder = repo({ [FILES.layer]: found })
    const { layer, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(layerAt(3))
    expect(notices).toEqual(['Some saved work from a newer version of Anatomy was kept in layer.backup.json.'])
    expect(text(folder, FILES.layerBackup)).toBe(found)
    expect(text(folder, FILES.layer)).toBe(found)
  })

  it('has one backup slot: the newest file that could not be read replaces an older backup', async () => {
    const folder = repo({ [FILES.layer]: '{ second', [FILES.layerBackup]: '{ first' })
    await openLayerFile(folder, board)
    expect(text(folder, FILES.layerBackup)).toBe('{ second')
    expect([...folder.files.keys()].toSorted()).toEqual([FILES.layerBackup, FILES.layer].toSorted())
  })

  it('rejects when the file cannot be read, and when the backup cannot be written', async () => {
    const unreadable = new DOMException('no', 'NotReadableError')
    const folder = repo({ [FILES.layer]: '{ not json' })
    vi.spyOn(folder, 'read').mockRejectedValueOnce(unreadable)
    await expect(openLayerFile(folder, board)).rejects.toBe(unreadable)
    const full = new Error('disk full')
    vi.spyOn(folder, 'write').mockRejectedValueOnce(full)
    await expect(openLayerFile(folder, board)).rejects.toBe(full)
    expect(text(folder, FILES.layer)).toBe('{ not json')
  })
})

describe('saving the layer file', () => {
  const say = vi.fn<(notice: string) => void>()
  const said = () => say.mock.calls.flat()

  beforeEach(() => {
    say.mockReset()
  })

  /** A folder whose file holds the layer at 1, and the state after a save of the layer at 2 that failed. */
  async function failed() {
    const folder = repo({ [FILES.layer]: serializeLayer(layerAt(1)) })
    const { state } = await openLayerFile(folder, board)
    const full = new Error('disk full')
    const write = vi.spyOn(folder, 'write').mockRejectedValueOnce(full)
    const error = await failure(saveLayerFile(folder, board, state, layerAt(2), say))
    write.mockRestore()
    expect(error.cause).toBe(full)
    expect(said()).toEqual([])
    expect(text(folder, FILES.layer)).toBe(serializeLayer(layerAt(1)))
    return { folder, state: error.state }
  }

  async function failure(save: Promise<unknown>): Promise<LayerSaveError> {
    const error = await save.then(
      () => undefined,
      (e: unknown) => e,
    )
    if (!(error instanceof LayerSaveError)) throw new Error('the save did not fail as a LayerSaveError', { cause: error })
    return error
  }

  it('writes the layer without looking at the file, whatever is in it', async () => {
    const folder = repo()
    const { state } = await openLayerFile(folder, board)
    folder.files.set(FILES.layer, { text: 'by another tab', lastModified: 1 })
    const read = vi.spyOn(folder, 'read')
    const saved = await saveLayerFile(folder, board, state, layerAt(1), say)
    expect(said()).toEqual([])
    expect(saved.merged).toBeUndefined()
    expect(text(folder, FILES.layer)).toBe(serializeLayer(layerAt(1)))
    await saveLayerFile(folder, board, saved.state, layerAt(2), say)
    expect(text(folder, FILES.layer)).toBe(serializeLayer(layerAt(2)))
    expect(read).not.toHaveBeenCalled()
    expect(folder.files.has(FILES.layerBackup)).toBe(false)
  })

  it('after a failed write, keeps a file that changed in the backup slot before it writes over it, and says so once', async () => {
    const { folder, state } = await failed()
    folder.files.set(FILES.layer, { text: 'by another tab', lastModified: 1 })
    const write = vi.spyOn(folder, 'write')
    const read = vi.spyOn(folder, 'read')
    const saved = await saveLayerFile(folder, board, state, layerAt(2), say)
    expect(said()).toEqual([CHANGED])
    // It is said once the copy is made, and before the layer is written.
    const [backup, layer] = write.mock.invocationCallOrder
    expect(say.mock.invocationCallOrder[0]).toBeGreaterThan(backup!)
    expect(say.mock.invocationCallOrder[0]).toBeLessThan(layer!)
    expect(write.mock.calls.map(([name, written]) => [name, written])).toEqual([
      [FILES.layerBackup, 'by another tab'],
      [FILES.layer, serializeLayer(layerAt(2))],
    ])
    // The write is confirmed, so the next save does not look at the file.
    read.mockClear()
    await saveLayerFile(folder, board, saved.state, layerAt(3), say)
    expect(said()).toEqual([CHANGED])
    expect(read).not.toHaveBeenCalled()
    expect(text(folder, FILES.layerBackup)).toBe('by another tab')
  })

  it('after a failed write, writes no backup when the file did not change or is gone', async () => {
    for (const gone of [false, true]) {
      const { folder, state } = await failed()
      if (gone) folder.files.delete(FILES.layer)
      await saveLayerFile(folder, board, state, layerAt(2), say)
      expect(said()).toEqual([])
      expect(text(folder, FILES.layer)).toBe(serializeLayer(layerAt(2)))
      expect(folder.files.has(FILES.layerBackup)).toBe(false)
    }
  })

  it('compares with the text it last wrote, not only with the one it opened', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerAt(1)) })
    const { state } = await openLayerFile(folder, board)
    const saved = await saveLayerFile(folder, board, state, layerAt(2), say)
    vi.spyOn(folder, 'write').mockRejectedValueOnce(new Error('disk full'))
    const error = await failure(saveLayerFile(folder, board, saved.state, layerAt(3), say))
    await saveLayerFile(folder, board, error.state, layerAt(3), say)
    expect(said()).toEqual([])
    expect(folder.files.has(FILES.layerBackup)).toBe(false)
  })

  it('says the notice when the backup was written and the layer was not, and does not repeat either', async () => {
    const { folder, state } = await failed()
    folder.files.set(FILES.layer, { text: 'by another tab', lastModified: 1 })
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation((name, written) => {
      if (name === FILES.layer) return Promise.reject(new Error('disk full'))
      return working(name, written)
    })
    const error = await failure(saveLayerFile(folder, board, state, layerAt(2), say))
    expect(said()).toEqual([CHANGED])
    expect(text(folder, FILES.layerBackup)).toBe('by another tab')
    write.mockReset().mockImplementation(working)
    write.mockClear()
    await saveLayerFile(folder, board, error.state, layerAt(2), say)
    expect(said()).toEqual([CHANGED])
    expect(write.mock.calls.map(([name]) => name)).toEqual([FILES.layer])
  })

  it('leaves the file alone while it cannot be read or kept, and looks again at the next save', async () => {
    const { folder, state } = await failed()
    folder.files.set(FILES.layer, { text: 'by another tab', lastModified: 1 })
    const unreadable = new DOMException('no', 'NotReadableError')
    vi.spyOn(folder, 'read').mockRejectedValueOnce(unreadable)
    const problem = { name: 'StorageError', kind: 'folder', message: 'Anatomy could not write to the folder.' }
    await expect(saveLayerFile(folder, board, state, layerAt(2), say)).rejects.toMatchObject({ ...problem, cause: unreadable })
    const full = new Error('disk full')
    vi.spyOn(folder, 'write').mockRejectedValueOnce(full)
    await expect(saveLayerFile(folder, board, state, layerAt(2), say)).rejects.toMatchObject({ ...problem, cause: full })
    // A problem the folder already put in words keeps them.
    const stopped = new StorageError('stopped', 'Anatomy stopped.')
    vi.spyOn(folder, 'read').mockRejectedValueOnce(stopped)
    await expect(saveLayerFile(folder, board, state, layerAt(2), say)).rejects.toBe(stopped)
    expect(text(folder, FILES.layer)).toBe('by another tab')
    expect(said()).toEqual([])
    await saveLayerFile(folder, board, state, layerAt(2), say)
    expect(said()).toEqual([CHANGED])
    expect(text(folder, FILES.layerBackup)).toBe('by another tab')
  })
})

describe('writing a helper file', () => {
  it('writes the file, and leaves one alone that exists or that the caller keeps', async () => {
    const folder = repo({ [FILES.readme]: 'mine' })
    expect(await writeKept(folder, FILES.script, 'tool')).toBe(true)
    expect(text(folder, FILES.script)).toBe('tool')
    expect(await writeKept(folder, FILES.readme, 'new', { onlyIfMissing: true })).toBe(true)
    expect(await writeKept(folder, FILES.readme, 'new', { keep: (existing) => existing === 'mine' })).toBe(true)
    expect(text(folder, FILES.readme)).toBe('mine')
    expect(await writeKept(folder, FILES.readme, 'new', { keep: () => false })).toBe(true)
    expect(text(folder, FILES.readme)).toBe('new')
  })

  it('leaves a file alone that is too large to read, without asking the caller', async () => {
    const large = 'x'.repeat(2_000_001)
    const folder = repo({ [FILES.readme]: large })
    const keep = vi.fn(() => false)
    expect(await writeKept(folder, FILES.readme, 'new', { keep })).toBe(true)
    expect(keep).not.toHaveBeenCalled()
    expect(text(folder, FILES.readme)).toBe(large)
  })

  it('is false when the file cannot be read or written', async () => {
    const folder = repo({ [FILES.readme]: 'mine' })
    vi.spyOn(folder, 'read').mockRejectedValueOnce(new Error('no'))
    expect(await writeKept(folder, FILES.readme, 'new', { keep: () => false })).toBe(false)
    vi.spyOn(folder, 'write').mockRejectedValueOnce(new Error('no'))
    expect(await writeKept(folder, FILES.readme, 'new')).toBe(false)
    expect(text(folder, FILES.readme)).toBe('mine')
  })
})
