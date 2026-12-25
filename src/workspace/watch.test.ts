import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import refundText from '../../e2e/fixtures/refund-approval.board.json?raw'
import { emptyLayer, type Layer } from '../layer/model'
import { serializeLayer } from '../layer/stored'
import { refundBoard } from '../test/testBoards'
import { FILES, versionOfText } from './folder'
import type { LayerFileState } from './layerFile'
import { createMemoryFolder } from '../test/memoryFolder'
import { observe, watchBoard, watchLayer } from './watch'

const a = { lastModified: 1, size: 10 }
const b = { lastModified: 2, size: 12 }
const c = { lastModified: 3, size: 12 }

describe('observe', () => {
  it('reads a changed file only once it stayed the same for two checks', () => {
    let step = observe({ seen: a }, b)
    expect(step.read).toBe(false)
    step = observe(step.state, c)
    expect(step.read).toBe(false)
    step = observe(step.state, c)
    expect(step.read).toBe(true)
  })

  it('does nothing for an unchanged or missing file, and forgets a change that was undone', () => {
    expect(observe({ seen: a }, a)).toEqual({ state: { seen: a }, read: false })
    expect(observe({ seen: a }, undefined)).toEqual({ state: { seen: a }, read: false })
    const pending = observe({ seen: a }, b).state
    expect(observe(pending, a)).toEqual({ state: { seen: a }, read: false })
  })
})

