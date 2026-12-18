import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyLayer, serializeLayer, type Layer, type Note } from '../layer/model'
import { refundBoard, urlShortenerBoard } from '../layer/testBoards'
import { StorageError } from './db'
import { copyFile, FileChangedError, FILES, parkedFile, versionOf, versionOfText, type FileName, type WriteOptions } from './folder'
import { LayerSaveError, losesWork, openLayerFile, saveLayerFile, writeKept, type LayerFileState } from './layerFile'
import { createMemoryFolder, type MemoryFile } from '../test/memoryFolder'
import { folderKey, windowSaves } from './saveLog'

const board = refundBoard()
const other = urlShortenerBoard()
const T0 = '2026-01-01T00:00:00.000Z'
/** Where the saves of the windows stood when the page learned its version. */
const place = expect.objectContaining({ epoch: expect.any(String), at: expect.any(Number) })

const N3 = 'The notes of the board that was here before are kept. They come back when that board does.'
const n5 = (file: string) => `Anatomy cannot read ${file}, so it will not replace it. Your changes stay on this page.`
const N5 = n5('layer.json')
const N6 = 'This folder now holds another board. Your notes on this one are kept for when it returns.'
const copyOf = async (text: string) => copyFile(await versionOfText(text))
const n1 = async (text: string) => `layer.json could not be read, so it was kept as ${await copyOf(text)} and a new one starts.`
const n2 = async (text: string) => `Some saved work is from a newer version of Anatomy. It was kept as ${await copyOf(text)}.`
const n4 = async (text: string) => `Another window changed the same notes. Its version was kept as ${await copyOf(text)}.`

function repo(files: Record<string, string> = {}) {
  let time = 1000
  const map = new Map<string, MemoryFile>(Object.entries(files).map(([name, text]) => [name, { text, lastModified: time }]))
  return createMemoryFolder('shop', map, { clock: () => ++time })
}
type Repo = ReturnType<typeof repo>

const text = (folder: Repo, name: string) => folder.files.get(name)?.text
const put = (folder: Repo, name: string, content: string) => folder.files.set(name, { text: content, lastModified: 1 })
/** Another window of this browser saves: it writes the file and tells the windows of the folder, as every save does. */
async function saveOfAnotherWindow(folder: Repo, name: FileName, content: string) {
  const there = text(folder, name)
  const from = there === undefined ? null : await versionOfText(there)
  put(folder, name, content)
  windowSaves.announce(folderKey(folder), from, await versionOfText(content))
}
const copies = (folder: Repo) => [...folder.files].filter(([name]) => name.startsWith('kept/copy.')).map(([, f]) => f.text)

const note = (words: string, id = words.toLowerCase().replaceAll(/[^a-z0-9]/g, '')): Note => ({
  id: `note-${id}aaaa`,
  kind: 'note',
  text: words,
  target: { type: 'board' },
  targetFingerprint: 'f',
  createdAt: T0,
  updatedAt: T0,
})
/** A layer with these notes. A word is the text and the ID of a note, so the same word is the same note. */
const layerOf = (...words: string[]): Layer => ({ ...emptyLayer(board.id), notes: words.map((w) => note(w)) })
/** A layer whose only note has one ID and these words. */
const saying = (words: string): Layer => ({ ...emptyLayer(board.id), notes: [note(words, 'same')] })
const otherLayer = (...words: string[]): Layer => ({ ...emptyLayer(other.id), notes: words.map((w) => note(w)) })
const words = (layer: Layer) => layer.notes.map((n) => n.text)
/** The notes in a file of the folder. */
const notesIn = (folder: Repo, name: string) => (JSON.parse(text(folder, name) ?? '{"notes":[]}') as Layer).notes.map((n) => n.text)
const newer = (layer: Layer) => JSON.stringify({ ...layer, somethingNew: { kept: true } })

const say = vi.fn<(notice: string) => void>()
const said = () => say.mock.calls.flat()

beforeEach(() => {
  say.mockReset()
})

async function failure(save: Promise<unknown>): Promise<LayerSaveError> {
  const error = await save.then(
    () => undefined,
    (e: unknown) => e,
  )
  if (!(error instanceof LayerSaveError)) throw new Error('the save did not fail as a LayerSaveError', { cause: error })
  return error
}

/** A page on a folder, the way the app uses the two functions: it keeps the state, and takes what a save merged. */
async function page(folder: Repo, on = board) {
  const opened = await openLayerFile(folder, on)
  let { layer, state } = opened
  return {
    notices: opened.notices,
    layer: () => layer,
    state: () => state,
    edit(change: (l: Layer) => Layer) {
      layer = change(layer)
    },
    add(word: string) {
      layer = { ...layer, notes: [...layer.notes, note(word)] }
    },
    async save() {
      try {
        const done = await saveLayerFile(folder, on, state, layer, say)
        state = done.state
        // The page did not change while the save ran, so it has what was written.
        if (done.merged) layer = done.merged.theirs
        return done.over
      } catch (error) {
        if (!(error instanceof LayerSaveError)) throw error
        state = error.state
        throw error
      }
    },
  }
}

/** Makes every write to these files fail, until it is restored. */
function breakWrites(folder: Repo, broken: (name: FileName) => boolean, error: Error = new Error('disk full')) {
  const working = folder.write.bind(folder)
  return vi.spyOn(folder, 'write').mockImplementation((name, content, options?: WriteOptions) => {
    if (broken(name)) return Promise.reject(error)
    return working(name, content, options)
  })
}

