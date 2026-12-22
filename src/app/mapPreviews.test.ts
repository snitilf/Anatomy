import { describe, expect, it, vi } from 'vitest'
import { parseBoard } from '../board/validate'
import { computeBundles } from '../canvas/bundleRoutes'
import { bundleGroups } from '../canvas/bundles'
import { emptyLayer, type Layer } from '../layer/model'
import { groupAreas, placeCards } from '../layout/cards'
import { readLayer } from '../layer/upgrade'
import { createMemoryFolder } from '../test/memoryFolder'
import { FILES, type Folder } from '../workspace/folder'
import { buildOutline } from './mapOutline'
import { loadMapPreviews, previewOf, type MapPreview, type PreviewSources } from './mapPreviews'

const texts = import.meta.glob('../examples/*.board.json', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const boardText = Object.entries(texts).sort(([a], [b]) => a.localeCompare(b))[0]![1]
const parsed = parseBoard(boardText)
if (!parsed.ok) throw new Error('the example must parse')
const board = parsed.board
const options = { pause: async () => {} }

const outlineOf = (preview: MapPreview) => {
  if (preview.kind !== 'map') throw new Error(`expected a map, got ${preview.kind}`)
  return preview.outline
}

describe('previewOf', () => {
  it('draws the cards where the layer holds them, as the map would', async () => {
    const first = board.components[0]!.id
    const layer: Layer = { ...emptyLayer(board.id), positions: { [first]: { x: 2400, y: 1800 } } }
    const plain = await previewOf(boardText, undefined, options)
    const moved = await previewOf(boardText, layer, options)
    expect(outlineOf(moved)).not.toEqual(outlineOf(plain))
    const read = readLayer(layer, board)
    if (!read.ok) throw new Error('the layer must read')
    const rects = placeCards(board, read.layer)
    expect(outlineOf(moved)).toEqual(buildOutline(board, rects, groupAreas(board, rects), computeBundles(board, rects, bundleGroups(board))))
  })

  it('says what waits for a layer that last saw an older revision', async () => {
    const older = { ...board, revision: Math.max(1, board.revision - 1), components: board.components.slice(1), relationships: [], scenarios: [] }
    const seen: Layer = { ...emptyLayer(board.id), reviewed: older }
    const preview = await previewOf(boardText, seen, options)
    expect(preview).toMatchObject({ kind: 'map', waiting: expect.stringMatching(/change/) })
    expect(await previewOf(boardText, undefined, options)).not.toHaveProperty('waiting')
  })

  it('is broken for a board that does not read', async () => {
    expect(await previewOf('{"format":', undefined, options)).toEqual({ kind: 'broken' })
    expect(await previewOf('{}', undefined, options)).toEqual({ kind: 'broken' })
  })

  it('ignores the layer of another board, and a layer that does not read', async () => {
    const first = board.components[0]!.id
    const other: Layer = { ...emptyLayer('some-other-board'), positions: { [first]: { x: 2400, y: 1800 } } }
    expect(await previewOf(boardText, other, options)).toEqual(await previewOf(boardText, undefined, options))
    expect(await previewOf(boardText, 'not a layer', options)).toEqual(await previewOf(boardText, undefined, options))
  })

  it('stops between two steps when the page goes', async () => {
    const stop = new AbortController()
    const pause = vi.fn(async () => stop.abort())
    // A board with a few parts may be solved inside one slice, so the pause may never be asked for. When it is, the work ends.
    const result = await previewOf(boardText, undefined, { pause, signal: stop.signal }).then(
      () => 'done',
      () => 'stopped',
    )
    expect(result).toBe(pause.mock.calls.length > 0 ? 'stopped' : 'done')
  })
})

interface Kept {
  value: unknown
}

function sources(over: Partial<Omit<PreviewSources, 'folders'>> & { folders: readonly Folder[]; kept?: Kept }) {
  const { folders, kept: given, ...rest } = over
  const kept = given ?? { value: undefined }
  const store = {
    getPreviews: vi.fn(async () => kept.value),
    setPreviews: vi.fn(async (value: unknown) => {
      kept.value = value
    }),
    loadBoard: vi.fn(async (): Promise<{ board: unknown; layer: unknown } | undefined> => undefined),
  }
  const byKey = new Map(folders.map((folder) => [`path:${folder.path}`, folder]))
  const out: PreviewSources = {
    folders: folders.map((folder) => ({ key: `path:${folder.path}`, path: folder.path })),
    saved: [],
    folderOf: async (key) => byKey.get(key),
    store,
    ...rest,
  }
  return { sources: out, store, kept }
}

const run = async (s: PreviewSources, signal = new AbortController().signal) => {
  const shown = new Map<string, MapPreview>()
  await loadMapPreviews(s, (key, preview) => shown.set(key, preview), signal, options)
  return shown
}

function folderWith(name: string, text: string | undefined = boardText, layer?: string) {
  const writes = vi.fn()
  const folder = createMemoryFolder(name, new Map(), { onWrite: writes })
  if (text !== undefined) folder.files.set(FILES.board, { text, lastModified: 1 })
  if (layer !== undefined) folder.files.set(FILES.layer, { text: layer, lastModified: 1 })
  return { folder, writes, read: vi.spyOn(folder, 'read') }
}

describe('the cache of previews', () => {
  it('does not read a folder again when its stamps did not change', async () => {
    const a = folderWith('a')
    const { sources: s, store } = sources({ folders: [a.folder] })
    const first = await run(s)
    expect(first.get(`path:${a.folder.path}`)?.kind).toBe('map')
    const reads = a.read.mock.calls.length
    expect(reads).toBeGreaterThan(0)
    const second = await run(s)
    expect(a.read).toHaveBeenCalledTimes(reads)
    expect(second.get(`path:${a.folder.path}`)).toEqual(first.get(`path:${a.folder.path}`))
    expect(store.setPreviews).toHaveBeenCalledTimes(1)
  })

  it('reads a folder again when its layer changed, and when its board did', async () => {
    const a = folderWith('a')
    const { sources: s } = sources({ folders: [a.folder] })
    await run(s)
    const reads = a.read.mock.calls.length
    const layer = { ...emptyLayer(board.id), positions: { [board.components[0]!.id]: { x: 2400, y: 1800 } } }
    a.folder.files.set(FILES.layer, { text: JSON.stringify(layer), lastModified: 2 })
    const changed = await run(s)
    expect(changed.get(`path:${a.folder.path}`)?.kind).toBe('map')
    expect(a.read.mock.calls.length).toBeGreaterThan(reads)
    a.folder.files.set(FILES.board, { text: '{"broken":', lastModified: 3 })
    const broken = await run(s)
    expect(broken.get(`path:${a.folder.path}`)).toEqual({ kind: 'broken' })
  })

  it('finds its entry again when the server spells the path of the folder another way than the row', async () => {
    const a = folderWith('a')
    const row = { key: 'path:/var/a', path: '/var/a' }
    const spelled = { ...a.folder, path: '/private/var/a' }
    const first = sources({ folders: [], folderOf: async () => spelled })
    const s = { ...first.sources, folders: [row] }
    const shown = await run(s)
    const reads = a.read.mock.calls.length
    const written = first.store.setPreviews.mock.calls[0]![0] as { entries: { path: string }[] }
    expect(written.entries.map((e) => e.path)).toEqual(['/var/a'])
    expect((await run(s)).get(row.key)).toEqual(shown.get(row.key))
    expect(a.read).toHaveBeenCalledTimes(reads)
    expect(first.store.setPreviews).toHaveBeenCalledTimes(1)
  })

  it('draws what is cached at once, before the folder answers', async () => {
    const a = folderWith('a')
    const first = sources({ folders: [a.folder] })
    await run(first.sources)
    const later = sources({ folders: [a.folder], kept: first.kept, folderOf: () => new Promise(() => {}) })
    const stop = new AbortController()
    const shown = new Map<string, MapPreview>()
    void loadMapPreviews(later.sources, (key, preview) => shown.set(key, preview), stop.signal, options).catch(() => {})
    await vi.waitFor(() => expect(shown.size).toBe(1))
    stop.abort()
  })

  it('drops the folders that are not in the list any more when it writes', async () => {
    const a = folderWith('a')
    const b = folderWith('b')
    const first = sources({ folders: [a.folder, b.folder] })
    await run(first.sources)
    const second = sources({ folders: [b.folder], kept: first.kept })
    await run(second.sources)
    expect(second.store.setPreviews).toHaveBeenCalledTimes(1)
    const written = second.store.setPreviews.mock.calls[0]![0] as { entries: { path: string }[] }
    expect(written.entries.map((e) => e.path)).toEqual([b.folder.path])
  })

  it.each([
    ['a hue out of range', (o: unknown[]) => ((o[5] as number[])[4] = 9)],
    ['a number that is not finite', (o: unknown[]) => (o[0] = Infinity)],
    ['a line that is not path text', (o: unknown[]) => (o[9] = 'M0 0;javascript:alert(1)')],
    ['groups of a wrong length', (o: unknown[]) => (o[5] = [1, 2, 3])],
    ['cards of a wrong length', (o: unknown[]) => (o[8] = [1, 2, 3])],
  ])('drops a damaged entry: %s', async (_name, damage) => {
    const a = folderWith('a')
    const first = sources({ folders: [a.folder] })
    await run(first.sources)
    const value = structuredClone(first.kept.value) as { entries: { preview: { outline: unknown[] } }[] }
    const outline = value.entries[0]!.preview.outline
    outline[5] = [0, 0, 1, 1, 1]
    damage(outline)
    const later = sources({ folders: [a.folder], kept: { value }, folderOf: async () => undefined })
    expect((await run(later.sources)).size).toBe(0)
  })

  it.each([
    ['an unknown field', { kind: 'none', extra: 1 }],
    ['an unknown kind', { kind: 'run' }],
    ['text that is not a cache', 'x'],
  ])('drops a hostile value: %s', async (_name, preview) => {
    const a = folderWith('a')
    const value = typeof preview === 'string' ? preview : { format: 1, entries: [{ path: a.folder.path, stamp: [1, 1, 1, 1, 1], preview }] }
    const { sources: s } = sources({ folders: [a.folder], kept: { value }, folderOf: async () => undefined })
    expect((await run(s)).size).toBe(0)
  })

  it('keeps an undamaged entry beside the proof that a damaged one is dropped', async () => {
    const a = folderWith('a')
    const first = sources({ folders: [a.folder] })
    await run(first.sources)
    const later = sources({ folders: [a.folder], kept: first.kept, folderOf: async () => undefined })
    expect((await run(later.sources)).get(`path:${a.folder.path}`)?.kind).toBe('map')
  })

  it('works out the boards of this browser each time, and does not cache them', async () => {
    const { sources: s, store } = sources({ folders: [], saved: ['kept-one'] })
    store.loadBoard.mockResolvedValue({ board: JSON.parse(boardText) as unknown, layer: undefined })
    expect((await run(s)).get('saved:kept-one')?.kind).toBe('map')
    await run(s)
    expect(store.loadBoard).toHaveBeenCalledTimes(2)
    expect(store.setPreviews).not.toHaveBeenCalled()
  })

  it('leaves the other maps when one fails, and gives no picture to a folder that is gone', async () => {
    const a = folderWith('a')
    const b = folderWith('b')
    const gone = folderWith('gone')
    a.read.mockRejectedValue(new Error('cannot read'))
    const { sources: s } = sources({
      folders: [a.folder, gone.folder, b.folder],
      folderOf: async (key) => (key === `path:${gone.folder.path}` ? undefined : key === `path:${a.folder.path}` ? a.folder : b.folder),
    })
    const shown = await run(s)
    expect(shown.get(`path:${a.folder.path}`)).toEqual({ kind: 'broken' })
    expect(shown.get(`path:${b.folder.path}`)?.kind).toBe('map')
    expect(shown.has(`path:${gone.folder.path}`)).toBe(false)
  })

  it('says none for a folder without a board, and writes nothing into any folder', async () => {
    const empty = folderWith('empty', '')
    empty.folder.files.delete(FILES.board)
    const full = folderWith('full', boardText, JSON.stringify(emptyLayer(board.id)))
    const write = vi.spyOn(full.folder, 'write')
    const remove = vi.spyOn(full.folder, 'remove')
    const { sources: s } = sources({ folders: [empty.folder, full.folder] })
    const shown = await run(s)
    expect(shown.get(`path:${empty.folder.path}`)).toEqual({ kind: 'none' })
    expect(shown.get(`path:${full.folder.path}`)?.kind).toBe('map')
    expect(write).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    expect(empty.writes).not.toHaveBeenCalled()
    expect(full.writes).not.toHaveBeenCalled()
  })

  it('stops when the page goes', async () => {
    const a = folderWith('a')
    const { sources: s, store } = sources({ folders: [a.folder] })
    const stop = new AbortController()
    stop.abort()
    await expect(run(s, stop.signal)).rejects.toBeDefined()
    expect(a.read).not.toHaveBeenCalled()
    expect(store.setPreviews).not.toHaveBeenCalled()
  })
})