describe('watchBoard', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const revision = (n: number) => refundText.replace(/"revision": \d+/, `"revision": ${n}`)

  it('does not read a board over the limit, and does not look at it again until it changes', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard, intervalMs: 2000 })
    const read = vi.spyOn(folder, 'read')

    await folder.write(FILES.board, 'x'.repeat(1_000_001))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(onBoard).not.toHaveBeenCalled()
    // The one read was refused for its size, and the file was not asked for again.
    expect(read).toHaveBeenCalledTimes(1)
    await expect(read.mock.results[0]!.value).rejects.toMatchObject({ name: 'FileTooLargeError' })

    await folder.write(FILES.board, revision(2))
    await vi.advanceTimersByTimeAsync(4000)
    expect(onBoard).toHaveBeenCalledTimes(1)
    stop()
  })

  it('opens a higher revision after two quiet checks, and stays silent about a broken or older file', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    let open = 1
    const stop = watchBoard(folder, { seen, revision: () => open, onBoard, intervalMs: 2000 })

    await folder.write(FILES.board, '{"format": "anatomy-bo')
    await vi.advanceTimersByTimeAsync(4000)
    expect(onBoard).not.toHaveBeenCalled()

    await folder.write(FILES.board, revision(1))
    await vi.advanceTimersByTimeAsync(4000)
    expect(onBoard).not.toHaveBeenCalled()

    await folder.write(FILES.board, revision(2))
    await vi.advanceTimersByTimeAsync(2250)
    expect(onBoard).toHaveBeenCalledTimes(1)
    expect(onBoard.mock.calls[0]![0]).toMatchObject({ revision: 2 })
    open = 2

    await vi.advanceTimersByTimeAsync(10000)
    expect(onBoard).toHaveBeenCalledTimes(1)
    stop()
    await folder.write(FILES.board, revision(3))
    await vi.advanceTimersByTimeAsync(10000)
    expect(onBoard).toHaveBeenCalledTimes(1)
  })

  it('checks when the window gains focus, and slows down once the page is hidden', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const onBoard = vi.fn()
    const stat = vi.spyOn(folder, 'stat')
    const stop = watchBoard(folder, { seen: undefined, revision: () => 0, onBoard, intervalMs: 2000 })
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onBoard).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onBoard).toHaveBeenCalledTimes(1)

    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    stat.mockClear()
    await vi.advanceTimersByTimeAsync(6000)
    expect(stat).not.toHaveBeenCalled()
    visibility.mockRestore()
    stop()
  })

  it('keeps checking while the page is hidden, ten seconds apart, and opens a revision it finds there', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const stat = vi.spyOn(folder, 'stat')
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard, intervalMs: 2000 })

    await vi.advanceTimersByTimeAsync(9000)
    expect(stat).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(stat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(stat).toHaveBeenCalledTimes(4)

    // A revision written in the background is found by a slow check and read by the quick one after it.
    await folder.write(FILES.board, revision(2))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(onBoard).toHaveBeenCalledTimes(1)
    expect(onBoard.mock.calls[0]![0]).toMatchObject({ revision: 2 })
    visibility.mockRestore()
    stop()
  })

  it('checks at once when the page becomes visible, then at the normal rate', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const stat = vi.spyOn(folder, 'stat')
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard, intervalMs: 2000, hiddenIntervalMs: 10_000 })
    await vi.advanceTimersByTimeAsync(3000)
    expect(stat).not.toHaveBeenCalled()

    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(stat).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(6000)
    expect(stat).toHaveBeenCalledTimes(4)
    visibility.mockRestore()
    stop()
  })

  it('reads a change 250 ms after the look that first saw it, not a full interval later', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard, intervalMs: 2000 })

    await vi.advanceTimersByTimeAsync(1000)
    await folder.write(FILES.board, revision(2))
    await vi.advanceTimersByTimeAsync(1000)
    // The look at 2,000 ms saw the change. It is not read yet.
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(249)
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onBoard).toHaveBeenCalledTimes(1)
    expect(onBoard.mock.calls[0]![0]).toMatchObject({ revision: 2 })
    stop()
  })

  it('does not read a file that changed again at the confirm look, and looks again 250 ms later', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const read = vi.spyOn(folder, 'read')
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard, intervalMs: 2000 })

    await folder.write(FILES.board, revision(2))
    await vi.advanceTimersByTimeAsync(2000)
    await folder.write(FILES.board, revision(3))
    await vi.advanceTimersByTimeAsync(250)
    expect(read).not.toHaveBeenCalled()
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(onBoard).toHaveBeenCalledTimes(1)
    expect(onBoard.mock.calls[0]![0]).toMatchObject({ revision: 3 })
    stop()
  })

  it('goes back to the full interval once nothing is waiting', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const stat = vi.spyOn(folder, 'stat')
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard: vi.fn(), intervalMs: 2000 })
    await vi.advanceTimersByTimeAsync(6000)
    expect(stat).toHaveBeenCalledTimes(3)
    stop()
  })

  it('reads a change seen on focus 250 ms later', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard, intervalMs: 2000 })

    await folder.write(FILES.board, revision(2))
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(0)
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(249)
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onBoard).toHaveBeenCalledTimes(1)
    stop()
  })

  it('lets a hidden page see a change only on its ten second look, and confirm it 250 ms later', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard, intervalMs: 2000, hiddenIntervalMs: 10_000 })

    await folder.write(FILES.board, revision(2))
    await vi.advanceTimersByTimeAsync(9999)
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(onBoard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(onBoard).toHaveBeenCalledTimes(1)
    visibility.mockRestore()
    stop()
  })

  it('says why a file was not opened: a broken board, and a revision that does not rise', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(2), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onBoard = vi.fn()
    const onProblem = vi.fn()
    const stop = watchBoard(folder, { seen, revision: () => 2, onBoard, onProblem, intervalMs: 2000 })

    // Half a file, caught mid-write, is not reported: only a file that stayed the same for two looks is read.
    await folder.write(FILES.board, '{"format": "anatomy-bo')
    await vi.advanceTimersByTimeAsync(2000)
    expect(onProblem).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    expect(onProblem).toHaveBeenCalledTimes(1)
    expect(onProblem.mock.calls[0]![0]).toMatchObject({
      kind: 'invalid',
      errors: expect.arrayContaining([expect.objectContaining({ message: expect.any(String) })]),
    })
    // It is not reported again until the file changes.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(onProblem).toHaveBeenCalledTimes(1)

    await folder.write(FILES.board, revision(2).replace('"title": "', '"title": "Edited '))
    await vi.advanceTimersByTimeAsync(4000)
    expect(onProblem).toHaveBeenCalledTimes(2)
    expect(onProblem.mock.calls[1]![0]).toMatchObject({ kind: 'not-rising', board: { revision: 2 } })

    await folder.write(FILES.board, revision(1))
    await vi.advanceTimersByTimeAsync(4000)
    expect(onProblem).toHaveBeenCalledTimes(3)
    expect(onProblem.mock.calls[2]![0]).toMatchObject({ kind: 'not-rising', board: { revision: 1 } })
    expect(onBoard).not.toHaveBeenCalled()

    // A higher revision opens, and says nothing about a problem.
    await folder.write(FILES.board, revision(3))
    await vi.advanceTimersByTimeAsync(4000)
    expect(onBoard).toHaveBeenCalledTimes(1)
    expect(onProblem).toHaveBeenCalledTimes(3)
    stop()
  })

  it('reports a board over the size limit as a problem, once', async () => {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.board, { text: revision(1), lastModified: 100 }]]), { clock: () => ++time })
    const seen = await folder.stat(FILES.board)
    const onProblem = vi.fn()
    const stop = watchBoard(folder, { seen, revision: () => 1, onBoard: vi.fn(), onProblem, intervalMs: 2000 })
    await folder.write(FILES.board, 'x'.repeat(1_000_001))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(onProblem).toHaveBeenCalledTimes(1)
    expect(onProblem.mock.calls[0]![0]).toMatchObject({ kind: 'invalid' })
    stop()
  })
})