describe('opening the layer file', () => {
  it('starts an empty layer when there is no file, and writes nothing', async () => {
    const folder = repo()
    const { layer, state, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(emptyLayer(board.id))
    expect(state).toEqual({ place, version: null, base: undefined })
    expect(notices).toEqual([])
    expect(folder.files.size).toBe(0)
  })

  it('brings back the parked layer of the board when there is no file, and removes the parked file with the first change', async () => {
    const saved = serializeLayer(layerOf('one'))
    const folder = repo({ [parkedFile(board.id)]: saved })
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['one'])
    expect(p.notices).toEqual([])
    expect(text(folder, FILES.layer)).toBe(saved)
    // Until then a window on another board may count on it.
    expect(text(folder, parkedFile(board.id))).toBe(saved)
    const version = await versionOfText(saved)
    expect(p.state()).toEqual({ place, version, base: p.layer(), parked: { version, base: p.layer() } })
    p.add('two')
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'two'])
    expect(folder.files.has(parkedFile(board.id))).toBe(false)
  })

  it.each([
    ['is not a layer', '{ not json'],
    ['is a layer of another board', serializeLayer(otherLayer('theirs'))],
  ])('leaves a parked file alone that %s', async (_, parked) => {
    const folder = repo({ [parkedFile(board.id)]: parked })
    const { layer, state } = await openLayerFile(folder, board)
    expect(layer).toEqual(emptyLayer(board.id))
    expect(state.version).toBeNull()
    expect(text(folder, parkedFile(board.id))).toBe(parked)
    expect(folder.files.has(FILES.layer)).toBe(false)
  })

  it('shows the parked layer also when it cannot be written, and the next save puts it in place', async () => {
    const saved = serializeLayer(layerOf('one'))
    const folder = repo({ [parkedFile(board.id)]: saved })
    const broken = breakWrites(folder, () => true)
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['one'])
    expect(text(folder, parkedFile(board.id))).toBe(saved)
    broken.mockRestore()
    p.add('two')
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'two'])
    expect(folder.files.has(parkedFile(board.id))).toBe(false)
  })

  it('keeps what a window adds to the parked layer while it is brought back', async () => {
    const folder = repo({ [parkedFile(board.id)]: serializeLayer(layerOf('one')) })
    const working = folder.write.bind(folder)
    vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      const done = await working(name, content, options)
      if (name === FILES.layer) put(folder, parkedFile(board.id), serializeLayer(layerOf('one', 'late')))
      return done
    })
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['one', 'late'])
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'late'])
    p.add('two')
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'late', 'two'])
    expect(folder.files.has(parkedFile(board.id))).toBe(false)
  })

  it('opens the layer of the board, and writes nothing', async () => {
    const saved = serializeLayer(layerOf('one'))
    const folder = repo({ [FILES.layer]: saved })
    const write = vi.spyOn(folder, 'write')
    const { layer, state, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(layerOf('one'))
    expect(state).toEqual({ place, version: await versionOfText(saved), base: layer })
    expect(notices).toEqual([])
    expect(write).not.toHaveBeenCalled()
  })

  it('adds the notes of another parked layer of the board, and removes it once they are saved', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')), [parkedFile(board.id)]: serializeLayer(layerOf('two')) })
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['one', 'two'])
    expect(p.notices).toEqual([])
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'two'])
    expect(folder.files.has(parkedFile(board.id))).toBe(false)
  })

  it('keeps another parked layer as a copy when it says something else in the same note', async () => {
    const parked = serializeLayer(saying('parked words'))
    const folder = repo({ [FILES.layer]: serializeLayer(saying('my words')), [parkedFile(board.id)]: parked })
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['my words'])
    expect(p.notices).toEqual([await n4(parked)])
    expect(copies(folder)).toEqual([parked])
  })

  it('opens the fields it knows of a later version, and keeps the whole file as a copy', async () => {
    const found = newer(layerOf('one'))
    const folder = repo({ [FILES.layer]: found })
    const { layer, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(layerOf('one'))
    expect(notices).toEqual([await n2(found)])
    expect(copies(folder)).toEqual([found])
    expect(text(folder, FILES.layer)).toBe(found)
  })

  it.each([
    ['is not JSON', '{ not json'],
    ['is no layer', '{"format":"something-else"}'],
    ['is of a later schema version', JSON.stringify({ ...layerOf('one'), schemaVersion: 4 })],
  ])('keeps a file that %s as a copy, and the first save replaces exactly that file', async (_, found) => {
    const folder = repo({ [FILES.layer]: found })
    const { layer, state, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(emptyLayer(board.id))
    expect(state).toEqual({ place, version: await versionOfText(found), base: undefined })
    expect(notices).toEqual([await n1(found)])
    expect(copies(folder)).toEqual([found])
    expect(text(folder, FILES.layer)).toBe(found)
    expect(text(folder, 'kept/.gitignore')).toBe('*\n')
    await saveLayerFile(folder, board, state, layerOf('mine'), say)
    expect(said()).toEqual([])
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
  })

  it('takes an empty file for a missing one, with no copy and no notice', async () => {
    const folder = repo({ [FILES.layer]: '' })
    const { layer, state, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(emptyLayer(board.id))
    expect(state).toEqual({ place, version: await versionOfText(''), base: undefined })
    expect(notices).toEqual([])
    expect([...folder.files.keys()]).toEqual([FILES.layer])
    await saveLayerFile(folder, board, state, layerOf('mine'), say)
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
    const parked = repo({ [FILES.layer]: '', [parkedFile(board.id)]: serializeLayer(layerOf('one')) })
    expect(words((await openLayerFile(parked, board)).layer)).toEqual(['one'])
    expect(notesIn(parked, FILES.layer)).toEqual(['one'])
  })

  it('opens the board when the copy cannot be written, and the save that needs it waits for it', async () => {
    for (const [found, notice] of [
      ['{ not json', n1],
      [newer(layerOf('one')), n2],
    ] as const) {
      say.mockReset()
      const folder = repo({ [FILES.layer]: found })
      const broken = breakWrites(folder, (name) => name.startsWith('kept/'))
      const p = await page(folder)
      p.add('mine')
      await expect(p.save()).rejects.toThrow()
      expect(text(folder, FILES.layer)).toBe(found)
      broken.mockRestore()
      await p.save()
      expect(copies(folder)).toEqual([found])
      expect(said()).toEqual([await notice(found)])
      expect(notesIn(folder, FILES.layer)).toContain('mine')
    }
  })

  it('parks the layer of another board, and starts empty', async () => {
    const found = serializeLayer(otherLayer('theirs'))
    const folder = repo({ [FILES.layer]: found })
    const { layer, state, notices } = await openLayerFile(folder, board)
    expect(layer).toEqual(emptyLayer(board.id))
    const version = await versionOfText(found)
    expect(state).toEqual({ place, version, base: undefined, toPark: { boardId: other.id, text: found, version } })
    expect(notices).toEqual([N3])
    expect(text(folder, parkedFile(other.id))).toBe(found)
    expect(copies(folder)).toEqual([])
    await saveLayerFile(folder, board, state, layerOf('mine'), say)
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
  })

  it('parks the layer of another board and brings back the one of this board', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(otherLayer('theirs')), [parkedFile(board.id)]: serializeLayer(layerOf('one')) })
    const { layer, notices } = await openLayerFile(folder, board)
    expect(words(layer)).toEqual(['one'])
    expect(notices).toEqual([N3])
    expect(notesIn(folder, FILES.layer)).toEqual(['one'])
    expect(notesIn(folder, parkedFile(other.id))).toEqual(['theirs'])
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['one'])
  })

  it('keeps a different parked file as a copy before it parks another layer of that board', async () => {
    const before = serializeLayer(otherLayer('before'))
    const folder = repo({ [FILES.layer]: serializeLayer(otherLayer('theirs')), [parkedFile(other.id)]: before })
    await openLayerFile(folder, board)
    expect(notesIn(folder, parkedFile(other.id))).toEqual(['theirs'])
    expect(copies(folder)).toEqual([before])
  })

  it('parks the fields of a later version too, because the parked text is the text of the file', async () => {
    const found = newer(otherLayer('theirs'))
    const folder = repo({ [FILES.layer]: found })
    const { notices } = await openLayerFile(folder, board)
    expect(notices).toEqual([N3])
    expect(text(folder, parkedFile(other.id))).toBe(found)
  })

  it('never replaces a file it cannot read at all', async () => {
    const large = repo({ [FILES.layer]: 'x'.repeat(17_000_000) })
    const locked = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const working = locked.read.bind(locked)
    vi.spyOn(locked, 'read').mockImplementation((name) => (name === FILES.layer ? Promise.reject(new DOMException('no', 'NotReadableError')) : working(name)))
    const broken = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const bytes = new Uint8Array([0x7b, 0xff, 0x7d])
    const version = await versionOf(bytes)
    const readable = broken.read.bind(broken)
    vi.spyOn(broken, 'read').mockImplementation(async (name) =>
      name === FILES.layer ? { text: new TextDecoder().decode(bytes), stamp: { lastModified: 1, size: 3 }, version } : readable(name),
    )
    for (const folder of [large, locked, broken]) {
      say.mockReset()
      const write = vi.spyOn(folder, 'write')
      const p = await page(folder)
      expect(p.layer()).toEqual(emptyLayer(board.id))
      expect(p.state().blocked).toEqual([FILES.layer])
      expect(p.notices).toEqual([N5])
      p.add('mine')
      await expect(p.save()).rejects.toThrow()
      await expect(p.save()).rejects.toThrow()
      expect(write).not.toHaveBeenCalled()
      expect(said()).toEqual([])
    }
  })

  it('keeps a file with the replacement character in its words, because its bytes are text', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('odd �')) })
    expect(words((await openLayerFile(folder, board)).layer)).toEqual(['odd �'])
  })

  it('reads a file again that failed one read, because a file that is being replaced can do that', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    vi.spyOn(folder, 'read').mockRejectedValueOnce(new DOMException('no', 'NotReadableError'))
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['one'])
    expect(p.notices).toEqual([])
  })

  it('merges with a file it could not read before, once it can be read', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const read = vi.spyOn(folder, 'read').mockRejectedValue(new DOMException('no', 'NotReadableError'))
    const p = await page(folder)
    expect(p.notices).toEqual([N5])
    read.mockRestore()
    p.add('mine')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'one'])
    expect(words(p.layer()).toSorted()).toEqual(['mine', 'one'])
    expect(p.state().blocked).toBeUndefined()
  })

  it('does not open the board while the server is stopped', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const stopped = new StorageError('stopped', 'Anatomy stopped.')
    vi.spyOn(folder, 'read').mockRejectedValue(stopped)
    await expect(openLayerFile(folder, board)).rejects.toBe(stopped)
  })

  it('does not open the board when the server stops while it reads the parked file', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const stopped = new StorageError('stopped', 'Anatomy stopped.')
    const working = folder.read.bind(folder)
    vi.spyOn(folder, 'read').mockImplementation((name) => (name === parkedFile(board.id) ? Promise.reject(stopped) : working(name)))
    await expect(openLayerFile(folder, board)).rejects.toBe(stopped)
  })

  it('parks before every later save when the parking failed, and never writes the layer before it worked', async () => {
    const found = serializeLayer(otherLayer('theirs'))
    const folder = repo({ [FILES.layer]: found })
    const broken = breakWrites(folder, (name) => name.startsWith('kept/'))
    const p = await page(folder)
    expect(p.notices).toEqual([N3])
    expect(p.state().toPark).toEqual({ boardId: other.id, text: found, version: await versionOfText(found) })
    p.add('mine')
    await expect(p.save()).rejects.toThrow()
    expect(text(folder, FILES.layer)).toBe(found)
    broken.mockRestore()
    await p.save()
    expect(p.state().toPark).toBeUndefined()
    expect(text(folder, parkedFile(other.id))).toBe(found)
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
  })

  it('does not replace a parked file whose bytes are not text', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(otherLayer('theirs')), [parkedFile(other.id)]: 'bytes' })
    const working = folder.read.bind(folder)
    vi.spyOn(folder, 'read').mockImplementation(async (name) => {
      const found = await working(name)
      return found && name === parkedFile(other.id) ? { ...found, text: '�' } : found
    })
    const p = await page(folder)
    expect(p.state().toPark).toBeDefined()
    await expect(p.save()).rejects.toThrow()
    expect(text(folder, parkedFile(other.id))).toBe('bytes')
    expect(notesIn(folder, FILES.layer)).toEqual(['theirs'])
  })

  describe('the backup of an earlier version', () => {
    it('is adopted once as the parked layer of its board, and stays', async () => {
      const backup = serializeLayer(otherLayer('from before'))
      const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')), [FILES.layerBackup]: backup })
      await openLayerFile(folder, board)
      expect(text(folder, parkedFile(other.id))).toBe(backup)
      expect(text(folder, FILES.layerBackup)).toBe(backup)
      // Its board returns, and the user deletes the note. The backup does not bring it back.
      const p = await page(folder, other)
      expect(words(p.layer())).toEqual(['from before'])
      p.edit((l) => ({ ...l, notes: [] }))
      await p.save()
      await openLayerFile(folder, other)
      await openLayerFile(folder, board)
      expect(words((await openLayerFile(folder, other)).layer)).toEqual([])
      expect(text(folder, FILES.layerBackup)).toBe(backup)
    })

    it('comes back at once when its board has no layer', async () => {
      const backup = serializeLayer(layerOf('from before'))
      const folder = repo({ [FILES.layer]: serializeLayer(otherLayer('theirs')), [FILES.layerBackup]: backup })
      expect(words((await openLayerFile(folder, board)).layer)).toEqual(['from before'])
      expect(notesIn(folder, FILES.layer)).toEqual(['from before'])
    })

    it('is left alone when a parked layer of its board exists, when it is no layer, and when its board has a layer', async () => {
      const parked = serializeLayer(otherLayer('parked'))
      const first = repo({ [FILES.layerBackup]: serializeLayer(otherLayer('from before')), [parkedFile(other.id)]: parked })
      await openLayerFile(first, board)
      expect(text(first, parkedFile(other.id))).toBe(parked)
      const second = repo({ [FILES.layerBackup]: '{ not json' })
      await openLayerFile(second, board)
      expect([...second.files.keys()]).toEqual([FILES.layerBackup])
      const third = repo({ [FILES.layer]: serializeLayer(layerOf('one')), [FILES.layerBackup]: serializeLayer(layerOf('from before')) })
      expect(words((await openLayerFile(third, board)).layer)).toEqual(['one'])
      expect(third.files.size).toBe(2)
    })
  })
})

