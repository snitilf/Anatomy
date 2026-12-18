import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  checkReadSize,
  copyFile,
  detectFolderAccess,
  FileChangedError,
  FileTooLargeError,
  FILES,
  filePath,
  parkedFile,
  versionOf,
  type CopyFile,
  type FileName,
  type Folder,
  type ParkedFile,
} from './folder'
import { createMemoryFolder, type MemoryFile } from '../test/memoryFolder'
import { TEST_FOLDER_KEY, testFolderAccess } from './testFolder'

// The folder layer writes inside `.anatomy` and in two folders below it, `guide` and `kept`, and nowhere else.

const unknown = [
  'guide',
  'notes.txt',
  'CON',
  'toString',
  'constructor',
  '__proto__',
  'foo.exe',
  'Board.json',
  'guide/ASK.md',
  'guide/a.b.md',
  'guide/ask.txt',
  'guide/ask-.md',
]
const badKept = [
  'kept',
  'kept/',
  'kept/.gitignore',
  'kept/layer.json',
  'kept/parked..json',
  'kept/parked.Shop.json',
  'kept/parked.a--b.json',
  'kept/parked.-a.json',
  'kept/parked.a.b.json',
  'kept/parked.a/b.json',
  'kept/parked...json',
  `kept/parked.${'a'.repeat(65)}.json`,
  'kept/copy.0123456789abcde.json',
  'kept/copy.0123456789abcdef0.json',
  'kept/copy.0123456789ABCDEF.json',
  'kept/copy.0123456789abcdef.json.tmp',
  'kept/../layer.json',
  'kept/guide/parked.a.json',
  'guide/parked.a.json',
  'parked.a.json',
  'copy.0123456789abcdef.json',
]
const outside = [
  ...unknown,
  ...badKept,
  '../escape.md',
  'guide/../../escape.md',
  'guide/../README.md',
  '/etc/escape.md',
  'other/escape.md',
  'guide/sub/escape.md',
  'guide/',
  '.',
  '..',
  '',
  'guide/.hidden.md',
  'guide\\escape.md',
]

/** The folder that the test folder opens, as a launch of the command does. */
const testFolder = async (): Promise<Folder> => {
  const found = await testFolderAccess()!.launched!()
  if (!found || !('folder' in found)) throw new Error('No test folder is set.')
  return found.folder
}

describe('a file that is too large to read', () => {
  it.each([
    [FILES.board, 1_000_001],
    [FILES.board, 300_000_000],
    [FILES.layer, 16_000_001],
    [FILES.readme, 2_000_001],
    ['guide/ask.md', 2_000_001],
    [FILES.script, 2_000_001],
    [FILES.schema, 2_000_001],
  ] as const)('is refused: %s of %i bytes', (name, size) => {
    expect(() => checkReadSize(name, size)).toThrow(FileTooLargeError)
  })

  it('says how large the board is and what the limit is, as the board check does', () => {
    expect(() => checkReadSize(FILES.board, 1_234_567)).toThrow('The file is 1,234,567 bytes. The limit is 1,000,000 bytes.')
  })

  it('is not a board at its limit or a layer larger than a board', () => {
    expect(() => checkReadSize(FILES.board, 1_000_000)).not.toThrow()
    expect(() => checkReadSize(FILES.layer, 3_000_000)).not.toThrow()
  })
})

describe('filePath', () => {
  it('takes every file Anatomy writes, and topic files', () => {
    for (const name of Object.values(FILES)) expect(filePath(name)).toEqual({ dir: undefined, file: name })
    expect(filePath('guide/feedback-format.md')).toEqual({ dir: 'guide', file: 'feedback-format.md' })
  })

  it.each(outside)('refuses "%s"', (name) => {
    expect(() => filePath(name)).toThrow(/refused/)
  })
})

describe("reading a name that is not Anatomy's", () => {
  it.each(['toString', '../escape.md', 'guide', 'guide/ASK.md'])('throws for "%s" in every folder', async (name) => {
    localStorage.setItem(TEST_FOLDER_KEY, JSON.stringify({ name: 'shop', files: {}, remembered: false }))
    const folders = [createMemoryFolder('shop'), await testFolder()]
    for (const folder of folders) {
      await expect(folder.read(name as FileName)).rejects.toThrow(/refused/)
      await expect(folder.stat(name as FileName)).rejects.toThrow(/refused/)
    }
  })
})

describe('the memory folder', () => {
  it('writes a topic under guide/', async () => {
    const folder = createMemoryFolder('shop')
    await folder.write('guide/ask.md', 'Ask first.')
    expect([...folder.files.keys()]).toEqual(['guide/ask.md'])
  })

  it.each(outside)('refuses to write "%s"', async (name) => {
    const folder = createMemoryFolder('shop')
    await expect(folder.write(name as FileName, 'x')).rejects.toThrow()
    expect(folder.files.size).toBe(0)
  })
})

