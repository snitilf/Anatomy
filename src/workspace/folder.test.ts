import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  browserFolderAccess,
  copyFile,
  detectFolderAccess,
  FileChangedError,
  FILES,
  filePath,
  parkedFile,
  versionOf,
  type CopyFile,
  type DirectoryHandle,
  type FileName,
  type Folder,
  type ParkedFile,
} from './folder'
import { createMemoryFolder, type MemoryFile } from './memoryFolder'
import { createSaveLog, folderKey } from './saveLog'
import { MAX_READ_BYTES } from './kept'
import { emptyLayer } from '../layer/model'
import { TEST_FOLDER_KEY, testFolderAccess } from './testFolder'

// The folder layer writes inside `.anatomy` and in two folders below it, `guide` and `kept`, and nowhere else.

/** What a directory in memory does during a write. `fail` is the step that throws, `abortFails` makes `abort` throw too, and `onWrite` runs while the text goes into the swap file. */
interface Disk {
  fail?: 'create' | 'write' | 'close' | undefined
  abortFails?: boolean
  onWrite?: (() => void) | undefined
  aborted: number
  /** Swap files that were neither closed nor aborted. */
  swaps: number
}

/** A directory in memory with the parts of the File System Access API that folder.ts uses. */
class FakeDir implements DirectoryHandle {
  readonly kind = 'directory'
  readonly dirs = new Map<string, FakeDir>()
  readonly files = new Map<string, string | Uint8Array<ArrayBuffer>>()
  readonly name: string
  readonly disk: Disk
  /** When each file was last written, in milliseconds. A file that is not here was written at 1. */
  readonly times = new Map<string, number>()
  /** Files whose content cannot be read. */
  readonly broken = new Set<string>()
  /** Files that report a size and count reads of their content, instead of holding text. */
  readonly huge = new Map<string, { size: number; text: ReturnType<typeof vi.fn> }>()
  constructor(name: string, disk: Disk = { aborted: 0, swaps: 0 }) {
    this.name = name
    this.disk = disk
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }) {
    if (name.includes('/') || name === '..' || name === '.') throw new TypeError(`Bad name ${name}`)
    let dir = this.dirs.get(name)
    if (!dir) {
      if (!options?.create) throw new DOMException('Missing', 'NotFoundError')
      dir = new FakeDir(name, this.disk)
      this.dirs.set(name, dir)
    }
    return dir
  }
  async getFileHandle(name: string, options?: { create?: boolean }) {
    if (name.includes('/') || name === '..' || name === '.') throw new TypeError(`Bad name ${name}`)
    if (!this.files.has(name)) {
      if (!options?.create) throw new DOMException('Missing', 'NotFoundError')
      this.files.set(name, '')
    }
    return {
      getFile: async () => {
        if (this.broken.has(name)) throw new DOMException('Unreadable', 'NotReadableError')
        const huge = this.huge.get(name)
        if (huge)
          return Object.defineProperties(new File([], name, { lastModified: 1 }), {
            size: { value: huge.size },
            text: { value: huge.text },
            arrayBuffer: { value: huge.text },
          })
        const content = this.files.get(name)
        if (content === undefined) throw new DOMException('Missing', 'NotFoundError')
        return new File([content], name, { lastModified: this.times.get(name) ?? 1 })
      },
      createWritable: async () => {
        const { disk } = this
        if (disk.fail === 'create') throw new DOMException('Disk', 'NoModificationAllowedError')
        let text = ''
        disk.swaps++
        return {
          write: async (data: string) => {
            if (disk.fail === 'write') throw new DOMException('Full', 'QuotaExceededError')
            disk.onWrite?.()
            text += data
          },
          close: async () => {
            if (disk.fail === 'close') throw new DOMException('Disk', 'InvalidStateError')
            disk.swaps--
            this.files.set(name, text)
          },
          abort: async () => {
            disk.aborted++
            disk.swaps--
            if (disk.abortFails) throw new DOMException('Gone', 'InvalidStateError')
          },
        }
      },
    }
  }
  async removeEntry(name: string) {
    this.times.delete(name)
    if (!this.files.delete(name)) throw new DOMException('Missing', 'NotFoundError')
  }
  async *keys() {
    yield* [...this.dirs.keys(), ...this.files.keys()]
  }
  async queryPermission() {
    return 'granted' as const
  }
  async requestPermission() {
    return 'granted' as const
  }
  /** Every file below this directory, as paths. */
  paths(prefix = ''): string[] {
    return [...[...this.files.keys()].map((f) => `${prefix}${f}`), ...[...this.dirs].flatMap(([n, d]) => d.paths(`${prefix}${n}/`))].sort()
  }
}