describe('saving the layer file', () => {
  it('names the version it replaces, and reads nothing while nobody else writes', async () => {
    const folder = repo()
    const p = await page(folder)
    const read = vi.spyOn(folder, 'read')
    const write = vi.spyOn(folder, 'write')
    p.add('one')
    await p.save()
    const first = text(folder, FILES.layer)!
    p.add('two')
    await p.save()
    expect(write.mock.calls).toEqual([
      [FILES.layer, first, { ifVersion: null }],
      [FILES.layer, text(folder, FILES.layer), { ifVersion: await versionOfText(first) }],
    ])
    expect(read).not.toHaveBeenCalled()
    expect(p.state()).toEqual({ place, version: await versionOfText(text(folder, FILES.layer)!), base: p.layer() })
  })

  it('merges two windows on one folder, and both notes are in the file and on the page that saved last', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('shared')) })
    const [one, two] = [await page(folder), await page(folder)]
    one.add('alpha')
    two.add('bravo')
    await one.save()
    await two.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['shared', 'bravo', 'alpha'])
    expect(words(two.layer())).toEqual(['shared', 'bravo', 'alpha'])
    one.add('charlie')
    await one.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['alpha', 'bravo', 'charlie', 'shared'])
    // A note that one window deletes does not come back from the other.
    two.edit((l) => ({ ...l, notes: l.notes.filter((n) => n.text !== 'shared') }))
    await two.save()
    one.add('delta')
    await one.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['alpha', 'bravo', 'charlie', 'delta'])
    expect(copies(folder)).toEqual([])
    expect(said()).toEqual([])
  })

  it('keeps the other version as a copy, and says so before it writes, when both windows changed one note', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(saying('v1')) })
    const p = await page(folder)
    const theirs = serializeLayer(saying('theirs'))
    put(folder, FILES.layer, theirs)
    p.edit(() => saying('mine'))
    const write = vi.spyOn(folder, 'write')
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
    expect(copies(folder)).toEqual([theirs])
    expect(said()).toEqual([await n4(theirs)])
    expect(write.mock.calls.map(([name]) => name)).toEqual([FILES.layer, await copyOf(theirs), FILES.layer])
    const [, copied, layered] = write.mock.invocationCallOrder
    expect(say.mock.invocationCallOrder[0]).toBeGreaterThan(copied!)
    expect(say.mock.invocationCallOrder[0]).toBeLessThan(layered!)
  })

  it('keeps the other version as a copy and writes its own when both do not fit in one layer', async () => {
    const many = (prefix: string): Layer => ({ ...emptyLayer(board.id), notes: Array.from({ length: 300 }, (_, i) => note(`${prefix}${i}`)) })
    const folder = repo()
    const p = await page(folder)
    const theirs = serializeLayer(many('theirs'))
    put(folder, FILES.layer, theirs)
    p.edit(() => many('mine'))
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(words(many('mine')))
    expect(copies(folder)).toEqual([theirs])
    expect(said()).toEqual([await n4(theirs)])
  })

  it('counts as done when the file holds exactly the text of this save', async () => {
    const folder = repo()
    const p = await page(folder)
    p.add('mine')
    const working = folder.write.bind(folder)
    // The answer is lost, and the second request finds the text of the first.
    const write = vi.spyOn(folder, 'write').mockImplementationOnce(async (name, content, options) => {
      const { version } = await working(name, content, options)
      throw new FileChangedError(name, version)
    })
    await p.save()
    expect(write).toHaveBeenCalledTimes(1)
    expect(p.state()).toEqual({ place, version: await versionOfText(text(folder, FILES.layer)!), base: p.layer() })
  })

  it('knows its own write that failed after it replaced the file, also when the page changed since', async () => {
    const folder = repo()
    const p = await page(folder)
    p.add('gone')
    p.edit((l) => ({ ...l, notes: [...l.notes, note('v1', 'same')] }))
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementationOnce(async (name, content, options) => {
      await working(name, content, options)
      throw new StorageError('stopped', 'Anatomy stopped.')
    })
    await expect(p.save()).rejects.toThrow()
    write.mockRejectedValueOnce(new StorageError('stopped', 'Anatomy stopped.'))
    p.edit((l) => ({ ...l, notes: [note('v2', 'same')] }))
    await expect(p.save()).rejects.toThrow()
    p.edit((l) => ({ ...l, notes: [note('v3', 'same')] }))
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['v3'])
    expect(copies(folder)).toEqual([])
    expect(said()).toEqual([])
  })

  it('writes a file that is gone again, and only when nobody else has', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    folder.files.delete(FILES.layer)
    p.add('two')
    const write = vi.spyOn(folder, 'write')
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'two'])
    expect(write.mock.calls.at(-1)?.[2]).toEqual({ ifVersion: null })
    expect(said()).toEqual([])
  })

  it('keeps a file that is not valid as a copy before it writes over that version', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, '{ not json')
    p.add('two')
    await p.save()
    expect(copies(folder)).toEqual(['{ not json'])
    expect(said()).toEqual([await n1('{ not json')])
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'two'])
  })

  it('keeps a file of a newer version as a copy, and keeps its notes too', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    const theirs = newer(layerOf('one', 'theirs'))
    put(folder, FILES.layer, theirs)
    p.add('two')
    await p.save()
    expect(copies(folder)).toEqual([theirs])
    expect(said()).toEqual([await n2(theirs)])
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['one', 'theirs', 'two'])
    expect(words(p.layer()).toSorted()).toEqual(['one', 'theirs', 'two'])
  })

  it('does not write over a file it cannot read, says so once, and merges with it when it can be read', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(layerOf('one', 'theirs')))
    p.add('two')
    const read = vi.spyOn(folder, 'read').mockRejectedValue(new DOMException('no', 'NotReadableError'))
    await expect(p.save()).rejects.toThrow()
    expect(p.state().blocked).toEqual([FILES.layer])
    await expect(p.save()).rejects.toThrow()
    expect(said()).toEqual([N5])
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'theirs'])
    read.mockRestore()
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['one', 'theirs', 'two'])
    expect(p.state().blocked).toBeUndefined()
  })

  it('a server that stops in the middle is not a file that cannot be read', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(layerOf('one', 'theirs')))
    const stopped = new StorageError('stopped', 'Anatomy stopped.')
    vi.spyOn(folder, 'read').mockRejectedValueOnce(stopped)
    const error = await failure(p.save())
    expect(error.cause).toBe(stopped)
    expect(error.state.blocked).toBeUndefined()
    expect(said()).toEqual([])
  })

  it('leaves the file of another board alone, and parks its own layer', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    const foreign = serializeLayer(otherLayer('theirs'))
    put(folder, FILES.layer, foreign)
    put(folder, parkedFile(board.id), serializeLayer(layerOf('one')))
    p.add('two')
    await p.save()
    p.edit((l) => ({ ...l, notes: l.notes.filter((n) => n.text !== 'one') }))
    p.add('three')
    await p.save()
    expect(text(folder, FILES.layer)).toBe(foreign)
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['two', 'three'])
    expect(said()).toEqual([N6])
    // The board returns in another window, and the notes with it.
    const back = await page(folder)
    expect(words(back.layer())).toEqual(['two', 'three'])
    back.add('four')
    await back.save()
    p.add('five')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['five', 'four', 'three', 'two'])
    expect(folder.files.has(parkedFile(board.id))).toBe(false)
    expect(copies(folder)).toEqual([])
  })

  it('merges with a parked layer that somebody else wrote, and keeps a copy of what it cannot hold', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(saying('v1')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    const parked: Layer = { ...saying('parked'), notes: [note('parked', 'same'), note('extra')] }
    put(folder, parkedFile(board.id), serializeLayer(parked))
    p.edit(() => saying('mine'))
    await p.save()
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['mine', 'extra'])
    expect(words(p.layer())).toEqual(['mine', 'extra'])
    expect(copies(folder)).toEqual([serializeLayer(parked)])
    expect(said()).toEqual([await n4(serializeLayer(parked)), N6])
  })

  it('never reads an old parked layer as a list of deleted notes', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one', 'two', 'three')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    put(folder, parkedFile(board.id), serializeLayer(layerOf('one')))
    p.add('four')
    await p.save()
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['one', 'two', 'three', 'four'])
  })

  it('loses no note when the board returns between the look at the file and the parking', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    put(folder, parkedFile(board.id), serializeLayer(layerOf('one')))
    p.add('two')
    const working = folder.read.bind(folder)
    const read = vi.spyOn(folder, 'read').mockImplementation(async (name) => {
      const found = await working(name)
      if (name !== FILES.layer) return found
      read.mockRestore()
      // Another window opens the board that returned, after this page looked and before it parks.
      await openLayerFile(folder, board)
      return found
    })
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['one', 'two'])
    p.add('three')
    await p.save()
    const again = await page(folder)
    expect(words(again.layer()).toSorted()).toEqual(['one', 'three', 'two'])
    expect(words(p.layer()).toSorted()).toEqual(['one', 'three', 'two'])
  })

  it('parks again when another window parked the same board meanwhile', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    p.add('two')
    const working = folder.write.bind(folder)
    let raced = false
    vi.spyOn(folder, 'write').mockImplementation((name, content, options) => {
      if (name === parkedFile(board.id) && !raced) {
        raced = true
        put(folder, name, serializeLayer(layerOf('one', 'three')))
      }
      return working(name, content, options)
    })
    await p.save()
    expect(notesIn(folder, parkedFile(board.id)).toSorted()).toEqual(['one', 'three', 'two'])
    expect(words(p.layer()).toSorted()).toEqual(['one', 'three', 'two'])
  })

  it('gives up after 3 rounds, with nothing replaced, and the next save works', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    p.add('mine')
    const working = folder.write.bind(folder)
    let round = 0
    const write = vi.spyOn(folder, 'write').mockImplementation((name, content, options) => {
      if (name === FILES.layer) put(folder, FILES.layer, serializeLayer(layerOf('one', `round ${++round}`)))
      return working(name, content, options)
    })
    const error = await failure(p.save())
    expect(error.cause).toMatchObject({ name: 'StorageError', kind: 'failed', message: 'Another program keeps changing layer.json.' })
    expect(write.mock.calls.filter(([name]) => name === FILES.layer)).toHaveLength(3)
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'round 3'])
    write.mockRestore()
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'one', 'round 3'])
  })

  it('says a copy once when the layer could not be written after it, and does not lose the merge', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(saying('v1')) })
    const p = await page(folder)
    const theirs = serializeLayer({ ...saying('theirs'), notes: [note('theirs', 'same'), note('extra')] })
    put(folder, FILES.layer, theirs)
    p.edit(() => saying('mine'))
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation((name, content, options) => {
      if (name === FILES.layer && options?.ifVersion !== p.state().version) return Promise.reject(new Error('disk full'))
      return working(name, content, options)
    })
    await expect(p.save()).rejects.toThrow()
    await expect(p.save()).rejects.toThrow()
    expect(said()).toEqual([await n4(theirs)])
    expect(text(folder, FILES.layer)).toBe(theirs)
    write.mockRestore()
    await p.save()
    expect(said()).toEqual([await n4(theirs)])
    expect(notesIn(folder, FILES.layer)).toEqual(['mine', 'extra'])
    expect(words(p.layer())).toEqual(['mine', 'extra'])
    expect(copies(folder)).toEqual([theirs])
  })

  it('leaves the file alone while its copy cannot be written, also when the folder is full of copies', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(saying('v1')) })
    for (let i = 0; i < 200; i++) put(folder, `kept/copy.${i.toString(16).padStart(16, '0')}.json`, `${i}`)
    const p = await page(folder)
    const theirs = serializeLayer(saying('theirs'))
    put(folder, FILES.layer, theirs)
    p.edit(() => saying('mine'))
    const error = await failure(p.save())
    expect(error.cause).toMatchObject({ name: 'StorageError', kind: 'folder' })
    expect(text(folder, FILES.layer)).toBe(theirs)
    expect(said()).toEqual([])
    folder.files.delete('kept/copy.0000000000000000.json')
    await p.save()
    expect(text(folder, await copyOf(theirs))).toBe(theirs)
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
  })

  it('makes room in a folder full of older copies, so an older layer.json that needs one more still saves', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('ONE')) })
    // What a sync service leaves when it keeps putting files back: copies of older layers, whose notes the newer ones hold too.
    for (let i = 0; i < 200; i++)
      folder.files.set(`kept/copy.${i.toString(16).padStart(16, '0')}.json`, { text: serializeLayer(layerOf('ONE')), lastModified: 1 + i })
    const p = await page(folder)
    p.add('PRECIOUS')
    await p.save()
    const mine = text(folder, FILES.layer)!
    put(folder, FILES.layer, serializeLayer(layerOf('ONE')))
    p.add('TWO')
    await p.save()
    expect(said()).toEqual([
      `Another program changed layer.json. Your notes from before are kept as ${await copyOf(serializeLayer(layerOf('ONE', 'PRECIOUS', 'TWO')))}.`,
    ])
    expect(copies(folder)).toHaveLength(200)
    expect(copies(folder)).toContain(serializeLayer(layerOf('ONE', 'PRECIOUS', 'TWO')))
    expect(text(folder, 'kept/copy.0000000000000000.json')).toBeUndefined()
    expect(notesIn(folder, FILES.layer)).toEqual(['ONE', 'TWO'])
    expect(mine).toContain('PRECIOUS')
  })

  it('gives what the folder said when the layer could not be written', async () => {
    const folder = repo()
    const { state } = await openLayerFile(folder, board)
    const full = new Error('disk full')
    vi.spyOn(folder, 'write').mockRejectedValueOnce(full)
    const error = await failure(saveLayerFile(folder, board, state, layerOf('one'), say))
    expect(error.cause).toBe(full)
    expect(error.state).toMatchObject({ version: null, base: undefined } satisfies Partial<LayerFileState>)
    expect(folder.files.size).toBe(0)
  })
})