describe('watchLayer', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const board = refundBoard()
  const at = '2026-01-01T00:00:00.000Z'
  const layerWith = (...texts: string[]): Layer => ({
    ...emptyLayer(board.id),
    notes: texts.map((text, i) => ({
      id: `note-aaaaa${i}`,
      kind: 'note',
      text,
      target: { type: 'board' },
      targetFingerprint: 'f',
      createdAt: at,
      updatedAt: at,
    })),
  })

  /** A folder with a layer that the page knows, and a watcher of it. */
  async function watched(text = serializeLayer(layerWith('v1'))) {
    let time = 100
    const folder = createMemoryFolder('shop', new Map([[FILES.layer, { text, lastModified: 100 }]]), { clock: () => ++time })
    const state: { known: LayerFileState | undefined } = { known: { version: await versionOfText(text), base: layerWith('v1') } }
    const onLayer = vi.fn<(found: { layer: Layer }) => void>()
    const onGone = vi.fn()
    const stop = watchLayer(folder, { board: () => board, known: () => state.known, onLayer, onGone })
    // The first look reads the file once, because nothing says yet when it was written.
    await vi.advanceTimersByTimeAsync(2250)
    return { folder, state, onLayer, onGone, stop, texts: () => onLayer.mock.calls.map(([f]) => f.layer.notes.map((n) => n.text)) }
  }

  it('leaves a file of an older version to the save, which keeps it first', async () => {
    const t = await watched()
    await t.folder.write(FILES.layer, JSON.stringify({ ...layerWith('v1', 'theirs'), schemaVersion: 2, links: [], proposals: [] }))
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.onLayer).not.toHaveBeenCalled()
    t.stop()
  })

  it('hands over an outside change once, after two quiet looks', async () => {
    const t = await watched()
    await t.folder.write(FILES.layer, serializeLayer(layerWith('v1', 'theirs')))
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.texts()).toEqual([])
    await vi.advanceTimersByTimeAsync(250)
    expect(t.texts()).toEqual([['v1', 'theirs']])
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.onLayer).toHaveBeenCalledTimes(1)
    t.stop()
  })

  it('looks at once on focus, and every ten seconds while the page is hidden', async () => {
    const t = await watched()
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await t.folder.write(FILES.layer, serializeLayer(layerWith('v1', 'one')))
    await vi.advanceTimersByTimeAsync(9999)
    expect(t.texts()).toEqual([])
    await vi.advanceTimersByTimeAsync(251)
    expect(t.onLayer).toHaveBeenCalledTimes(1)
    visibility.mockRestore()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    await t.folder.write(FILES.layer, serializeLayer(layerWith('v1', 'two')))
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(250)
    expect(t.onLayer).toHaveBeenCalledTimes(2)
    t.stop()
  })

  it('ignores what the page wrote itself, and reads it once at most', async () => {
    const t = await watched()
    const read = vi.spyOn(t.folder, 'read')
    const text = serializeLayer(layerWith('mine'))
    const { version } = await t.folder.write(FILES.layer, text)
    t.state.known = { version, base: layerWith('mine') }
    await vi.advanceTimersByTimeAsync(30_000)
    expect(t.onLayer).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(1)
    t.stop()
  })

  it('skips its turn while a save runs, and looks again after it', async () => {
    const t = await watched()
    const { known } = t.state
    t.state.known = undefined
    const stat = vi.spyOn(t.folder, 'stat')
    await t.folder.write(FILES.layer, serializeLayer(layerWith('v1', 'theirs')))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(stat).not.toHaveBeenCalled()
    t.state.known = known
    await vi.advanceTimersByTimeAsync(2250)
    expect(t.texts()).toEqual([['v1', 'theirs']])
    t.stop()
  })

  it('hands over nothing that it read before a save of the page ended', async () => {
    const t = await watched()
    const old = serializeLayer(layerWith('v1', 'theirs'))
    await t.folder.write(FILES.layer, old)
    const working = t.folder.read.bind(t.folder)
    // The page saves while the file is read, so the text that was read is older than what the page knows.
    const read = vi.spyOn(t.folder, 'read').mockImplementationOnce(async (file) => {
      const found = await working(file)
      const { version } = await t.folder.write(FILES.layer, serializeLayer(layerWith('v1', 'theirs', 'mine')))
      t.state.known = { version, base: layerWith('v1', 'theirs', 'mine') }
      return found
    })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(read).toHaveBeenCalledTimes(2)
    expect(t.onLayer).not.toHaveBeenCalled()
    t.stop()
  })

  it.each([
    ['another board', serializeLayer({ ...layerWith('x'), boardId: 'another-board' })],
    ['a text that is no layer', '{ half'],
    ['an empty file', ''],
    ['bytes that are not text', serializeLayer(layerWith('\uFFFD'))],
  ])('does nothing with %s, and reads it once', async (what, text) => {
    const t = await watched()
    const working = t.folder.read.bind(t.folder)
    const read = vi.spyOn(t.folder, 'read')
    if (what.startsWith('bytes')) {
      read.mockImplementation(async (file) => {
        const found = await working(file)
        return found && { ...found, version: await versionOfText('the bytes') }
      })
    }
    await t.folder.write(FILES.layer, text)
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(2000)
      expect(read).toHaveBeenCalled()
    })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(read).toHaveBeenCalledTimes(1)
    expect(t.onLayer).not.toHaveBeenCalled()
    t.stop()
  })

  it('does nothing with a layer of a later version', async () => {
    const t = await watched()
    await t.folder.write(FILES.layer, JSON.stringify({ ...layerWith('x'), schemaVersion: 99, future: true }))
    await vi.advanceTimersByTimeAsync(10_000)
    expect(t.onLayer).not.toHaveBeenCalled()
    t.stop()
  })

  it('tries a file that cannot be read again at the normal rate, and never reads one over the limit', async () => {
    const t = await watched()
    const working = t.folder.read.bind(t.folder)
    const read = vi.spyOn(t.folder, 'read').mockRejectedValue(new Error('no permission'))
    await t.folder.write(FILES.layer, serializeLayer(layerWith('v1', 'theirs')))
    await vi.advanceTimersByTimeAsync(22_500)
    expect(read).toHaveBeenCalledTimes(10)
    // The rights of the file changed, and its time and size did not.
    read.mockImplementation(working)
    await vi.advanceTimersByTimeAsync(2250)
    expect(t.texts()).toEqual([['v1', 'theirs']])

    read.mockClear()
    await t.folder.write(FILES.layer, 'x'.repeat(16_000_001))
    await vi.advanceTimersByTimeAsync(30_000)
    expect(read).toHaveBeenCalledTimes(1)
    expect(t.onLayer).toHaveBeenCalledTimes(1)
    t.stop()
  })

  it('says once that the file is gone, after two looks, and hands over the one that comes after', async () => {
    const t = await watched()
    const gone = () => t.folder.files.delete(FILES.layer)
    gone()
    await vi.advanceTimersByTimeAsync(2000)
    expect(t.onGone).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(t.onGone).toHaveBeenCalledTimes(1)
    t.state.known = { version: null, base: undefined }
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.onGone).toHaveBeenCalledTimes(1)
    await t.folder.write(FILES.layer, serializeLayer(layerWith('theirs')))
    await vi.advanceTimersByTimeAsync(2250)
    expect(t.texts()).toEqual([['theirs']])
    t.stop()
  })

  it('does not say it for a file that is gone only while it is replaced', async () => {
    const t = await watched()
    const file = t.folder.files.get(FILES.layer)!
    t.folder.files.delete(FILES.layer)
    await vi.advanceTimersByTimeAsync(2000)
    t.folder.files.set(FILES.layer, file)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.onGone).not.toHaveBeenCalled()
    t.stop()
  })

  it('ends when it is stopped, also in the middle of a look', async () => {
    const t = await watched()
    await t.folder.write(FILES.layer, serializeLayer(layerWith('v1', 'theirs')))
    const working = t.folder.read.bind(t.folder)
    vi.spyOn(t.folder, 'read').mockImplementation(async (file) => {
      t.stop()
      return working(file)
    })
    await vi.advanceTimersByTimeAsync(20_000)
    expect(t.onLayer).not.toHaveBeenCalled()
  })
})