async function browserFolder(): Promise<{ folder: Folder; root: FakeDir }> {
  const root = new FakeDir('shop')
  const win = { showDirectoryPicker: async () => root }
  const folder = await browserFolderAccess(win).pick()
  return { folder: folder!, root }
}

/**
 * A stand-in for `navigator.locks`: one turn at a time for each name, in the order of the requests. A signal ends a wait, and
 * no longer ends a turn that has started. `hold` takes a name until the function it returns is called.
 */
function fakeLocks() {
  const names: string[] = []
  const turns = new Map<string, Promise<unknown>>()
  const request = <T>(name: string, options: { signal?: AbortSignal }, work: () => Promise<T>): Promise<T> => {
    names.push(name)
    const { signal } = options
    const wait = new Promise<void>((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason as Error))
      void (turns.get(name) ?? Promise.resolve()).then(() => resolve())
    })
    const done = wait.then(work)
    turns.set(
      name,
      Promise.allSettled([turns.get(name), done]).then(() => undefined),
    )
    return done
  }
  const hold = (name: string) => {
    let release = () => {}
    void request(name, {}, () => new Promise<void>((resolve) => (release = resolve)))
    return () => release()
  }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } })
  return { names, hold }
}
const noLocks = () => Reflect.deleteProperty(navigator, 'locks')

// Names inside .anatomy that are still not Anatomy's: the guide folder itself, unknown files, names an object already
// has, and topic names that are not lowercase words.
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

describe('the browser folder', () => {
  it('writes a topic into .anatomy/guide and reads it back', async () => {
    const { folder, root } = await browserFolder()
    await folder.write('guide/ask.md', 'Ask first.')
    await folder.write('README.md', 'Core.')
    expect(root.paths()).toEqual(['.anatomy/README.md', '.anatomy/guide/ask.md'])
    expect((await folder.read('guide/ask.md'))?.text).toBe('Ask first.')
    expect(await folder.stat('guide/honesty.md')).toBeUndefined()
  })

  it.each(outside)('refuses to write "%s" and writes nothing', async (name) => {
    const { folder, root } = await browserFolder()
    await expect(folder.write(name as FileName, 'x')).rejects.toThrow()
    expect(root.paths()).toEqual([])
  })
})