describe('a layer of another board is in no moment the only one that is gone', () => {
  const foreign = serializeLayer(otherLayer('alpha'))

  it('parks it again before the first save when another window took the parked file away', async () => {
    const folder = repo({ [FILES.layer]: foreign })
    const p = await page(folder)
    folder.files.delete(parkedFile(other.id))
    p.add('mine')
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
    expect(text(folder, parkedFile(other.id))).toBe(foreign)
    expect(p.state().toPark).toBeUndefined()
  })

  it('keeps the notes of a board that another window opened meanwhile', async () => {
    const folder = repo({ [FILES.layer]: foreign })
    const one = await page(folder)
    // The board of the file returns, and a second window opens it.
    const two = await page(folder, other)
    expect(words(two.layer())).toEqual(['alpha'])
    one.add('mine')
    await one.save()
    expect(notesIn(folder, parkedFile(other.id))).toEqual(['alpha'])
    expect(notesIn(folder, FILES.layer)).toEqual(['mine'])
  })

  it('keeps them too when the other window went back to the very text it opened', async () => {
    const folder = repo({ [FILES.layer]: foreign })
    const one = await page(folder)
    const two = await page(folder, other)
    const before = two.layer()
    two.add('beta')
    await two.save()
    expect(folder.files.has(parkedFile(other.id))).toBe(false)
    two.edit(() => before)
    await two.save()
    one.add('mine')
    await one.save()
    expect(text(folder, parkedFile(other.id))).toBe(foreign)
  })

  it('keeps them when the other window went back to the very text it opened after a save looked', async () => {
    const before = serializeLayer(otherLayer('alpha'))
    const folder = repo({ [FILES.layer]: before })
    breakWrites(folder, (name) => name === parkedFile(other.id))
    const p = await page(folder)
    vi.mocked(folder.write).mockRestore()
    put(folder, FILES.layer, serializeLayer(otherLayer('alpha', 'beta')))
    p.add('one')
    await p.save()
    // The other window takes its last note back.
    put(folder, FILES.layer, before)
    p.add('two')
    await p.save()
    const kept = [FILES.layer, parkedFile(other.id)].flatMap((name) => (folder.files.has(name) ? notesIn(folder, name) : []))
    expect(kept).toContain('alpha')
  })

  it('does not replace newer notes of the other board with the ones it found at open', async () => {
    const folder = repo({ [FILES.layer]: foreign })
    const one = await page(folder)
    const two = await page(folder, other)
    two.add('beta')
    await two.save()
    one.add('mine')
    await one.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['alpha', 'beta'])
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['mine'])
    expect(folder.files.has(parkedFile(other.id))).toBe(false)
    expect(copies(folder)).toEqual([])
    expect(one.state().toPark).toBeUndefined()
  })

  it('parks it again when the parked file goes while the layer is written', async () => {
    const folder = repo({ [FILES.layer]: foreign })
    const p = await page(folder)
    const working = folder.write.bind(folder)
    vi.spyOn(folder, 'write').mockImplementation((name, content, options) => {
      if (name === FILES.layer) folder.files.delete(parkedFile(other.id))
      return working(name, content, options)
    })
    p.add('mine')
    await p.save()
    expect(text(folder, parkedFile(other.id))).toBe(foreign)
  })

  it('does not replace a parked file that somebody wrote while the layer was written', async () => {
    const folder = repo({ [FILES.layer]: foreign })
    const p = await page(folder)
    const later = serializeLayer(otherLayer('alpha', 'beta'))
    const working = folder.write.bind(folder)
    vi.spyOn(folder, 'write').mockImplementation((name, content, options) => {
      if (name === FILES.layer) put(folder, parkedFile(other.id), later)
      return working(name, content, options)
    })
    p.add('mine')
    await p.save()
    expect(text(folder, parkedFile(other.id))).toBe(later)
    expect(copies(folder)).toEqual([])
  })

  it('parks it again when it brings back the layer of its board', async () => {
    const folder = repo({ [FILES.layer]: foreign, [parkedFile(board.id)]: serializeLayer(layerOf('one')) })
    const working = folder.write.bind(folder)
    vi.spyOn(folder, 'write').mockImplementation((name, content, options) => {
      if (name === FILES.layer) folder.files.delete(parkedFile(other.id))
      return working(name, content, options)
    })
    const p = await page(folder)
    expect(notesIn(folder, FILES.layer)).toEqual(['one'])
    expect(text(folder, parkedFile(other.id))).toBe(foreign)
    expect(p.state().toPark).toBeUndefined()
  })

  it('does not bring back a parked layer over one that it could not park', async () => {
    const folder = repo({ [FILES.layer]: foreign, [parkedFile(board.id)]: serializeLayer(layerOf('one')) })
    breakWrites(folder, (name) => name === parkedFile(other.id))
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['one'])
    expect(text(folder, FILES.layer)).toBe(foreign)
  })

  it('removes the parked file only with a save that changed the text', async () => {
    const saved = serializeLayer(layerOf('one'))
    const folder = repo({ [FILES.layer]: saved, [parkedFile(board.id)]: saved })
    const p = await page(folder)
    await p.save()
    expect(text(folder, parkedFile(board.id))).toBe(saved)
    p.add('two')
    await p.save()
    expect([...folder.files.keys()]).toEqual([FILES.layer])
  })

  it('names a parked file that it cannot read, and parks when it can', async () => {
    const file = parkedFile(other.id)
    const unreadable: [string, (folder: Repo) => void][] = [
      ['too large', (folder) => put(folder, file, 'x'.repeat(17_000_000))],
      [
        'locked',
        (folder) => {
          put(folder, file, 'locked')
          const working = folder.read.bind(folder)
          vi.spyOn(folder, 'read').mockImplementation((name) =>
            name === file && text(folder, file) === 'locked' ? Promise.reject(new DOMException('no', 'NotReadableError')) : working(name),
          )
        },
      ],
      [
        'not text',
        (folder) => {
          put(folder, file, 'bytes')
          const working = folder.read.bind(folder)
          vi.spyOn(folder, 'read').mockImplementation(async (name) => {
            const found = await working(name)
            return found?.text === 'bytes' ? { ...found, text: '�' } : found
          })
        },
      ],
    ]
    for (const [kind, make] of unreadable) {
      say.mockReset()
      const folder = repo({ [FILES.layer]: foreign })
      make(folder)
      const p = await page(folder)
      expect(p.notices, kind).toEqual([N3, n5(file)])
      p.add('mine')
      await expect(p.save(), kind).rejects.toThrow()
      expect(said(), kind).toEqual([])
      expect(text(folder, FILES.layer), kind).toBe(foreign)
      // The user takes the file away.
      folder.files.delete(file)
      expect(await p.save(), kind).toEqual([n5(file)])
      expect(text(folder, file), kind).toBe(foreign)
      expect(notesIn(folder, FILES.layer), kind).toEqual(['mine'])
    }
  })

  it('names its own parked file when it cannot read it', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, foreign)
    put(folder, parkedFile(board.id), 'x'.repeat(17_000_000))
    p.add('two')
    await expect(p.save()).rejects.toThrow()
    await expect(p.save()).rejects.toThrow()
    expect(said()).toEqual([n5(parkedFile(board.id))])
    folder.files.delete(parkedFile(board.id))
    expect(await p.save()).toEqual([n5(parkedFile(board.id))])
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['one', 'two'])
  })

  it('says at open that the notes in an unreadable parked file are not shown', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')), [parkedFile(board.id)]: 'x'.repeat(17_000_000) })
    const p = await page(folder)
    expect(words(p.layer())).toEqual(['one'])
    expect(p.notices).toEqual([`Anatomy cannot read ${parkedFile(board.id)}, so the notes in it are not shown.`])
    p.add('two')
    expect(await p.save()).toEqual([])
    expect(notesIn(folder, FILES.layer)).toEqual(['one', 'two'])
  })
})