describe('the end-to-end test folder', () => {
  beforeEach(() => localStorage.setItem(TEST_FOLDER_KEY, JSON.stringify({ name: 'shop', files: {}, remembered: false })))

  it('writes a topic under guide/', async () => {
    const folder = await testFolder()
    await folder.write('guide/ask.md', 'Ask first.')
    expect(Object.keys((JSON.parse(localStorage.getItem(TEST_FOLDER_KEY)!) as { files: object }).files)).toEqual(['guide/ask.md'])
  })

  it.each(outside)('refuses to write "%s"', async (name) => {
    const folder = await testFolder()
    await expect(folder.write(name as FileName, 'x')).rejects.toThrow()
    expect((JSON.parse(localStorage.getItem(TEST_FOLDER_KEY)!) as { files: object }).files).toEqual({})
  })
})

describe('detectFolderAccess', () => {
  const withToken = () => {
    const doc = document.implementation.createHTMLDocument('x')
    doc.head.innerHTML = '<meta name="anatomy-bridge" content="abc">'
    return doc
  }
  const without = () => document.implementation.createHTMLDocument('x')

  it('opens the folder that the command named, through the bridge, when the page has the token', () => {
    expect(detectFolderAccess(withToken())?.launched).toBeTypeOf('function')
  })

  it('has no folder access without the token, as on the hosted copy', () => {
    expect(detectFolderAccess(without())).toBeUndefined()
  })

  it('pings the server of a page with a token, and nothing without one', () => {
    vi.useFakeTimers()
    const fetcher = vi.fn(async (_path: unknown, _init?: unknown) => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetcher)
    try {
      detectFolderAccess(without())
      vi.advanceTimersByTime(120_000)
      expect(fetcher).not.toHaveBeenCalled()
      detectFolderAccess(withToken())
      vi.advanceTimersByTime(30_000)
      expect(fetcher.mock.calls.map(([path]) => path)).toEqual(['/__anatomy/bridge'])
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })
})

describe('versionOf', () => {
  it('is the SHA-256 of the bytes, as lowercase hex', async () => {
    expect(await versionOf(new TextEncoder().encode('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(await versionOf(new ArrayBuffer(0))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })
})

describe('the names of kept files', () => {
  it('names a parked layer after its board, up to 64 characters', () => {
    expect(parkedFile('shop-2')).toBe('kept/parked.shop-2.json')
    const longest = 'a'.repeat(64)
    expect(filePath(parkedFile(longest))).toEqual({ dir: 'kept', file: `parked.${longest}.json` })
  })

  it.each(['', '..', 'Shop', 'a/b', 'a.b', 'a--b', '-a', 'a'.repeat(65)])('refuses the board ID "%s"', (id) => {
    expect(() => parkedFile(id)).toThrow(/board ID/)
  })

  it('names a kept copy after the start of its version', async () => {
    const version = await versionOf(new TextEncoder().encode('abc'))
    expect(copyFile(version)).toBe('kept/copy.ba7816bf8f01cfea.json')
    expect(filePath(copyFile(version))).toEqual({ dir: 'kept', file: 'copy.ba7816bf8f01cfea.json' })
  })

  it('may be read up to the size of a layer', () => {
    const folder = createMemoryFolder('shop', new Map([[parkedFile('shop'), { text: 'l'.repeat(3_000_000), lastModified: 1 }]]))
    return expect(folder.read(parkedFile('shop'))).resolves.toMatchObject({ stamp: { size: 3_000_000 } })
  })
})

/** A folder with a way to see and change its files without going through it. */
interface Bench {
  folder: Folder
  /** `time` is when the file was last written, 1 when it is left out. */
  put(name: string, text: string, time?: number): void
  get(name: string): string | undefined
  paths(): string[]
}

const benches: [string, () => Promise<Bench>][] = [
  [
    'the memory folder',
    async () => {
      const folder = createMemoryFolder('shop')
      return {
        folder,
        put: (name, text, time = 1) => void folder.files.set(name, { text, lastModified: time }),
        get: (name) => folder.files.get(name)?.text,
        paths: () => [...folder.files.keys()].sort(),
      }
    },
  ],
  [
    'the end-to-end test folder',
    async () => {
      localStorage.setItem(TEST_FOLDER_KEY, JSON.stringify({ name: 'shop', files: {}, remembered: false }))
      const folder = await testFolder()
      const stored = () => JSON.parse(localStorage.getItem(TEST_FOLDER_KEY)!) as { files: Record<string, MemoryFile> }
      return {
        folder,
        put: (name, text, time = 1) => {
          const now = stored()
          now.files[name] = { text, lastModified: time }
          localStorage.setItem(TEST_FOLDER_KEY, JSON.stringify(now))
        },
        get: (name) => stored().files[name]?.text,
        paths: () => Object.keys(stored().files).sort(),
      }
    },
  ],
]

const bytesOf = (text: string) => new TextEncoder().encode(text)
const version = (text: string) => versionOf(bytesOf(text))
const copyOf = async (text: string): Promise<CopyFile> => copyFile(await version(text))

describe.each(benches)('versions in %s', (_, make) => {
  let bench: Bench
  let folder: Folder
  beforeEach(async () => {
    bench = await make()
    folder = bench.folder
  })

  it('reads the version of the bytes, also of an empty file and one with a byte order mark', async () => {
    for (const text of ['{"a":"\u00e9"}', '', '\uFEFF{}']) {
      bench.put(FILES.layer, text)
      const read = await folder.read(FILES.layer)
      expect(read?.version).toBe(await version(text))
      expect(read?.text).toBe(text.replace('\uFEFF', ''))
      expect(read?.stamp.size).toBe(bytesOf(text).length)
    }
  })

  it('returns the version it wrote, with a check and without one', async () => {
    const first = await folder.write(FILES.layer, 'h\u00e9llo')
    expect(first.version).toBe(await version('h\u00e9llo'))
    expect((await folder.read(FILES.layer))?.version).toBe(first.version)
    const second = await folder.write(FILES.layer, 'two', { ifVersion: first.version })
    expect(second.version).toBe(await version('two'))
    expect(bench.get(FILES.layer)).toBe('two')
  })

  it('replaces a file with a byte order mark when its version is named', async () => {
    bench.put(FILES.layer, '\uFEFF{}')
    const read = await folder.read(FILES.layer)
    await folder.write(FILES.layer, '{"a":1}', { ifVersion: read!.version })
    expect(bench.get(FILES.layer)).toBe('{"a":1}')
  })

  it('refuses a write with the wrong version, and leaves the file as it was', async () => {
    bench.put(FILES.layer, 'theirs')
    const refused = await folder.write(FILES.layer, 'mine', { ifVersion: await version('old') }).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(FileChangedError)
    expect((refused as FileChangedError).actual).toBe(await version('theirs'))
    expect(bench.get(FILES.layer)).toBe('theirs')
    expect(bench.paths()).toEqual([FILES.layer])
  })

  it('refuses an expected file that is missing, and creates nothing', async () => {
    const refused = await folder.write(FILES.layer, 'mine', { ifVersion: await version('old') }).catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(FileChangedError)
    expect((refused as FileChangedError).actual).toBeNull()
    expect(bench.paths()).toEqual([])
  })

  it('takes null as "only when the file does not exist"', async () => {
    await folder.write(FILES.layer, 'first', { ifVersion: null })
    const actual = await version('first')
    await expect(folder.write(FILES.layer, 'second', { ifVersion: null })).rejects.toMatchObject({ name: 'FileChangedError', actual })
    expect(bench.get(FILES.layer)).toBe('first')
    bench.put(FILES.layer, '')
    await expect(folder.write(FILES.layer, 'third', { ifVersion: null })).rejects.toBeInstanceOf(FileChangedError)
    expect(bench.get(FILES.layer)).toBe('')
  })

  it('writes without a check when no version is named', async () => {
    bench.put(FILES.layer, 'theirs')
    await folder.write(FILES.layer, 'mine')
    expect(bench.get(FILES.layer)).toBe('mine')
    expect(bench.paths()).toEqual([FILES.layer])
  })

  it.each([
    ['a version', 'base'],
    ['null', undefined],
  ])('lets exactly one of two writes through that start together with %s', async (_label, base) => {
    if (base !== undefined) bench.put(FILES.layer, base)
    const ifVersion = base === undefined ? null : await version(base)
    const done = await Promise.allSettled(['one', 'two'].map((text) => folder.write(FILES.layer, text, { ifVersion })))
    expect(done.map((d) => d.status).sort()).toEqual(['fulfilled', 'rejected'])
    const winner = done.findIndex((d) => d.status === 'fulfilled')
    expect(bench.get(FILES.layer)).toBe(['one', 'two'][winner])
    expect((done[1 - winner] as PromiseRejectedResult).reason).toMatchObject({ name: 'FileChangedError', actual: await version(['one', 'two'][winner]!) })
  })

  it('never writes the board with a check', async () => {
    bench.put(FILES.board, 'agent')
    await expect(folder.write(FILES.board, 'mine', { ifVersion: await version('agent') })).rejects.toMatchObject({ name: 'StorageError' })
    await expect(folder.write(FILES.board, 'mine', { ifVersion: null })).rejects.toMatchObject({ name: 'StorageError' })
    expect(bench.get(FILES.board)).toBe('agent')
  })

  it('parks a layer, reads it back and removes it, for a board ID of 64 characters', async () => {
    const name = parkedFile('a'.repeat(64))
    const { version: parked } = await folder.write(name, 'notes', { ifVersion: null })
    expect(await folder.read(name)).toMatchObject({ text: 'notes', version: parked })
    expect(bench.paths()).toEqual(['kept/.gitignore', name])
    await folder.remove(name, { ifVersion: parked })
    expect(await folder.read(name)).toBeUndefined()
    expect(bench.paths()).toEqual(['kept/.gitignore'])
  })

  it('refuses to replace another parked layer, and to remove one that changed', async () => {
    const name = parkedFile('shop')
    await folder.write(name, 'theirs')
    await expect(folder.write(name, 'mine', { ifVersion: null })).rejects.toBeInstanceOf(FileChangedError)
    const actual = await version('theirs')
    await expect(folder.remove(name, { ifVersion: await version('old') })).rejects.toMatchObject({ name: 'FileChangedError', actual })
    expect(bench.get(name)).toBe('theirs')
  })

  it('removes nothing, without an error, when the parked layer is missing', async () => {
    await folder.remove(parkedFile('shop'), { ifVersion: await version('x') })
    expect(bench.paths()).toEqual([])
  })

  it('removes parked layers only', async () => {
    const copy = await copyOf('copy')
    await folder.write(copy, 'copy')
    await folder.write(FILES.layer, 'layer')
    for (const [name, text] of [
      [copy, 'copy'],
      [FILES.layer, 'layer'],
      ['kept/.gitignore', '*\n'],
      ['../layer.json', 'layer'],
    ] as const) {
      await expect(folder.remove(name as string as ParkedFile, { ifVersion: await version(text) })).rejects.toThrow(/refused/)
    }
    expect(bench.paths()).toEqual(['kept/.gitignore', copy, FILES.layer])
  })

  it('makes the kept folder ignore itself with its first file', async () => {
    await folder.write(FILES.layer, 'layer')
    expect(bench.paths()).toEqual([FILES.layer])
    await folder.write(parkedFile('shop'), 'notes')
    expect(bench.get('kept/.gitignore')).toBe('*\n')
  })

  it('completes an ignore file that is missing or empty, and leaves any other one alone', async () => {
    bench.put('kept/.gitignore', '')
    await folder.write(parkedFile('shop'), 'one')
    expect(bench.get('kept/.gitignore')).toBe('*\n')
    bench.put('kept/.gitignore', '# mine\n')
    await folder.write(parkedFile('shop'), 'two')
    expect(bench.get('kept/.gitignore')).toBe('# mine\n')
  })

  it('writes a kept copy once', async () => {
    const name = await copyOf('copy')
    const first = await folder.write(name, 'copy')
    const before = await folder.stat(name)
    bench.put('kept/.gitignore', '')
    // The same content again succeeds and writes nothing, not even the ignore file.
    expect(await folder.write(name, 'copy', { ifVersion: null })).toEqual(first)
    expect(await folder.stat(name)).toEqual(before)
    expect(bench.get('kept/.gitignore')).toBe('')
  })

  it('refuses a second, different copy under one name', async () => {
    const name = await copyOf('copy')
    await folder.write(name, 'copy')
    await expect(folder.write(name, 'other')).rejects.toMatchObject({ name: 'StorageError' })
    await expect(folder.write(name, 'other', { ifVersion: await version('copy') })).rejects.toMatchObject({ name: 'StorageError' })
    expect(bench.get(name)).toBe('copy')
    // A file that somebody changed on disk is not replaced either.
    bench.put(name, 'changed by hand')
    await expect(folder.write(name, 'copy')).rejects.toMatchObject({ name: 'StorageError' })
    expect(bench.get(name)).toBe('changed by hand')
  })

  it('refuses a copy whose name is not the start of the hash of its text', async () => {
    await expect(folder.write(await copyOf('other'), 'copy')).rejects.toMatchObject({ name: 'StorageError' })
    expect(bench.paths()).toEqual([])
  })

  it('completes an empty copy that a crash left behind', async () => {
    const name = await copyOf('copy')
    bench.put(name, '')
    await folder.write(name, 'copy', { ifVersion: null })
    expect(bench.get(name)).toBe('copy')
  })
})

describe('a version', () => {
  it('is the version of the same bytes in every folder, at every length around a block of the hash', async () => {
    const lengths = [0, 1, 55, 56, 63, 64, 65, 119, 120, 200_000]
    const texts = lengths.flatMap((length) => ['a'.repeat(length), 'a\u00e9\u4e2d'.repeat(length).slice(0, length)])
    for (const [, make] of benches) {
      const { folder } = await make()
      for (const text of texts) expect((await folder.write(FILES.layer, text)).version).toBe(await version(text))
    }
  })
})