describe('the key of a picked folder', () => {
  /** A browser that keeps one ID for each handle, as the store does for one entry on disk. */
  const keeper = () => {
    const ids = new Map<DirectoryHandle, string>()
    return vi.fn(async (handle: DirectoryHandle) => {
      if (!ids.has(handle)) ids.set(handle, String(ids.size + 1).padStart(32, '0'))
      return ids.get(handle)!
    })
  }
  const pickOf = (root: FakeDir, idOf: (handle: DirectoryHandle) => Promise<string>) =>
    browserFolderAccess({ showDirectoryPicker: async () => root }, { idOf }).pick()

  it('is the ID that the browser keeps with the handle', async () => {
    const root = new FakeDir('shop')
    const idOf = keeper()
    const folder = (await pickOf(root, idOf))!
    expect(folder.key).toBe(`picked:${'1'.padStart(32, '0')}`)
    expect(idOf).toHaveBeenCalledWith(root)
    expect((await pickOf(root, idOf))!.key).toBe(folder.key)
  })

  it('is another one for another folder of the same name, so a save in one never explains a version of the other', async () => {
    const idOf = keeper()
    const [one, two] = [(await pickOf(new FakeDir('shop'), idOf))!, (await pickOf(new FakeDir('shop'), idOf))!]
    expect(one.key).not.toBe(two.key)
    const log = createSaveLog()
    const [from, to] = [await versionOf(bytesOf('older')), await versionOf(bytesOf('newer'))]
    const [placeOfOne, placeOfTwo] = [log.place(folderKey(one)), log.place(folderKey(two))]
    log.announce(folderKey(one), from, to)
    expect(log.explains(folderKey(one), placeOfOne, from, to)).toBe(true)
    expect(log.explains(folderKey(two), placeOfTwo, from, to)).toBe(false)
  })

  it('is one of this page alone when the browser cannot keep an ID, and never the name of the folder', async () => {
    const root = new FakeDir('shop')
    const fails = vi.fn(async (): Promise<string> => Promise.reject(new Error('no storage')))
    const [one, two] = [(await pickOf(root, fails))!, (await pickOf(root, fails))!]
    expect(one.key).toMatch(/^picked:[0-9a-f]{32}$/)
    expect(two.key).toMatch(/^picked:[0-9a-f]{32}$/)
    expect(one.key).not.toBe(two.key)
  })
})

describe('reading a file that is too large', () => {
  const never = () =>
    vi.fn(async () => {
      throw new Error('The content must not be read.')
    })
  const bigFile = async (name: FileName, size: number) => {
    const { folder, root } = await browserFolder()
    await folder.write(name, 'x')
    const text = never()
    const dir = root.dirs.get('.anatomy')!
    ;(name.includes('/') ? dir.dirs.get('guide')! : dir).huge.set(name.replace('guide/', ''), { size, text })
    return { folder, text }
  }

  it.each([
    [FILES.board, 1_000_001],
    [FILES.board, 300_000_000],
    [FILES.layer, 300_000_000],
    [FILES.readme, 2_000_001],
    ['guide/ask.md', 2_000_001],
    [FILES.script, 2_000_001],
    [FILES.schema, 2_000_001],
  ] as const)('does not read %s of %i bytes', async (name, size) => {
    const { folder, text } = await bigFile(name, size)
    await expect(folder.read(name)).rejects.toMatchObject({ name: 'FileTooLargeError', file: name, size })
    expect(text).not.toHaveBeenCalled()
    expect(await folder.stat(name)).toMatchObject({ size })
  })

  it('says how large the board is and what the limit is, as the board check does', async () => {
    const { folder } = await bigFile(FILES.board, 1_234_567)
    await expect(folder.read(FILES.board)).rejects.toThrow('The file is 1,234,567 bytes. The limit is 1,000,000 bytes.')
  })

  it('reads a board at its limit and a layer larger than a board', async () => {
    const { folder, root } = await browserFolder()
    root.dirs.set('.anatomy', new FakeDir('.anatomy'))
    const dir = root.dirs.get('.anatomy')!
    dir.files.set(FILES.board, 'b'.repeat(1_000_000))
    dir.files.set(FILES.layer, 'l'.repeat(3_000_000))
    expect((await folder.read(FILES.board))?.text.length).toBe(1_000_000)
    expect((await folder.read(FILES.layer))?.text.length).toBe(3_000_000)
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
    const folders = [(await browserFolder()).folder, createMemoryFolder('shop'), (await testFolderAccess()!.pick())!]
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
    const folder = (await testFolderAccess()!.pick())!
    await folder.write('guide/ask.md', 'Ask first.')
    expect(Object.keys((JSON.parse(localStorage.getItem(TEST_FOLDER_KEY)!) as { files: object }).files)).toEqual(['guide/ask.md'])
  })

  it.each(outside)('refuses to write "%s"', async (name) => {
    const folder = (await testFolderAccess()!.pick())!
    await expect(folder.write(name as FileName, 'x')).rejects.toThrow()
    expect((JSON.parse(localStorage.getItem(TEST_FOLDER_KEY)!) as { files: object }).files).toEqual({})
  })
})