describe('what is not in the layer file yet', () => {
  it('is said at open when the notes of a parked file came to it', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')), [parkedFile(board.id)]: serializeLayer(layerOf('two')) })
    expect((await openLayerFile(folder, board)).unsaved).toBe(true)
  })

  it('is nothing when the file holds what the page shows', async () => {
    const saved = serializeLayer(layerOf('one'))
    expect((await openLayerFile(repo(), board)).unsaved).toBe(false)
    expect((await openLayerFile(repo({ [FILES.layer]: saved }), board)).unsaved).toBe(false)
    expect((await openLayerFile(repo({ [parkedFile(board.id)]: saved }), board)).unsaved).toBe(false)
    expect((await openLayerFile(repo({ [FILES.layer]: saved, [parkedFile(board.id)]: saved }), board)).unsaved).toBe(false)
  })

  it('is said when a parked layer could not be put back', async () => {
    const folder = repo({ [parkedFile(board.id)]: serializeLayer(layerOf('one')) })
    breakWrites(folder, (name) => name === FILES.layer)
    expect((await openLayerFile(folder, board)).unsaved).toBe(true)
  })
})

describe('the notice of a file that could not be read', () => {
  it('is over once the file can be read and the save worked', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const read = vi.spyOn(folder, 'read').mockRejectedValue(new DOMException('no', 'NotReadableError'))
    const p = await page(folder)
    p.add('mine')
    await expect(p.save()).rejects.toThrow()
    read.mockRestore()
    const broken = breakWrites(folder, (name) => name === FILES.layer)
    // It can be read, but the save did not work.
    await expect(p.save()).rejects.toThrow()
    broken.mockRestore()
    expect(await p.save()).toEqual([N5])
    p.add('more')
    expect(await p.save()).toEqual([])
  })

  it('is over when the file that can be read is that of another board', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(otherLayer('alpha')) })
    const read = vi.spyOn(folder, 'read').mockRejectedValue(new DOMException('no', 'NotReadableError'))
    const p = await page(folder)
    read.mockRestore()
    p.add('mine')
    expect(await p.save()).toEqual([N5])
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['mine'])
  })
})

describe('a save that meets more than one change', () => {
  it('keeps a bad parked file as a copy before it parks its own layer there', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('alpha')))
    put(folder, parkedFile(board.id), '{ not json')
    p.add('two')
    await p.save()
    expect(copies(folder)).toEqual(['{ not json'])
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['one', 'two'])
  })

  it('does not read what a write without an answer added as deleted by this page', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(layerOf('one', 'theirs')))
    p.add('mine')
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      const done = await working(name, content, options)
      // The merge is in the file, but this page never hears of it.
      if (name === FILES.layer) throw new Error('no answer')
      return done
    })
    await expect(p.save()).rejects.toThrow()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'one', 'theirs'])
    write.mockRestore()
    p.add('more')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'more', 'one', 'theirs'])
    expect(copies(folder)).toEqual([])
  })

  /** A page whose change is in the file without its answer, and another window that writes on top of it. */
  async function unheard(before: Layer, change: (l: Layer) => Layer) {
    const folder = repo({ [FILES.layer]: serializeLayer(before) })
    const p = await page(folder)
    p.edit(change)
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      await working(name, content, options)
      throw new Error('no answer')
    })
    await expect(p.save()).rejects.toThrow()
    write.mockRestore()
    const theirs = await page(folder)
    theirs.add('theirs')
    await theirs.save()
    return { folder, p, theirs }
  }

  it('does not read its own deletion as one of another window after the user took it back', async () => {
    const before = layerOf('one', 'two')
    const { folder, p } = await unheard(before, (l) => ({ ...l, notes: [l.notes[1]!] }))
    p.edit(() => before)
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['one', 'theirs', 'two'])
    expect(copies(folder)).toEqual([])
  })

  it('does not read its own deletion as one of another window after a later write that had the note again failed', async () => {
    const before = layerOf('one', 'two')
    const { folder, p } = await unheard(before, (l) => ({ ...l, notes: l.notes.slice(1) }))
    p.edit(() => layerOf('one', 'two', 'more'))
    const write = breakWrites(folder, (name) => name === FILES.layer)
    await expect(p.save()).rejects.toThrow()
    write.mockRestore()
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['more', 'one', 'theirs', 'two'])
  })

  it('deletes what it deleted in a write that failed, when another window writes', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one', 'two')) })
    const p = await page(folder)
    p.edit(() => layerOf('two'))
    const write = breakWrites(folder, (name) => name === FILES.layer)
    await expect(p.save()).rejects.toThrow()
    write.mockRestore()
    put(folder, FILES.layer, serializeLayer(layerOf('one', 'two', 'theirs')))
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['theirs', 'two'])
  })

  const response = { respondsTo: 'feedback-aaaaaa', status: 'adopted' as const, text: 'Done.', changed: [] }
  it.each<Partial<Layer>>([
    { notes: [note('one')] },
    { marks: [{ id: 'mark-aaaaaa', kind: 'ellipse', x: 0, y: 0, width: 10, height: 10, createdAt: T0 }] },
    { reconnects: [{ id: 'edit-aaaaaa', relationshipId: 'line', from: 'one', createdAt: T0 }] },
    { archive: [{ type: 'note', item: note('one'), response, archivedAt: T0 }] },
    { answers: [{ id: 'note-oneaaaa', response }] },
  ])('keeps an item that it deleted unheard and that the user took back: %o', async (list) => {
    // The note that an answer belongs to is on both sides.
    const rest: Partial<Layer> = list.answers ? { notes: [note('one')] } : {}
    const before = { ...emptyLayer(board.id), ...rest, ...list }
    const { folder, p } = await unheard(before, () => ({ ...emptyLayer(board.id), ...rest }))
    p.edit(() => before)
    await p.save()
    const layer = JSON.parse(text(folder, FILES.layer)!) as Layer
    const [name] = Object.keys(list) as (keyof typeof list)[]
    expect(layer[name!]).toEqual(expect.arrayContaining(before[name!] as unknown[]))
  })

  it('does not read its own words as those of another window after the user took them back', async () => {
    const before = saying('v1')
    const { folder, p } = await unheard(before, () => saying('v2'))
    p.edit(() => before)
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['theirs', 'v1'])
  })

  it('deletes what it deleted in a write without an answer, and takes the deletions of another window', async () => {
    const before = layerOf('one', 'two', 'three')
    const { folder, p, theirs } = await unheard(before, (l) => ({ ...l, notes: l.notes.slice(1) }))
    theirs.edit((l) => ({ ...l, notes: l.notes.filter((n) => n.text !== 'two') }))
    await theirs.save()
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['theirs', 'three'])
  })

  it.each([
    ['the same', 20, () => layerOf('one')],
    ['different', 6, (i: number) => layerOf('one', `try ${i}`)],
  ])('knows its own write after many tries of %s text that failed', async (_, tries, next) => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementationOnce(async (name, content, options) => {
      await working(name, content, options)
      throw new Error('no answer')
    })
    p.edit(() => layerOf('one', 'two'))
    await expect(p.save()).rejects.toThrow()
    for (let i = 0; i < tries; i++) {
      p.edit(() => next(i))
      write.mockRejectedValueOnce(new Error('no answer'))
      await expect(p.save()).rejects.toThrow()
    }
    p.edit(() => layerOf('one'))
    await p.save()
    expect(notesIn(folder, FILES.layer)).toEqual(['one'])
  })

  it('does not read what it parked in a save that failed as deleted by this page', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(otherLayer('alpha')), [parkedFile(board.id)]: serializeLayer(layerOf('theirs')) })
    let layer = layerOf('mine')
    const state = { version: null, base: undefined }
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      const done = await working(name, content, options)
      // The board returns while this page parks, and the answer of the next write is lost.
      if (name === parkedFile(board.id)) put(folder, FILES.layer, serializeLayer(layerOf('theirs')))
      if (name === FILES.layer) throw new Error('no answer')
      return done
    })
    const failed = await failure(saveLayerFile(folder, board, state, layer, say))
    write.mockRestore()
    layer = { ...layer, notes: [...layer.notes, note('more')] }
    await saveLayerFile(folder, board, failed.state, layer, say)
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'more', 'theirs'])
  })

  it('does not read a new layer as deletions while what this page parked still waits', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    p.add('two')
    await p.save()
    // Another window could not read the parked file, so it started a new layer.
    put(folder, FILES.layer, serializeLayer(layerOf('new')))
    p.add('three')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['new', 'one', 'three', 'two'])
    expect(folder.files.has(parkedFile(board.id))).toBe(false)
  })

  it('does not read a new layer as deletions while it cannot read what it parked', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    p.add('two')
    await p.save()
    put(folder, FILES.layer, serializeLayer(layerOf('new')))
    const working = folder.read.bind(folder)
    vi.spyOn(folder, 'read').mockImplementation((name) => (name === parkedFile(board.id) ? Promise.reject(new Error('busy')) : working(name)))
    p.add('three')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['new', 'one', 'three', 'two'])
  })

  it('does not read a new layer as deletions while another window added to what this page parked', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    p.add('two')
    await p.save()
    put(folder, parkedFile(board.id), serializeLayer(layerOf('one', 'two', 'added')))
    put(folder, FILES.layer, serializeLayer(layerOf('new')))
    p.add('three')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['new', 'one', 'three', 'two'])
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['one', 'two', 'added'])
  })

  it.each(['with', 'without'])('does not read its own parked deletion as one of another window, %s an answer', async (answer) => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one', 'two')) })
    const p = await page(folder)
    const before = p.layer()
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    p.edit((l) => ({ ...l, notes: l.notes.slice(1) }))
    if (answer === 'with') await p.save()
    else {
      const working = folder.write.bind(folder)
      const write = vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
        await working(name, content, options)
        throw new Error('no answer')
      })
      await expect(p.save()).rejects.toThrow()
      write.mockRestore()
    }
    expect(notesIn(folder, parkedFile(board.id))).toEqual(['two'])
    // The user takes the deletion back while another window opens the board that returned.
    p.edit(() => before)
    const back = await page(folder)
    back.add('more')
    await back.save()
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['more', 'one', 'two'])
  })

  it('does not read its own deletion as one of another window when the save that parked it failed', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one', 'two')) })
    const p = await page(folder)
    const before = p.layer()
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    p.edit((l) => ({ ...l, notes: l.notes.slice(1) }))
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      if (name === FILES.layer) throw new FileChangedError(name, null)
      const done = await working(name, content, options)
      // The board returns right after the parking.
      if (name === parkedFile(board.id)) put(folder, FILES.layer, serializeLayer(layerOf('two')))
      return done
    })
    await expect(p.save()).rejects.toThrow()
    write.mockRestore()
    p.edit(() => before)
    folder.files.delete(parkedFile(board.id))
    put(folder, FILES.layer, serializeLayer(layerOf('two', 'more')))
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['more', 'one', 'two'])
  })

  it('does not read what it merged into the parked layer as deleted by this page when the save failed', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('alpha')))
    put(folder, parkedFile(board.id), serializeLayer(layerOf('one', 'theirs')))
    p.add('mine')
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      if (name === FILES.layer && text(folder, FILES.layer) === serializeLayer(layerOf('one'))) throw new Error('disk full')
      const done = await working(name, content, options)
      // The board returns right after the parking.
      if (name === parkedFile(board.id)) put(folder, FILES.layer, serializeLayer(layerOf('one')))
      return done
    })
    await expect(p.save()).rejects.toThrow()
    write.mockRestore()
    expect(notesIn(folder, parkedFile(board.id)).toSorted()).toEqual(['mine', 'one', 'theirs'])
    // Another window opened the board with what was parked, and added to it.
    folder.files.delete(parkedFile(board.id))
    put(folder, FILES.layer, serializeLayer(layerOf('one', 'mine', 'theirs', 'more')))
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'more', 'one', 'theirs'])
  })

  it('does not read its own note as deleted when a save fails while both files hold one text', async () => {
    const one = serializeLayer(layerOf('one'))
    const folder = repo({ [FILES.layer]: one, [parkedFile(board.id)]: one })
    const p = await page(folder)
    p.add('mine')
    const write = breakWrites(folder, (name) => name === FILES.layer)
    await expect(p.save()).rejects.toThrow()
    write.mockRestore()
    folder.files.delete(parkedFile(board.id))
    put(folder, FILES.layer, serializeLayer(layerOf('one', 'theirs')))
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'one', 'theirs'])
  })

  it('takes the deletions of a window that brought the board back while this page parked', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('alpha')))
    p.add('two')
    const working = folder.write.bind(folder)
    vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      const done = await working(name, content, options)
      if (name === parkedFile(board.id)) {
        folder.files.delete(parkedFile(board.id))
        put(folder, FILES.layer, serializeLayer(layerOf('one', 'more')))
      }
      return done
    })
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['more', 'one'])
  })

  it('takes the deletions of another window next to a parked file that is none of this page', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one', 'two')), [parkedFile(board.id)]: '{ not json' })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(layerOf('two')))
    p.add('mine')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'two'])
  })

  it('takes the deletions of a window that brought back what this page parked', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, serializeLayer(otherLayer('theirs')))
    p.add('two')
    await p.save()
    const back = await page(folder)
    expect(words(back.layer())).toEqual(['one', 'two'])
    back.edit((l) => ({ ...l, notes: l.notes.filter((n) => n.text !== 'one') }))
    await back.save()
    p.add('three')
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['three', 'two'])
  })

  it('measures the second change from the first one', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(saying('v1')) })
    const p = await page(folder)
    await saveOfAnotherWindow(folder, FILES.layer, serializeLayer({ ...saying('v2'), notes: [note('v2', 'same'), note('added')] }))
    p.add('mine')
    const working = folder.write.bind(folder)
    const write = vi.spyOn(folder, 'write').mockImplementation(async (name, content, options) => {
      if (name === FILES.layer && content.includes('v2')) {
        write.mockRestore()
        // The other window goes on before this one writes.
        await saveOfAnotherWindow(folder, FILES.layer, serializeLayer(saying('v3')))
        return folder.write(name, content, options)
      }
      return working(name, content, options)
    })
    await p.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['mine', 'v3'])
    expect(copies(folder)).toEqual([])
    expect(said()).toEqual([])
  })
})