describe('detectFolderAccess', () => {
  const ask = async () => undefined
  const pickerWindow = { showDirectoryPicker: () => Promise.reject(new DOMException('x', 'AbortError')) }
  const bare = {}
  const withToken = () => {
    const doc = document.implementation.createHTMLDocument('x')
    doc.head.innerHTML = '<meta name="anatomy-bridge" content="abc">'
    return doc
  }
  const without = () => document.implementation.createHTMLDocument('x')

  it('uses the picker when the browser has one, even when the page has a bridge', async () => {
    const access = detectFolderAccess(ask, pickerWindow, withToken())
    expect(await access?.pick()).toBeUndefined()
    expect(access).toBeDefined()
  })

  it('uses the bridge when there is no picker and the page has the token', async () => {
    const asked = vi.fn(async () => undefined)
    const access = detectFolderAccess(asked, bare, withToken())
    await access?.pick()
    expect(asked).toHaveBeenCalledOnce()
  })

  it('opens a folder that the command named, through the bridge, where there is a picker and where there is none', () => {
    expect(detectFolderAccess(ask, pickerWindow, withToken())?.launched).toBeTypeOf('function')
    expect(detectFolderAccess(ask, bare, withToken())?.launched).toBeTypeOf('function')
    // The hosted copy has no bridge, so it has no folder that a command could name.
    expect(detectFolderAccess(ask, pickerWindow, without())?.launched).toBeUndefined()
  })

  it('pings the server of a page with a token, and nothing without one', () => {
    vi.useFakeTimers()
    const fetcher = vi.fn(async (_path: unknown, _init?: unknown) => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetcher)
    try {
      detectFolderAccess(ask, pickerWindow, without())
      detectFolderAccess(ask, bare, without())
      vi.advanceTimersByTime(120_000)
      expect(fetcher).not.toHaveBeenCalled()
      detectFolderAccess(ask, pickerWindow, withToken())
      vi.advanceTimersByTime(30_000)
      expect(fetcher.mock.calls.map(([path]) => path)).toEqual(['/__anatomy/bridge'])
    } finally {
      vi.clearAllTimers()
      vi.useRealTimers()
      vi.unstubAllGlobals()
    }
  })

  it('has no folder access with neither', () => {
    expect(detectFolderAccess(ask, bare, without())).toBeUndefined()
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
    'the browser folder',
    async () => {
      fakeLocks()
      const { folder, root } = await browserFolder()
      const at = (name: string, create: boolean) => {
        const parts = ['.anatomy', ...name.split('/')]
        const file = parts.pop()!
        let dir: FakeDir | undefined = root
        for (const part of parts) {
          if (create && !dir!.dirs.has(part)) dir!.dirs.set(part, new FakeDir(part, dir!.disk))
          dir = dir?.dirs.get(part)
        }
        return { dir, file }
      }
      return {
        folder,
        put: (name, text, time = 1) => {
          const { dir, file } = at(name, true)
          dir!.files.set(file, text)
          dir!.times.set(file, time)
        },
        get: (name) => {
          const { dir, file } = at(name, false)
          return dir?.files.get(file) as string | undefined
        },
        paths: () => root.paths().map((path) => path.replace('.anatomy/', '')),
      }
    },
  ],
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
      const folder = (await testFolderAccess()!.pick())!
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
/** A layer of the board `shop` as Anatomy writes it, with notes of these IDs. */
const layerOf = (...ids: string[]) => JSON.stringify({ ...emptyLayer('shop'), notes: ids.map((id) => ({ id })) })

describe.each(benches)('versions in %s', (_, make) => {
  let bench: Bench
  let folder: Folder
  beforeEach(async () => {
    bench = await make()
    folder = bench.folder
  })
  afterEach(noLocks)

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

  it('refuses the copy after 200, writes the same copy again, and still parks', async () => {
    for (let i = 0; i < 199; i++) bench.put(`kept/copy.${i.toString(16).padStart(16, '0')}.json`, String(i))
    const last = await copyOf('last')
    await folder.write(last, 'last')
    const before = bench.paths()
    expect(before.filter((path) => path.startsWith('kept/copy.'))).toHaveLength(200)
    await expect(folder.write(await copyOf('one more'), 'one more')).rejects.toMatchObject({ name: 'StorageError' })
    expect(bench.paths()).toEqual(before)
    await folder.write(last, 'last')
    await folder.write(parkedFile('shop'), 'notes', { ifVersion: null })
    expect(bench.get(parkedFile('shop'))).toBe('notes')
  })

  describe('with 200 copies of layers', () => {
    const layer = layerOf
    const nameAt = (i: number) => `kept/copy.${i.toString(16).padStart(16, '0')}.json`
    const kept = () => bench.paths().filter((path) => path.startsWith('kept/copy.'))

    it('makes room for one more by removing the oldest copy whose items newer copies hold, and nothing else', async () => {
      // The copy that is kept first holds a note that no other copy holds, so the second one is the oldest that can go.
      bench.put(nameAt(0), layer('note-a', 'note-only'), 1000)
      for (let i = 1; i < 200; i++) bench.put(nameAt(i), layer('note-a'), 1000 + i)
      bench.put(parkedFile('shop'), layer('note-parked'), 1)
      bench.put('kept/notes.txt', 'mine', 1)
      const next = layer('note-a', 'note-new')
      await folder.write(await copyOf(next), next)
      expect(bench.get(await copyOf(next))).toBe(next)
      expect(kept()).toHaveLength(200)
      expect(bench.get(nameAt(1))).toBeUndefined()
      expect(bench.get(nameAt(0))).toBe(layer('note-a', 'note-only'))
      expect(bench.get(nameAt(2))).toBe(layer('note-a'))
      expect(bench.get(parkedFile('shop'))).toBe(layer('note-parked'))
    })

    it('removes the copy that was kept first, whatever its name', async () => {
      for (let i = 0; i < 200; i++) bench.put(nameAt(i), layer('note-a'), 2000 - i)
      const next = layer('note-a', 'note-new')
      await folder.write(await copyOf(next), next)
      expect(kept()).toHaveLength(200)
      expect(bench.get(nameAt(199))).toBeUndefined()
      expect(bench.get(nameAt(0))).toBe(layer('note-a'))
    })

    it('removes no copy and refuses one more when each copy holds an item that no newer one holds', async () => {
      for (let i = 0; i < 200; i++) bench.put(nameAt(i), layer(`note-${i}`), 1000 + i)
      const before = bench.paths()
      await expect(folder.write(await copyOf('one more'), 'one more')).rejects.toMatchObject({ name: 'StorageError' })
      expect(bench.paths()).toEqual(before)
    })
  })

  it('does not count parked layers as copies', async () => {
    for (let i = 0; i < 200; i++) bench.put(`kept/parked.board-${i}.json`, String(i))
    const name = await copyOf('copy')
    await folder.write(name, 'copy')
    expect(bench.get(name)).toBe('copy')
  })
})

// The end-to-end test folder keeps its files in localStorage, which holds no file this large.
describe.each(benches.filter(([where]) => where !== 'the end-to-end test folder'))('a full kept folder in %s', (_, make) => {
  let bench: Bench
  beforeEach(async () => {
    bench = await make()
  })
  afterEach(noLocks)

  it('keeps the oldest copy when it is too large to read, because it may hold anything', async () => {
    const layer = layerOf
    const nameAt = (i: number) => `kept/copy.${i.toString(16).padStart(16, '0')}.json`
    const large = `${layer('note-a')}${' '.repeat(MAX_READ_BYTES)}`
    bench.put(nameAt(0), large, 1000)
    for (let i = 1; i < 200; i++) bench.put(nameAt(i), layer('note-a'), 1000 + i)
    const next = layer('note-a', 'note-new')
    await bench.folder.write(await copyOf(next), next)
    expect(bench.paths().filter((path) => path.startsWith('kept/copy.'))).toHaveLength(200)
    expect(bench.get(nameAt(0))).toBe(large)
    expect(bench.get(nameAt(1))).toBeUndefined()
  })
})

describe('a full kept folder of the browser', () => {
  afterEach(noLocks)
  const nameAt = (i: number) => `copy.${i.toString(16).padStart(16, '0')}.json`
  /** A browser folder whose kept folder holds `count` copies of one layer, kept at 1000, 1001 and on. */
  const full = async (count: number) => {
    fakeLocks()
    const { folder, root } = await browserFolder()
    const kept = new FakeDir('kept')
    root.dirs.set('.anatomy', new FakeDir('.anatomy'))
    root.dirs.get('.anatomy')!.dirs.set('kept', kept)
    for (let i = 0; i < count; i++) {
      kept.files.set(nameAt(i), layerOf('note-a'))
      kept.times.set(nameAt(i), 1000 + i)
    }
    return { folder, kept }
  }

  it('makes room when a copy cannot be read, and keeps that copy', async () => {
    const { folder, kept } = await full(200)
    kept.broken.add(nameAt(0))
    const next = layerOf('note-a', 'note-new')
    await folder.write(await copyOf(next), next)
    expect(kept.files.has(nameAt(0))).toBe(true)
    expect(kept.files.has(nameAt(1))).toBe(false)
    expect([...kept.files.keys()].filter((name) => name.startsWith('copy.'))).toHaveLength(200)
  })

  it('does not count a folder that has the name of a copy, so one more fits without removing any', async () => {
    const { folder, kept } = await full(199)
    kept.dirs.set('copy.ffffffffffffffff.json', new FakeDir('copy.ffffffffffffffff.json'))
    const next = layerOf('note-a', 'note-new')
    await folder.write(await copyOf(next), next)
    expect([...kept.files.keys()].filter((name) => name.startsWith('copy.'))).toHaveLength(200)
    expect(kept.files.has(nameAt(0))).toBe(true)
  })
})

describe('a full kept folder of a stand-in folder', () => {
  it('removes no copy for a write that it refuses', async () => {
    const files = new Map<string, MemoryFile>(
      Array.from({ length: 200 }, (_, i) => [`kept/copy.${i.toString(16).padStart(16, '0')}.json`, { text: layerOf('note-a'), lastModified: 1 + i }]),
    )
    const folder = createMemoryFolder('shop', files)
    const next = layerOf('note-a', 'note-new')
    await expect(folder.write('kept/copy.ffffffffffffffff.json', next)).rejects.toThrow()
    expect([...files.keys()].filter((name) => name.startsWith('kept/copy.'))).toHaveLength(200)
  })
})

describe('the browser folder on a disk that fails', () => {
  let locks: ReturnType<typeof fakeLocks>
  beforeEach(() => {
    locks = fakeLocks()
  })
  afterEach(() => {
    noLocks()
    vi.restoreAllMocks()
  })

  const holding = async (text?: string) => {
    const { folder, root } = await browserFolder()
    if (text !== undefined) await folder.write(FILES.layer, text)
    return { folder, root, disk: root.disk, now: () => root.dirs.get('.anatomy')?.files.get(FILES.layer) }
  }

  it.each(['write', 'close'] as const)('aborts a write that fails at "%s", and leaves the file and no swap file', async (fail) => {
    const { folder, disk, now } = await holding('base')
    disk.fail = fail
    for (const options of [{}, { ifVersion: await version('base') }]) {
      disk.aborted = 0
      await expect(folder.write(FILES.layer, 'mine', options)).rejects.toMatchObject({ name: 'StorageError', kind: 'folder' })
      expect(disk.aborted).toBe(1)
      expect(disk.swaps).toBe(0)
      expect(now()).toBe('base')
    }
  })

  it.each(['create', 'write', 'close'] as const)(
    'leaves no empty file after a first checked write that fails at "%s", so the same write works later',
    async (fail) => {
      const { folder, disk, now } = await holding()
      disk.fail = fail
      await expect(folder.write(FILES.layer, 'mine', { ifVersion: null })).rejects.toMatchObject({ kind: 'folder' })
      expect(now()).toBeUndefined()
      disk.fail = undefined
      await folder.write(FILES.layer, 'mine', { ifVersion: null })
      expect(now()).toBe('mine')
    },
  )

  it('refuses a write when another program changed the file before its turn', async () => {
    const { folder, root, now } = await holding('base')
    const pending = folder.write(FILES.layer, 'mine', { ifVersion: await version('base') })
    root.dirs.get('.anatomy')!.files.set(FILES.layer, 'theirs')
    await expect(pending).rejects.toBeInstanceOf(FileChangedError)
    expect(now()).toBe('theirs')
  })

  it('aborts when the file changes while the new text is written', async () => {
    for (const base of ['base', undefined]) {
      const actual = await version('theirs')
      const { folder, root, disk, now } = await holding(base)
      disk.onWrite = () => void root.dirs.get('.anatomy')!.files.set(FILES.layer, 'theirs')
      const refused = folder.write(FILES.layer, 'mine', { ifVersion: base === undefined ? null : await version(base) })
      await expect(refused).rejects.toMatchObject({ name: 'FileChangedError', actual })
      expect(now()).toBe('theirs')
      expect(disk.swaps).toBe(0)
    }
  })

  it('takes a version from bytes that are not text', async () => {
    const { folder, root, now } = await holding('x')
    const broken = new Uint8Array([0x7b, 0xff, 0x7d])
    root.dirs.get('.anatomy')!.files.set(FILES.layer, broken)
    const read = await folder.read(FILES.layer)
    expect(read?.version).toBe(await versionOf(broken))
    await expect(folder.write(FILES.layer, 'mine', { ifVersion: await version(read!.text) })).rejects.toBeInstanceOf(FileChangedError)
    expect(now()).toBe(broken)
    await folder.write(FILES.layer, 'mine', { ifVersion: read!.version })
    expect(now()).toBe('mine')
  })

  it('never takes a folder it may not read for a missing file', async () => {
    const { folder, root, now } = await holding('base')
    const anatomy = root.dirs.get('.anatomy')!
    const spy = vi.spyOn(anatomy, 'getFileHandle').mockRejectedValue(new DOMException('No', 'NotAllowedError'))
    await expect(folder.write(FILES.layer, 'mine', { ifVersion: null })).rejects.toMatchObject({ kind: 'folder' })
    spy.mockRestore()
    expect(now()).toBe('base')
  })

  it('takes the layer lock for a check, a kept file and a removal, and not for any other write', async () => {
    const { folder } = await holding('base')
    await folder.write(FILES.readme, 'readme')
    expect(locks.names).toEqual([])
    await folder.write(FILES.layer, 'mine', { ifVersion: await version('base') })
    const parked = await folder.write(parkedFile('shop'), 'notes')
    await folder.remove(parkedFile('shop'), { ifVersion: parked.version })
    expect(locks.names).toEqual(Array(3).fill('anatomy:layer-write:shop'))
  })

  it('waits at most 10 seconds for its turn, and a write that gave up can be tried again', async () => {
    const { folder, now } = await holding('base')
    const clock = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(clock.signal)
    const release = locks.hold('anatomy:layer-write:shop')
    const base = await version('base')
    const refused = folder.write(FILES.layer, 'mine', { ifVersion: base }).catch((error: unknown) => error)
    await vi.waitFor(() => expect(timeout).toHaveBeenCalledWith(10_000))
    clock.abort(new DOMException('Too long', 'TimeoutError'))
    expect(await refused).toMatchObject({ name: 'StorageError', kind: 'folder', cause: { name: 'TimeoutError' } })
    expect(now()).toBe('base')
    release()
    await folder.write(FILES.layer, 'mine', { ifVersion: base })
    expect(now()).toBe('mine')
  })

  it('gives up a removal that waits too long, and keeps the parked layer', async () => {
    const { folder, root } = await holding()
    const parked = await folder.write(parkedFile('shop'), 'notes')
    const clock = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(clock.signal)
    locks.hold('anatomy:layer-write:shop')
    const refused = folder.remove(parkedFile('shop'), { ifVersion: parked.version }).catch((error: unknown) => error)
    clock.abort(new DOMException('Too long', 'TimeoutError'))
    expect(await refused).toMatchObject({ name: 'StorageError', kind: 'folder' })
    expect(root.paths()).toContain('.anatomy/kept/parked.shop.json')
  })

  it('never cuts off a write whose turn has started', async () => {
    const { folder, disk, now } = await holding('base')
    const clock = new AbortController()
    vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(clock.signal)
    disk.onWrite = () => clock.abort(new DOMException('Too long', 'TimeoutError'))
    await folder.write(FILES.layer, 'mine', { ifVersion: await version('base') })
    expect(clock.signal.aborted).toBe(true)
    expect(now()).toBe('mine')
  })

  it('does not wait for a write in a folder with another name', async () => {
    const { folder, now } = await holding('base')
    locks.hold('anatomy:layer-write:other')
    await folder.write(FILES.layer, 'mine', { ifVersion: await version('base') })
    expect(now()).toBe('mine')
  })

  it('keeps the first error when the abort fails too', async () => {
    const { folder, disk, now } = await holding('base')
    disk.fail = 'write'
    disk.abortFails = true
    await expect(folder.write(FILES.layer, 'mine')).rejects.toMatchObject({ cause: { name: 'QuotaExceededError' } })
    expect(now()).toBe('base')
  })

  it('keeps a file that was empty before a write failed', async () => {
    const { folder, disk, now } = await holding('')
    disk.fail = 'write'
    await expect(folder.write(FILES.layer, 'mine', { ifVersion: await version('') })).rejects.toMatchObject({ kind: 'folder' })
    expect(now()).toBe('')
  })

  it('keeps what another program wrote into an empty copy while it was completed', async () => {
    const { folder, root, disk } = await holding()
    const name = await copyOf('copy')
    const { file } = filePath(name)
    const kept = await (await root.getDirectoryHandle('.anatomy', { create: true })).getDirectoryHandle('kept', { create: true })
    kept.files.set('.gitignore', '*\n')
    kept.files.set(file, '')
    disk.onWrite = () => void kept.files.set(file, 'theirs')
    await expect(folder.write(name, 'copy')).rejects.toThrow()
    expect(kept.files.get(file)).toBe('theirs')
    expect(disk.swaps).toBe(0)
  })

  it('parks without a check when no version is named, also when the file changes during the write', async () => {
    const { folder, root, disk } = await holding()
    const name = parkedFile('shop')
    await folder.write(name, 'old')
    const kept = root.dirs.get('.anatomy')!.dirs.get('kept')!
    disk.onWrite = () => void kept.files.set('parked.shop.json', 'theirs')
    await folder.write(name, 'mine')
    expect(kept.files.get('parked.shop.json')).toBe('mine')
  })

  it('removes nothing, without an error, when the parked layer goes away just before the removal', async () => {
    const { folder, root } = await holding()
    const parked = await folder.write(parkedFile('shop'), 'notes')
    const kept = root.dirs.get('.anatomy')!.dirs.get('kept')!
    const remove = vi.spyOn(kept, 'removeEntry').mockRejectedValue(new DOMException('Missing', 'NotFoundError'))
    await folder.remove(parkedFile('shop'), { ifVersion: parked.version })
    expect(remove).toHaveBeenCalledOnce()
    remove.mockRejectedValue(new DOMException('No', 'NotAllowedError'))
    await expect(folder.remove(parkedFile('shop'), { ifVersion: parked.version })).rejects.toMatchObject({ kind: 'folder' })
  })

  it('checks without a lock when the browser has none', async () => {
    noLocks()
    const { folder, now } = await holding('base')
    await expect(folder.write(FILES.layer, 'mine', { ifVersion: null })).rejects.toBeInstanceOf(FileChangedError)
    await folder.write(FILES.layer, 'mine', { ifVersion: await version('base') })
    expect(now()).toBe('mine')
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
    noLocks()
  })
})