describe('the losses that were measured', () => {
  it('keeps the first note when the board changes twice', async () => {
    const folder = repo()
    const first = await page(folder)
    first.add('alpha')
    await first.save()
    const second = await page(folder, other)
    expect(words(second.layer())).toEqual([])
    second.add('bravo')
    await second.save()
    const back = await page(folder)
    expect(words(back.layer())).toEqual(['alpha'])
    expect(notesIn(folder, FILES.layer)).toEqual(['alpha'])
    const again = await page(folder, other)
    expect(words(again.layer())).toEqual(['bravo'])
  })

  it('keeps the notes of two windows', async () => {
    const folder = repo()
    const [one, two] = [await page(folder), await page(folder)]
    one.add('alpha')
    two.add('bravo')
    await one.save()
    await two.save()
    expect(notesIn(folder, FILES.layer).toSorted()).toEqual(['alpha', 'bravo'])
  })

  it('keeps both texts of two problems in a row', async () => {
    const folder = repo({ [FILES.layer]: '{ first' })
    await openLayerFile(folder, board)
    put(folder, FILES.layer, '{ second')
    await openLayerFile(folder, board)
    expect(copies(folder)).toEqual(['{ first', '{ second'])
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

describe('losesWork', () => {
  const at = (x: number, y = 2) => ({ x, y })
  const card = board.components[0]!.id
  const card2 = board.components[1]!.id
  const at1: Layer = {
    ...layerOf('ONE'),
    positions: { [card]: at(1) },
    sizes: { [card]: { width: 300, height: 200 } },
    kept: [note('ONE').id],
    reviewed: board,
  }
  const { reviewed: _, ...unreviewed } = at1
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .toReversed()
              .map(([k, v]) => [k, sorted(v)]),
          )
        : value

  it.each<[string, Layer]>([
    ['a note that is gone', { ...at1, notes: [] }],
    ['a note in other words', { ...at1, notes: [{ ...note('ONE'), text: 'one' }] }],
    ['a card that went back to its place in the layout', { ...at1, positions: {} }],
    ['a card in another place', { ...at1, positions: { [card]: at(9) } }],
    ['a card that went back to its size in the layout', { ...at1, sizes: {} }],
    ['a card of another size', { ...at1, sizes: { [card]: { width: 301, height: 200 } } }],
    ['an answer that is no longer kept', { ...at1, kept: [] }],
    ['no reviewed state', unreviewed],
    ['an older reviewed state', { ...at1, reviewed: { ...board, revision: board.revision - 1 } }],
    ['another reviewed state of the same revision', { ...at1, reviewed: { ...board, title: 'Another title' } }],
  ])('is true for %s', (_, after) => {
    expect(losesWork(at1, after)).toBe(true)
  })

  it.each<[string, Layer]>([
    ['the same layer', at1],
    ['the same layer with its keys in another order', sorted(at1) as Layer],
    ['a note more', { ...at1, notes: [...at1.notes, note('TWO')] }],
    [
      'a card more that moved, or that was resized',
      { ...at1, positions: { ...at1.positions, [card2]: at(5) }, sizes: { ...at1.sizes, [card2]: { width: 1, height: 1 } } },
    ],
    ['an answer more that is kept', { ...at1, kept: [...at1.kept, note('TWO').id] }],
    ['a newer reviewed state', { ...at1, reviewed: { ...board, revision: board.revision + 1 } }],
    ['other places where the cards were drawn', { ...at1, placed: { [card]: { x: 1, y: 2, width: 3, height: 4 } }, laidOut: 'other' }],
    [
      'other answers of the agent',
      { ...at1, answers: [{ id: note('ONE').id, response: { respondsTo: 'fb-000001', status: 'answered', text: 'Yes.', changed: [] } }] },
    ],
  ])('is false for %s', (_, after) => {
    expect(losesWork(at1, after)).toBe(false)
  })

  it('is false for a reviewed state where the page had none', () => {
    expect(losesWork(unreviewed, at1)).toBe(false)
  })
})

describe('a file of an older version', () => {
  const sticky = { id: 'mark-stick1', createdAt: T0, kind: 'sticky', x: 5000, y: 5000, width: 160, height: 120, text: 'Check this.' }
  const old = JSON.stringify({ ...emptyLayer(board.id), schemaVersion: 2, links: [], marks: [sticky], proposals: [] })
  const told = async () => `Anatomy now draws with a pen and a circle. 1 of the things you added is now a note. The old file is kept as ${await copyOf(old)}.`

  it('is kept as a copy before anything is written, and the page says once what became of it', async () => {
    const folder = repo({ [FILES.layer]: old })
    const p = await page(folder)
    expect(copies(folder)).toEqual([old])
    expect(text(folder, FILES.layer)).toBe(old)
    expect(words(p.layer())).toEqual(['Check this.'])
    expect(p.notices).toEqual([await told()])
    await p.save()
    expect(said()).toEqual([])
    expect((await openLayerFile(folder, board)).notices).toEqual([])
  })

  it('is not written over while no copy of it can be made', async () => {
    const folder = repo({ [FILES.layer]: old })
    const broken = breakWrites(folder, (name) => name.startsWith('kept/'))
    const p = await page(folder)
    await expect(p.save()).rejects.toBeInstanceOf(LayerSaveError)
    expect(text(folder, FILES.layer)).toBe(old)
    broken.mockRestore()
    await p.save()
    expect(copies(folder)).toEqual([old])
    expect(said()).toEqual([await told()])
    expect(notesIn(folder, FILES.layer)).toEqual(['Check this.'])
  })

  it('is kept when an earlier version writes it while the page is open', async () => {
    const folder = repo({ [FILES.layer]: serializeLayer(layerOf('one')) })
    const p = await page(folder)
    put(folder, FILES.layer, old)
    p.add('two')
    await p.save()
    expect(copies(folder)).toContain(old)
    expect(notesIn(folder, FILES.layer)).toContain('Check this.')
    expect(said()).toContain(await told())
  })

  it('is kept when it waited for its board in a parked file', async () => {
    const folder = repo({ [parkedFile(board.id)]: old })
    const p = await page(folder)
    expect(copies(folder)).toContain(old)
    expect(p.notices).toEqual([await told()])
  })
})
