import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { request } from 'node:http'
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import * as fsPromises from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { copyStore } from './release/copies.mjs'
import { readState } from './release/lifecycle.mjs'

// Lets a test make one step of a copy fail or hang, to prove what is left on disk.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof fsPromises>()
  return { ...actual, open: vi.fn(actual.open), rename: vi.fn(actual.rename), unlink: vi.fn(actual.unlink) }
})

// The safety copies of the local server. Every home is a temporary folder. Nothing touches the real app data folder.

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'anatomy-copies-')))
let counter = 0
const fresh = (name = 'home') => join(scratch, `${name}-${counter++}`)
const running = new Set<ReturnType<typeof spawn>>()
afterEach(() => {
  vi.restoreAllMocks()
})
afterAll(() => {
  for (const child of running) child.kill('SIGKILL')
  rmSync(scratch, { recursive: true, force: true })
})

/** Mode bits and file owners mean nothing on Windows, where the profile folder of the user is the protection. */
const posix = process.platform !== 'win32'
const mode = (path: string) => statSync(path).mode & 0o777
const MINUTE = 60_000
const START = Date.UTC(2026, 10, 30, 9)
const BOARD = 'shop'
/** The version of a text, as the bridge names it. */
const versionOf = (text: string) => createHash('sha256').update(text).digest('hex')
const keyOf = (path: string) => createHash('sha256').update(path).digest('hex').slice(0, 16)

interface Work {
  notes?: unknown
  links?: unknown
  marks?: unknown
  proposals?: unknown
  reconnects?: unknown
  archive?: unknown
}

const withIds = (...ids: string[]) => ids.map((id) => ({ id, text: `text of ${id}` }))
const layer = (work: Work = {}, boardId: unknown = BOARD) =>
  `${JSON.stringify({ format: 'anatomy-layer', schemaVersion: 2, boardId, notes: [], links: [], marks: [], proposals: [], reconnects: [], archive: [], ...work }, null, 2)}\n`

/** A layer that a list offers. An empty one is never offered. */
const NOTED = layer({ notes: withIds('note-aaaaaa') })

function setup() {
  const home = fresh()
  const root = fresh('project')
  mkdirSync(root)
  const at = { now: START }
  const said: string[] = []
  const store = copyStore(home, { now: () => at.now, log: (text) => said.push(text) })
  const dir = join(home, 'copies', BOARD)
  const key = keyOf(root)
  const names = () => (existsSync(dir) ? readdirSync(dir).sort() : [])
  return {
    home,
    root,
    at,
    said,
    store,
    dir,
    key,
    names,
    latest: join(dir, `${key}.latest.json`),
    dated: () => names().filter((name) => name.startsWith(`${key}.`) && /^[0-9a-f]{16}\.\d{6}\./.test(name)),
    /** Also waits for the thinning, which no save waits for. */
    async keep(text: string | Buffer, folder = root, replaced?: string | null) {
      await store.keep(folder, Buffer.from(text), replaced)
      await store.read('nothing', '')
    },
    /** Every text of this folder's copies, oldest first and the latest last. */
    texts() {
      return [...this.dated().map((name) => join(dir, name)), this.latest].filter((path) => existsSync(path)).map((path) => readFileSync(path, 'utf8'))
    },
  }
}

describe('a copy of a layer', () => {
  it('is the same text, under the board ID and the start of the hash of the folder, with the folder beside it', async () => {
    const s = setup()
    const text = layer({ notes: withIds('note-aaaaaa') })
    await s.keep(text)
    expect(readFileSync(s.latest, 'utf8')).toBe(text)
    expect(s.names()).toEqual([`${s.key}.folder.json`, `${s.key}.latest.json`])
    expect(JSON.parse(readFileSync(join(s.dir, `${s.key}.folder.json`), 'utf8'))).toEqual({ path: s.root })
    expect(s.said).toEqual([])
  })

  it('is nothing that is in the project folder', async () => {
    const s = setup()
    await s.keep(layer())
    expect(readdirSync(s.root)).toEqual([])
  })

  it('keeps the bytes as they are, also when they are not text', async () => {
    const s = setup()
    const bytes = Buffer.concat([Buffer.from(layer().replace(/\}\n$/, ',"x":"')), Buffer.from([0xff, 0xfe]), Buffer.from('"}\n')])
    await s.keep(bytes)
    expect(readFileSync(s.latest).equals(bytes)).toBe(true)
  })

  it.runIf(posix)('is for this user only, also with a loose umask and loose folders and files', async () => {
    const s = setup()
    const before = process.umask(0)
    try {
      mkdirSync(s.dir, { recursive: true })
      writeFileSync(s.latest, layer({ notes: withIds('note-aaaaaa') }))
      expect(mode(s.latest)).toBe(0o666)
      await s.keep(layer())
      await s.keep(layer({ notes: withIds('note-bbbbbb') }))
    } finally {
      process.umask(before)
    }
    for (const folder of [s.home, join(s.home, 'copies'), s.dir]) expect(mode(folder), folder).toBe(0o700)
    expect(s.names()).toHaveLength(3)
    for (const name of s.names()) expect(mode(join(s.dir, name)), name).toBe(0o600)
    chmodSync(s.dir, 0o777)
    chmodSync(s.latest, 0o666)
    // The same text again writes nothing, and it still closes what is open.
    await s.keep(layer({ notes: withIds('note-bbbbbb') }))
    expect(mode(s.dir)).toBe(0o700)
    expect(mode(s.latest)).toBe(0o600)
  })

  it('needs a board ID that matches the rule, and makes no folder without one', async () => {
    const s = setup()
    const bad = [
      '',
      '..',
      '../x',
      'a/b',
      'a\\b',
      '/etc',
      'Shop',
      'a--b',
      '-a',
      'a-',
      'a b',
      'a\n',
      'a\0',
      '.',
      '__proto__',
      'constructor.',
      'a'.repeat(65),
      'é',
      1,
      null,
      true,
      ['shop'],
      { shop: 1 },
    ]
    for (const id of bad) await s.keep(layer({}, id))
    for (const text of ['', '{', 'null', '[]', '"shop"', '7', '{}', '['.repeat(200_000), '{"__proto__":{"boardId":"shop"}}', `[${layer()}]`]) await s.keep(text)
    expect(existsSync(join(s.home, 'copies'))).toBe(false)
    expect(s.said).toEqual([])
    const longest = 'a'.repeat(64)
    await s.keep(layer({}, longest))
    expect(readdirSync(join(s.home, 'copies'))).toEqual([longest])
  })

  it('never reads a board ID that the text inherits', async () => {
    const s = setup()
    await s.keep('{"__proto__":{"boardId":"shop","notes":[]},"constructor":{"boardId":"shop"}}')
    const proto = Object.prototype as Record<string, unknown>
    proto.boardId = BOARD
    try {
      await s.keep('{}')
    } finally {
      delete proto.boardId
    }
    expect(existsSync(join(s.home, 'copies'))).toBe(false)
  })

  it('is on the disk before it takes the place of the one before it', async () => {
    const s = setup()
    const steps: string[] = []
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    const rename = vi.mocked(fsPromises.rename).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      const handle = await open(...args)
      const sync = handle.sync.bind(handle)
      if (String(args[0]).includes('.latest.json.')) vi.spyOn(handle, 'sync').mockImplementation(async () => (await sync(), void steps.push('sync')))
      return handle
    })
    vi.mocked(fsPromises.rename).mockImplementation(async (from, to) => {
      if (String(to) === s.latest) steps.push('rename')
      return rename(from, to)
    })
    try {
      await s.keep(layer())
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
      vi.mocked(fsPromises.rename).mockImplementation(rename)
    }
    expect(steps).toEqual(['sync', 'rename'])
  })

  it.runIf(posix)('is in its folder on the disk too: the folder is synced after the rename', async () => {
    const s = setup()
    const steps: string[] = []
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    const rename = vi.mocked(fsPromises.rename).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      const handle = await open(...args)
      const sync = handle.sync.bind(handle)
      if (args[0] === s.dir) vi.spyOn(handle, 'sync').mockImplementation(async () => (await sync(), void steps.push('sync')))
      return handle
    })
    vi.mocked(fsPromises.rename).mockImplementation(async (from, to) => {
      if (String(to) === s.latest) steps.push('rename')
      return rename(from, to)
    })
    try {
      await s.keep(layer())
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
      vi.mocked(fsPromises.rename).mockImplementation(rename)
    }
    expect(steps).toEqual(['rename', 'sync'])
  })

  it('is made after the caller had time to answer', async () => {
    const s = setup()
    const parse = vi.spyOn(JSON, 'parse')
    const done = s.keep(layer())
    for (let n = 0; n < 100; n++) await Promise.resolve()
    expect(parse).not.toHaveBeenCalled()
    await done
    expect(parse).toHaveBeenCalled()
  })

  it('is one for each folder: a folder whose name ends with a space is another folder', async () => {
    const s = setup()
    await s.keep(layer({ notes: withIds('note-aaaaaa') }))
    await s.keep(layer({ notes: withIds('note-bbbbbb') }), `${s.root} `)
    expect(s.names()).toEqual([s.key, keyOf(`${s.root} `)].flatMap((key) => [`${key}.folder.json`, `${key}.latest.json`]).sort())
    expect(readFileSync(s.latest, 'utf8')).toContain('note-aaaaaa')
  })
})

describe('dated copies', () => {
  it('come at most once in 10 minutes, and hold the text that the save replaced', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    await s.keep(step(0))
    expect(s.dated()).toEqual([])
    s.at.now += 1000
    await s.keep(step(1))
    expect(s.texts()).toEqual([step(0), step(1)])
    s.at.now += 10 * MINUTE - 1
    await s.keep(step(2))
    expect(s.texts()).toEqual([step(0), step(2)])
    s.at.now += 1
    await s.keep(step(3))
    expect(s.texts()).toEqual([step(0), step(2), step(3)])
    s.at.now += 9 * MINUTE
    await s.keep(step(4))
    expect(s.texts()).toEqual([step(0), step(2), step(4)])
  })

  it('come at most twice for twenty saves that only change the words of an item, 5 seconds apart', async () => {
    const s = setup()
    const worded = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `words ${n}` }] })
    for (let n = 0; n < 20; n++) {
      await s.keep(worded(n))
      s.at.now += 5000
    }
    expect(s.dated().length).toBeLessThanOrEqual(2)
    expect(readFileSync(s.latest, 'utf8')).toBe(worded(19))
  })

  it('come at once when the save replaces a file that is not the last copy, and hold the last copy', async () => {
    const s = setup()
    const worded = (text: string) => layer({ notes: [{ id: 'note-aaaaaa', text }] })
    await s.keep(worded('first'))
    s.at.now += 1000
    await s.keep(worded('second'))
    // The first dated copy has no spacing to wait for.
    expect(s.dated()).toHaveLength(1)
    // Another program put the first text back, and the next save replaces it. The last copy is kept inside the spacing.
    s.at.now += 1000
    await s.keep(worded('the words that the user wrote for an hour'), s.root, versionOf(worded('first')))
    expect(s.texts()).toEqual([worded('first'), worded('second'), worded('the words that the user wrote for an hour')])
    // The file was the last copy: it waits for the spacing again.
    s.at.now += 1000
    await s.keep(worded('more words'), s.root, versionOf(worded('the words that the user wrote for an hour')))
    expect(s.texts()).toEqual([worded('first'), worded('second'), worded('more words')])
  })

  it('come at once when the save finds no file where the last copy was', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    await s.keep(step(0))
    s.at.now += 5000
    await s.keep(step(1))
    s.at.now += 5000
    await s.keep(step(2))
    // Words only, and inside the spacing: the copy of text 1 waits.
    expect(s.texts()).toEqual([step(0), step(2)])
    s.at.now += 1000
    await s.keep(step(3), s.root, null)
    expect(s.texts()).toEqual([step(0), step(2), step(3)])
  })

  it('keep the spacing after a restart of the server', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    await s.keep(step(0))
    s.at.now += 5000
    await s.keep(step(1))
    const again = copyStore(s.home, { now: () => s.at.now + 1000 })
    await again.keep(s.root, Buffer.from(step(2)))
    expect(s.texts()).toEqual([step(0), step(2)])
  })

  it('are 30 at most: the inner one whose neighbours are closest in time goes, and the oldest and the newest stay', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    for (let n = 0; n <= 31; n++) {
      await s.keep(step(n))
      s.at.now += (n === 16 ? 10 : n === 15 ? 11 : 20) * MINUTE
    }
    // Text 31 is the latest, so 0 to 30 were to keep: 31 of them. The neighbours of 16 are 21 minutes apart, the closest of all.
    expect(s.dated()).toHaveLength(30)
    expect(s.texts()).toEqual(
      Array.from({ length: 32 }, (_, n) => n)
        .filter((n) => n !== 16)
        .map(step),
    )
  })

  it('thin the older ones first when all are as close', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    for (let n = 0; n <= 33; n++) {
      await s.keep(step(n))
      s.at.now += 10 * MINUTE
    }
    expect(s.texts()).toEqual(
      Array.from({ length: 34 }, (_, n) => n)
        .filter((n) => ![1, 3, 5].includes(n))
        .map(step),
    )
  })

  it('have a number of 9 digits at most, so a planted name with more is none of them', async () => {
    const s = setup()
    await s.keep(NOTED)
    const many = layer({ notes: withIds(...Array.from({ length: 9 }, (_, n) => `note-aaaa${10 + n}`)) })
    for (const number of ['9'.repeat(15), '9'.repeat(10)]) writeFileSync(join(s.dir, `${s.key}.${number}.2026-11-30T08-00-00.000Z.json`), many, { mode: 0o600 })
    expect(await s.store.list(s.root, BOARD)).toMatchObject([{ items: 1 }])
  })

  it('are never removed for a copy that cannot be removed: a folder with the name of one', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    for (let n = 0; n <= 10; n++) {
      await s.keep(step(n))
      s.at.now += 10 * MINUTE
    }
    const folder = s.dated()[5]!
    rmSync(join(s.dir, folder))
    mkdirSync(join(s.dir, folder, 'full'), { recursive: true })
    for (let n = 11; n <= 80; n++) {
      await s.keep(step(n))
      s.at.now += 10 * MINUTE
    }
    expect(existsSync(join(s.dir, folder, 'full'))).toBe(true)
    expect(s.dated().length).toBeLessThanOrEqual(31)
  })

  it.each(['999999999999999', '1000000000', '999999999'])('are 30 at most, also beside a planted name with the number %s', async (number) => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    await s.keep(step(0))
    writeFileSync(join(s.dir, `${s.key}.${number}.2026-11-30T08-00-00.000Z.json`), NOTED, { mode: 0o600 })
    for (let n = 1; n <= 45; n++) {
      await s.keep(step(n))
      s.at.now += 10 * MINUTE
    }
    const written = s.texts().length
    expect(s.names().filter((name) => name !== `${s.key}.${number}.2026-11-30T08-00-00.000Z.json`).length).toBeLessThanOrEqual(32)
    expect(s.names().length).toBeGreaterThanOrEqual(31)
    expect(written).toBeGreaterThan(0)
    // The order is still the order of the saves.
    const copies = await s.store.list(s.root, BOARD)
    expect(copies).toHaveLength(5)
    expect(copies.map((copy) => copy.savedAt)).toEqual(
      copies
        .map((copy) => copy.savedAt)
        .sort()
        .toReversed(),
    )
    expect(await s.store.read(BOARD, copies[1]!.id)).toBe(step(44))
  })

  it('of one folder do not push out those of another, nor a file that is not a copy', async () => {
    const s = setup()
    const other = fresh('project')
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    await s.keep(step(100), other)
    s.at.now += MINUTE
    await s.keep(step(101), other)
    writeFileSync(join(s.dir, 'mine.txt'), 'mine')
    writeFileSync(join(s.dir, `${s.key}.000001.not-a-time.json`), 'mine')
    for (let n = 0; n <= 35; n++) {
      await s.keep(step(n))
      s.at.now += 10 * MINUTE
    }
    expect(s.names().filter((name) => name.startsWith(keyOf(other)))).toHaveLength(3)
    expect(readFileSync(join(s.dir, 'mine.txt'), 'utf8')).toBe('mine')
    expect(existsSync(join(s.dir, `${s.key}.000001.not-a-time.json`))).toBe(true)
  })

  it('survive a clock that was far ahead and went back', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: `note-aaaa${10 + n}`, text: 'x' }] })
    s.at.now = Date.UTC(2031, 0, 1)
    for (let n = 0; n <= 40; n++) {
      await s.keep(step(n))
      s.at.now += 10 * MINUTE
    }
    s.at.now = START
    for (let n = 41; n <= 45; n++) {
      await s.keep(step(n))
      s.at.now += 10 * MINUTE
    }
    expect(s.texts().slice(-5)).toEqual([41, 42, 43, 44, 45].map(step))
    expect(s.dated()).toHaveLength(30)
  })

  it('after a moment with a clock far ahead are not the crowded ones', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: withIds(`note-aaaa${10 + n}`) })
    for (let n = 0; n <= 34; n++) {
      s.at.now = n === 28 ? Date.UTC(2031, 0, 1) : START + n * 10 * MINUTE
      await s.keep(step(n))
    }
    expect(s.dated()).toHaveLength(30)
    expect(s.texts().slice(-6)).toEqual([29, 30, 31, 32, 33, 34].map(step))
  })

  it('come once when a clock goes back, and then with the spacing again', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: [{ id: 'note-aaaaaa', text: `text ${n}` }] })
    await s.keep(step(0))
    s.at.now += MINUTE
    await s.keep(step(1))
    s.at.now -= 60 * MINUTE
    for (let n = 2; n < 6; n++) {
      await s.keep(step(n))
      s.at.now += 1
    }
    expect(s.texts()).toEqual([step(0), step(1), step(5)])
  })

  it('are not made of the same text again', async () => {
    const s = setup()
    const text = layer({ notes: withIds('note-aaaaaa') })
    for (let n = 0; n < 3; n++) {
      await s.keep(text)
      s.at.now += 20 * MINUTE
    }
    expect(s.texts()).toEqual([text])
    expect(statSync(s.latest).mtimeMs).toBe(START)
  })

  it('never replace one another, also when the clock stands still', async () => {
    const s = setup()
    const texts = Array.from({ length: 12 }, (_, n) => layer({ notes: withIds(`note-aaaa${10 + n}`) }))
    for (const text of texts) await s.keep(text)
    expect(s.texts()).toEqual(texts)
    const copies = await s.store.list(s.root, BOARD)
    expect(new Set(copies.map((copy) => copy.id)).size).toBe(copies.length)
  })
})

describe('thinning', () => {
  const ids = (name: string, count: number) => Array.from({ length: count }, (_, n) => `note-${name}${1000 + n}`)
  const notes = (...groups: string[][]) => layer({ notes: withIds(...groups.flat()) })
  /** The most of these items that one copy holds. */
  const best = (s: ReturnType<typeof setup>, wanted: string[]) =>
    Math.max(
      ...s.texts().map((text) => {
        const has = new Set((JSON.parse(text) as { notes: { id: string }[] }).notes.map((note) => note.id))
        return wanted.filter((id) => has.has(id)).length
      }),
    )

  /** 40 notes over 20 minutes, after an empty layer, and then another program empties the file. */
  async function lose40(s: ReturnType<typeof setup>) {
    const mine = ids('mine', 40)
    for (let n = 0; n <= 40; n++) {
      await s.keep(notes(mine.slice(0, n)))
      s.at.now += 30_000
    }
    await s.keep(layer())
    return mine
  }

  it('keeps 40 notes that another program removed, through 31 draw and undo pairs in 13 minutes', async () => {
    const s = setup()
    const mine = await lose40(s)
    for (let n = 0; n < 31; n++) {
      s.at.now += 12_500
      await s.keep(notes(ids('draw', 1)))
      s.at.now += 12_500
      await s.keep(layer())
    }
    expect(s.dated()).toHaveLength(30)
    expect(best(s, mine)).toBe(40)
    // And through many more of them.
    for (let n = 0; n < 50; n++) {
      s.at.now += 1000
      await s.keep(notes(ids('draw', 1)))
      await s.keep(layer())
    }
    expect(best(s, mine)).toBe(40)
  })

  it('keeps what was there before 20 new notes are undone and redone, twice, and the 20 notes at each moment', async () => {
    const s = setup()
    const mine = await lose40(s)
    const drawn = ids('drawn', 20)
    const to = async (count: number) => {
      s.at.now += 1000
      await s.keep(notes(drawn.slice(0, count)))
    }
    for (let n = 1; n <= 20; n++) await to(n)
    for (let round = 0; round < 2; round++) {
      for (let n = 19; n >= 0; n--) {
        await to(n)
        expect(best(s, drawn)).toBe(20)
      }
      for (let n = 1; n <= 20; n++) await to(n)
    }
    expect(s.dated()).toHaveLength(30)
    expect(best(s, mine)).toBe(40)
    expect(best(s, drawn)).toBe(20)
  })

  it('keeps 40 notes through 24 hours of work after them, also when the oldest copy is empty and the work grows past 40 items', async () => {
    const s = setup()
    const mine = await lose40(s)
    for (let minute = 7; minute <= 24 * 60; minute += 7) {
      s.at.now += 7 * MINUTE
      await s.keep(notes(ids('later', Math.ceil(minute / 12))))
    }
    expect(s.dated()).toHaveLength(30)
    expect(best(s, mine)).toBe(40)
  })

  it('keeps 40 notes through 24 hours with many draw and undo pairs of 3 items', async () => {
    const s = setup()
    const mine = await lose40(s)
    for (let n = 0; n < 96; n++) {
      const later = ids('later', Math.ceil(n / 4))
      s.at.now += 14 * MINUTE
      await s.keep(notes(later, ids(`draw${n}x`, 3)))
      s.at.now += MINUTE
      await s.keep(notes(later))
    }
    expect(s.dated()).toHaveLength(30)
    expect(best(s, mine)).toBe(40)
  })

  it('keeps 90 older notes that go one by one over a day of other work', async () => {
    const s = setup()
    const old = ids('old', 90)
    await s.keep(layer())
    await s.keep(notes(old))
    for (let n = 1; n <= 90; n++) {
      s.at.now += 8 * MINUTE
      await s.keep(notes(old.slice(n), ids('later', n - 1)))
      s.at.now += 8 * MINUTE
      await s.keep(notes(old.slice(n), ids('later', n)))
    }
    expect(s.dated()).toHaveLength(30)
    expect(best(s, old)).toBe(90)
  })

  it('keeps 40 notes through 5.2 hours of ordinary work after a clean', async () => {
    const s = setup()
    const mine = ids('mine', 40)
    await s.keep(notes(mine))
    s.at.now += MINUTE
    await s.keep(layer())
    for (let minute = 1; minute <= 312; minute++) {
      s.at.now += MINUTE
      await s.keep(notes(ids('later', Math.ceil(minute / 10))))
    }
    expect(s.dated()).toHaveLength(30)
    expect(best(s, mine)).toBe(40)
  })

  it('keeps all notes of a loss at noon on day 2 to the end of day 5', async () => {
    const s = setup()
    const day = 24 * 60 * MINUTE
    const before: string[] = []
    const after: string[] = []
    let lost = false
    for (let d = 0; d < 5; d++) {
      for (let minute = 0; minute < 8 * 60; minute += 2) {
        s.at.now = START + d * day + minute * MINUTE
        if (d === 1 && minute === 180) {
          lost = true
          await s.keep(layer())
          continue
        }
        if (minute % 10 === 0) (lost ? after : before).push(`note-${lost ? 'after' : 'before'}${d}${1000 + minute}`)
        await s.keep(notes(lost ? after : before))
      }
    }
    expect(s.dated()).toHaveLength(30)
    expect(before).toHaveLength(66)
    expect(best(s, before)).toBe(66)
    expect(best(s, after)).toBe(after.length)
  })
})

describe('the copy that goes', () => {
  /** Items that no other copy has. */
  const only = (name: string | number, count: number) => Array.from({ length: count }, (_, n) => `note-only${name}x${n}`)
  const text = (...items: string[]) => layer({ notes: withIds(...items) })
  /** Keeps the texts 20 minutes apart, so each one but the last becomes a dated copy. */
  async function keepAll(s: ReturnType<typeof setup>, texts: string[]) {
    for (const one of texts) {
      await s.keep(one)
      s.at.now += 20 * MINUTE
    }
  }
  const eachOwn = (count: number, items = 5, name = 'a') => Array.from({ length: count }, (_, n) => text(...only(`${name}${n}`, items)))
  const without = (texts: string[], ...gone: number[]) => texts.filter((_, n) => !gone.includes(n))

  it('is the one with the fewest items that no other copy holds, wherever it is in time', async () => {
    const s = setup()
    const texts = eachOwn(32)
    // It has the most items, and 3 of its own. It stands alone in time.
    texts[11] = text(...only('a11', 5), ...only('e11', 5))
    texts[13] = text(...only('a13', 5), ...only('e13', 5))
    texts[12] = text(...only('a11', 5), ...only('a13', 5), ...only(12, 3))
    for (const [n, one] of texts.entries()) {
      await s.keep(one)
      s.at.now += (n === 11 || n === 12 ? 500 : 20) * MINUTE
    }
    expect(s.texts()).toEqual(without(texts, 12))
  })

  it('is the empty one of the first open, also when others lose nothing and when it is the oldest', async () => {
    const s = setup()
    const texts = [layer(), ...eachOwn(31)]
    texts[10] = text(...only('a5', 5))
    await keepAll(s, texts)
    expect(s.texts()).toEqual(without(texts, 0))
  })

  it('is an empty one before one that loses nothing', async () => {
    const s = setup()
    const texts = eachOwn(32)
    texts[10] = text(...only('a9', 2))
    texts[20] = layer()
    await keepAll(s, texts)
    expect(s.texts()).toEqual(without(texts, 20))
  })

  it('is not the oldest on a tie, and is the oldest when that loses the least', async () => {
    for (const items of [5, 4]) {
      const s = setup()
      const texts = [text(...only('first', items)), ...eachOwn(31)]
      await keepAll(s, texts)
      expect(s.texts()).toEqual(without(texts, items === 5 ? 1 : 0))
    }
  })

  it('is never the newest, also when that is empty', async () => {
    const s = setup()
    const texts = eachOwn(32)
    texts[4] = text(...only('a4', 2))
    texts[30] = layer()
    await keepAll(s, texts)
    expect(s.texts()).toEqual(without(texts, 4))
  })

  it('is one whose items the latest copy holds, and an item of another folder or of the archive of it counts for nothing', async () => {
    const s = setup()
    const texts = eachOwn(32)
    texts[31] = text(...only('a17', 5))
    await s.keep(text(...only('a3', 5)), fresh('project'))
    await keepAll(s, texts)
    expect(s.texts()).toEqual(without(texts, 17))
  })

  it('is one that cannot be read, after all that lose nothing and before one that holds an item', async () => {
    const bad = ['{', layer({ notes: 'x' }), text('x'.repeat(65)), layer({ notes: [{ id: 'note-aaaaaa', text: 'x'.repeat(8_000_000) }] })]
    for (const broken of bad) {
      const s = setup()
      const texts = eachOwn(33, 1)
      await keepAll(s, texts.slice(0, 31))
      expect(s.dated()).toHaveLength(30)
      writeFileSync(join(s.dir, s.dated()[6]!), broken)
      texts[6] = broken
      writeFileSync(join(s.dir, s.dated()[20]!), texts[19]!)
      texts[20] = texts[19]!
      await keepAll(s, [texts[31]!])
      const gone = s.texts().includes(broken)
        ? s.texts().filter((one) => one === texts[19]).length === 1
          ? 'the one that loses nothing'
          : 'another'
        : 'the broken one'
      expect(gone).toBe('the one that loses nothing')
      await keepAll(s, [texts[32]!])
      expect(s.texts().includes(broken)).toBe(false)
      expect(s.dated()).toHaveLength(30)
    }
  })

  it('is counted again when two must go: the second of two twins holds its items alone then', async () => {
    const s = setup()
    const texts = eachOwn(32)
    texts[9] = text(...only('a7', 5))
    texts[20] = text(...only('a20', 1))
    await keepAll(s, texts.slice(0, 31))
    cpSync(join(s.dir, s.dated()[3]!), join(s.dir, `${s.key}.000000.2026-11-29T08-00-00.000Z.json`))
    writeFileSync(join(s.dir, `${s.key}.000000.2026-11-29T08-00-00.000Z.json`), text(...only('planted', 5)))
    await keepAll(s, [texts[31]!])
    expect(s.dated()).toHaveLength(30)
    expect(s.texts()).not.toContain(texts[20])
    expect(s.texts().filter((one) => one === texts[9])).toHaveLength(1)
  })

  it.runIf(posix)('is one that others can write to before one that holds an item, because it is not read', async () => {
    const s = setup()
    const texts = eachOwn(32, 1)
    await keepAll(s, texts.slice(0, 31))
    chmodSync(join(s.dir, s.dated()[15]!), 0o622)
    await keepAll(s, [texts[31]!])
    expect(s.texts()).toEqual(without(texts, 15))
  })

  it('is counted with at most 10,000 items of a copy: one with more cannot be read', async () => {
    for (const count of [10_000, 10_001]) {
      const s = setup()
      await s.keep(text(...Array.from({ length: count }, (_, n) => `n${n}`)))
      expect(await s.store.list(s.root, BOARD)).toHaveLength(count === 10_000 ? 1 : 0)
    }
  })

  it.runIf(posix)('is not one that the system refuses to remove: another goes, and the limit holds', async () => {
    const s = setup()
    const texts = eachOwn(36)
    texts[2] = layer()
    await keepAll(s, texts.slice(0, 31))
    const stuck = join(s.dir, s.dated()[2]!)
    const unlink = vi.mocked(fsPromises.unlink).getMockImplementation()!
    vi.mocked(fsPromises.unlink).mockImplementation(async (path) => {
      if (path === stuck) throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      return unlink(path)
    })
    try {
      await keepAll(s, texts.slice(31))
    } finally {
      vi.mocked(fsPromises.unlink).mockImplementation(unlink)
    }
    expect(existsSync(stuck)).toBe(true)
    expect(s.dated()).toHaveLength(31)
  })

  it('takes no link, no hard link and no folder for a copy: they do not count and stay', async () => {
    const s = setup()
    await keepAll(s, eachOwn(10))
    const secret = fresh('secret')
    writeFileSync(secret, text(...only('a1', 5)))
    const name = (n: number) => join(s.dir, `${s.key}.0000${50 + n}.2026-11-30T08-00-00.00${n}Z.json`)
    symlinkSync(secret, name(1))
    linkSync(secret, name(2))
    mkdirSync(name(3))
    await keepAll(s, eachOwn(40, 5, 'b'))
    for (const n of [1, 2, 3]) expect(existsSync(name(n))).toBe(true)
    expect(s.dated()).toHaveLength(33)
    expect(readFileSync(secret, 'utf8')).toBe(text(...only('a1', 5)))
  })
})

describe('the thinning', () => {
  const text = (n: number) => layer({ notes: withIds(`note-aaaa${100 + n}`) })
  const opened = () =>
    vi
      .mocked(fsPromises.open)
      .mock.calls.map(([path]) => String(path))
      .filter((path) => /\.json$/.test(path) && !path.endsWith('.folder.json'))
  async function full(count = 31) {
    const s = setup()
    for (let n = 0; n < count; n++) {
      await s.store.keep(s.root, Buffer.from(text(n)))
      s.at.now += 20 * MINUTE
    }
    await s.store.read('nothing', '')
    return s
  }

  it('reads nothing until one must go, then each copy once, one at a time, and after that only what is new', async () => {
    const s = await full(30)
    vi.mocked(fsPromises.open).mockClear()
    await s.keep(text(30))
    expect(s.dated()).toHaveLength(30)
    // The save reads the latest copy to compare it.
    expect(opened()).toEqual([s.latest])
    let isOpen = 0
    let most = 0
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      const handle = await open(...args)
      most = Math.max(most, ++isOpen)
      const close = handle.close.bind(handle)
      vi.spyOn(handle, 'close').mockImplementation(async () => (isOpen--, await close()))
      return handle
    })
    try {
      s.at.now += 20 * MINUTE
      vi.mocked(fsPromises.open).mockClear()
      await s.keep(text(31))
      expect(opened()).toHaveLength(1 + 32)
      expect(new Set(opened()).size).toBe(32)
      expect(most).toBe(1)
      s.at.now += 20 * MINUTE
      vi.mocked(fsPromises.open).mockClear()
      await s.keep(text(32))
      expect(opened()).toHaveLength(1 + 2)
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
    }
  })

  it('reads a copy again when it changed, and forgets the copies of another folder', async () => {
    const s = await full(33)
    const [, second] = s.dated()
    // The same size, so only the time says so. Now two copies have the same item, and one of them goes.
    writeFileSync(join(s.dir, second!), text(20))
    await s.keep(text(33))
    expect(s.texts().filter((one) => one === text(20))).toHaveLength(1)
    const other = fresh('project')
    for (let n = 0; n < 33; n++) {
      await s.keep(text(n), other)
      s.at.now += 20 * MINUTE
    }
    vi.mocked(fsPromises.open).mockClear()
    await s.keep(text(34))
    expect(opened()).toHaveLength(1 + 32)
  })

  it('holds no save and no stop: the copy is done before it, and it ends for the next copy and goes on later', async () => {
    const s = await full()
    const [oldest] = s.dated()
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    let free = () => {}
    let hold = true
    const reached: string[] = []
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      const name = String(args[0])
      if (hold && /\.\d{6}\./.test(name)) {
        reached.push(name)
        await new Promise<void>((resolve) => (free = resolve))
      }
      return open(...args)
    })
    try {
      // Text 30 becomes the 31st dated copy. The promise of the save is done while the thinning reads its first copy.
      await s.store.keep(s.root, Buffer.from(text(31)))
      await vi.waitFor(() => expect(reached).toHaveLength(1))
      expect(readFileSync(s.latest, 'utf8')).toBe(text(31))
      s.at.now += 20 * MINUTE
      const next = s.store.keep(s.root, Buffer.from(text(32)))
      hold = false
      vi.mocked(fsPromises.open).mockClear()
      free()
      await next
      // It ended after that one copy. Only then, the save read the latest one.
      expect(opened()[0]).toBe(s.latest)
      // The oldest first: the newest ones change with each copy, so it would never come to the end.
      expect(reached[0]).toBe(join(s.dir, oldest!))
      expect(s.dated()).toHaveLength(32)
      await s.store.read('nothing', '')
      expect(s.dated()).toHaveLength(30)
      expect(opened().filter((name) => name === reached[0])).toEqual([])
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
    }
  })

  it('does not end for the next copy when there are more than 60', async () => {
    const s = await full()
    for (let n = 0; n < 40; n++) cpSync(join(s.dir, s.dated()[0]!), join(s.dir, `${s.key}.000000.2026-11-29T08-00-00.0${10 + n}Z.json`))
    await Promise.all([31, 32, 33].map((n) => s.store.keep(s.root, Buffer.from(text(n)))))
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    let asked: Promise<void> | undefined
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      if (/\.\d{6}\./.test(String(args[0]))) asked ??= s.store.keep(s.root, Buffer.from(text(34))).then(() => expect(s.dated()).toHaveLength(31))
      return open(...args)
    })
    try {
      await s.store.read('nothing', '')
      expect(asked).toBeDefined()
      await asked
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
    }
    await s.store.read('nothing', '')
    expect(s.dated()).toHaveLength(30)
  })

  it('removes nothing when a copy went away or came meanwhile, so two servers do not remove two', async () => {
    const came = (s: ReturnType<typeof setup>) => writeFileSync(join(s.dir, `${s.key}.000099.2026-12-30T08-00-00.000Z.json`), text(99), { mode: 0o600 })
    const changes: ((s: ReturnType<typeof setup>) => void)[] = [
      (s) => rmSync(join(s.dir, s.dated()[9]!)),
      came,
      (s) => {
        rmSync(join(s.dir, s.dated()[9]!))
        came(s)
      },
    ]
    for (const change of changes) {
      const s = await full()
      const open = vi.mocked(fsPromises.open).getMockImplementation()!
      let before: string[] | undefined
      let reads = 0
      vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
        // The save reads the latest copy first, and the thinning reads it last.
        if (args[0] === s.latest && ++reads === 2) {
          change(s)
          before = s.dated()
        }
        return open(...args)
      })
      try {
        await s.keep(text(31))
      } finally {
        vi.mocked(fsPromises.open).mockImplementation(open)
      }
      expect(before).toBeDefined()
      expect(s.dated()).toEqual(before)
      s.at.now += 20 * MINUTE
      await s.keep(text(32))
      expect(s.dated()).toHaveLength(30)
    }
  })

  it('stops when another server was faster with the same copy', async () => {
    const s = await full()
    for (let n = 0; n < 3; n++) cpSync(join(s.dir, s.dated()[0]!), join(s.dir, `${s.key}.000000.2026-11-29T08-00-00.00${n}Z.json`))
    const unlink = vi.mocked(fsPromises.unlink).getMockImplementation()!
    const asked: string[] = []
    vi.mocked(fsPromises.unlink).mockImplementation(async (path) => {
      asked.push(String(path))
      await unlink(path)
      return unlink(path)
    })
    try {
      await s.keep(text(31))
    } finally {
      vi.mocked(fsPromises.unlink).mockImplementation(unlink)
    }
    expect(asked).toHaveLength(1)
  })

  it('by two servers at once keeps 29 copies at least, and the newest', async () => {
    for (let round = 0; round < 5; round++) {
      const s = await full()
      const second = copyStore(s.home, { now: () => s.at.now })
      await s.store.keep(s.root, Buffer.from(text(31)))
      // The thinning of the first one runs while the second one keeps and thins.
      await second.keep(s.root, Buffer.from(text(32)))
      await Promise.all([s.store, second].map((store) => store.read('nothing', '')))
      expect(s.dated().length).toBeGreaterThanOrEqual(29)
      expect(s.texts().slice(-2)).toEqual([text(31), text(32)])
    }
  })

  it.runIf(posix)('that fails is logged, and fails nothing', async () => {
    if (process.getuid?.() === 0) return
    const s = await full()
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      const handle = await open(...args)
      if (/\.\d{6}\./.test(String(args[0]))) chmodSync(s.dir, 0o000)
      return handle
    })
    try {
      await s.keep(text(31))
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
      chmodSync(s.dir, 0o700)
    }
    expect(s.said).toHaveLength(1)
    expect(s.dated()).toHaveLength(31)
    await s.keep(text(32))
    expect(s.dated()).toHaveLength(30)
  })
})

describe('a save that drops an item', () => {
  const kinds: [string, (id: string) => Work][] = [
    ...(['notes', 'links', 'marks', 'proposals', 'reconnects'] as const).map((list): [string, (id: string) => Work] => [
      list,
      (id) => ({ [list]: withIds(id) }),
    ]),
    ['archive', (id) => ({ archive: [{ type: 'note', item: { id, text: 'x' } }] })],
  ]

  it.each(kinds)('of %s first keeps the copy that holds it, whatever the spacing says', async (_, work) => {
    const s = setup()
    const one = layer(work('item-aaaaaa'))
    await s.keep(layer())
    s.at.now += 1
    await s.keep(one)
    s.at.now += 1
    await s.keep(layer())
    expect(s.texts()).toEqual([layer(), one, layer()])
  })

  it('counts each item, so one that is gone among many is seen', async () => {
    const s = setup()
    const many = Array.from({ length: 50 }, (_, i) => `note-aaaa${100 + i}`)
    await s.keep(layer())
    await s.keep(layer({ notes: withIds(...many) }))
    const without = layer({ notes: withIds(...many.filter((id) => id !== 'note-aaaa137')) })
    await s.keep(without)
    expect(s.texts().slice(-2)).toEqual([layer({ notes: withIds(...many) }), without])
  })

  it('does not keep a copy for a change of text, an added item, another order, or an item that moves to the archive and back', async () => {
    const s = setup()
    await s.keep(layer())
    const steps: Work[] = [
      { notes: withIds('note-aaaaaa', 'note-bbbbbb') },
      { notes: [{ id: 'note-aaaaaa', text: 'other words' }, ...withIds('note-bbbbbb')] },
      { notes: withIds('note-bbbbbb', 'note-aaaaaa') },
      { notes: withIds('note-bbbbbb'), archive: [{ type: 'note', item: { id: 'note-aaaaaa' } }] },
      { notes: withIds('note-bbbbbb', 'note-aaaaaa'), links: withIds('link-aaaaaa') },
    ]
    await s.keep(layer(steps[0]))
    const before = s.dated()
    for (const step of steps.slice(1)) await s.keep(layer(step))
    expect(s.dated()).toEqual(before)
  })

  it('looks at nothing but the IDs of items: not at positions, answers, the sent items, or unknown fields', async () => {
    const s = setup()
    await s.keep(layer())
    const more = {
      positions: { a: { x: 1, y: 1 } },
      answers: [{ id: 'note-aaaaaa' }],
      kept: ['note-aaaaaa'],
      sent: { items: [{ id: 'note-bbbbbb' }] },
      other: withIds('x'),
    }
    await s.keep(layer(more as Work))
    const before = s.dated()
    await s.keep(layer())
    expect(s.dated()).toEqual(before)
  })

  it('counts a text whose items it cannot read as one that drops items, in the old copy and in the new text', async () => {
    const odd: Work[] = [
      { notes: 'note-aaaaaa' },
      { notes: { 0: { id: 'note-aaaaaa' } } },
      { notes: null },
      { marks: [null] },
      { marks: ['mark-aaaaaa'] },
      { links: [{}] },
      { links: [{ id: 7 }] },
      { links: [JSON.parse('{"__proto__":{"id":"link-aaaaaa"}}')] },
      { archive: [{ type: 'note' }] },
      { archive: [{ type: 'note', item: [] }] },
      { archive: [{ id: 'note-aaaaaa' }] },
    ]
    const twice = setup()
    await twice.keep(layer())
    for (const label of ['a', 'b', 'c']) await twice.keep(layer({ links: [{ label }] }))
    expect(twice.dated()).toHaveLength(3)
    for (const work of odd) {
      const s = setup()
      await s.keep(layer())
      await s.keep(layer({ notes: withIds('note-aaaaaa') }))
      await s.keep(layer(work))
      expect(s.texts(), JSON.stringify(work)).toEqual([layer(), layer({ notes: withIds('note-aaaaaa') }), layer(work)])
      // The old copy is the one that cannot be read now, and the new text has every item it might have had.
      await s.keep(layer({ notes: withIds('note-aaaaaa') }))
      expect(s.texts().slice(-2), JSON.stringify(work)).toEqual([layer(work), layer({ notes: withIds('note-aaaaaa') })])
      expect(s.said).toEqual([])
    }
  })

  it('keeps an old copy that is over the size limit, without reading it', async () => {
    const s = setup()
    await s.keep(layer())
    await s.keep(layer({ notes: withIds('note-aaaaaa') }))
    writeFileSync(s.latest, layer({ notes: [{ id: 'note-bbbbbb', text: 'x'.repeat(16_000_000) }] }))
    await s.keep(layer())
    expect(s.dated()).toHaveLength(2)
    expect(s.texts()[1]).toContain('note-bbbbbb')
    // It is not offered, because the page could not open it, and the other one has no item.
    expect(await s.store.list(s.root, BOARD)).toEqual([])
  })

  it('keeps an old copy that is no JSON, and leaves an empty one of a crash', async () => {
    const s = setup()
    await s.keep(layer())
    await s.keep(layer({ notes: withIds('note-aaaaaa') }))
    writeFileSync(s.latest, '{"notes": [ {"id": "note-zzzzzz"')
    await s.keep(layer())
    expect(s.texts()).toEqual([layer(), '{"notes": [ {"id": "note-zzzzzz"', layer()])
    writeFileSync(s.latest, '')
    await s.keep(layer({ notes: withIds('note-bbbbbb') }))
    expect(s.texts()).toEqual([layer(), '{"notes": [ {"id": "note-zzzzzz"', layer({ notes: withIds('note-bbbbbb') })])
  })

  it('reads IDs that are names of the language as plain text', async () => {
    const s = setup()
    const names = ['__proto__', 'constructor', 'hasOwnProperty', 'toString']
    await s.keep(layer())
    await s.keep(layer({ notes: withIds(...names) }))
    const before = s.dated()
    await s.keep(layer({ notes: withIds(...names, 'note-aaaaaa') }))
    expect(s.dated()).toEqual(before)
    await s.keep(layer({ notes: withIds('constructor', 'hasOwnProperty', 'toString', 'note-aaaaaa') }))
    expect(s.dated()).toHaveLength(before.length + 1)
    expect(Object.hasOwn(Object.prototype, 'id')).toBe(false)
  })

  it('compares the IDs of a text up to 8 MB, and counts a larger one as one that drops items, in the old copy and in the new text', async () => {
    const sized = (bytes: number, id = 'note-aaaaaa') => {
      const base = layer({ notes: [{ id, text: '' }] })
      return base.replace('"text": ""', `"text": "${'x'.repeat(bytes - Buffer.byteLength(base))}"`)
    }
    const at = sized(8_000_000)
    expect(Buffer.byteLength(at)).toBe(8_000_000)
    const s = setup()
    await s.keep(layer())
    await s.keep(NOTED)
    expect(s.dated()).toHaveLength(1)
    await s.keep(at)
    expect(await s.store.list(s.root, BOARD)).toMatchObject([{ items: 1 }])
    await s.keep(NOTED)
    expect(s.dated()).toHaveLength(1)
    await s.keep(sized(8_000_001))
    expect(s.dated()).toHaveLength(2)
    await s.keep(NOTED)
    expect(s.texts().map((text) => text.length)).toEqual([layer().length, NOTED.length, 8_000_001, NOTED.length])
  })

  it('never parses a text over 8 MB: it reads the board ID at its start, and a list does not offer it', async () => {
    const s = setup()
    const base = layer({ notes: withIds('x') })
    const text = base.replace('"id": "x"', `"id": "${'x'.repeat(16_000_001 - Buffer.byteLength(base))}"`)
    expect(Buffer.byteLength(text)).toBe(16_000_000)
    await s.keep(NOTED)
    const parse = vi.spyOn(JSON, 'parse')
    await s.keep(text)
    await s.keep(text.replace('xxx', 'yyy'))
    await s.keep(NOTED)
    const copies = await s.store.list(s.root, BOARD)
    expect(Math.max(...parse.mock.calls.map(([given]) => (given as string | undefined)?.length ?? 0))).toBeLessThan(1000)
    expect(s.texts().map((t) => t.length)).toEqual([NOTED.length, 16_000_000, 16_000_000, NOTED.length])
    expect(copies).toHaveLength(2)
    expect(await Promise.all(copies.map((copy) => s.store.read(BOARD, copy.id)))).toEqual([NOTED, NOTED])
  })

  it('takes the board ID of a text over 8 MB only from its own start, and only in the form of one', async () => {
    const fill = `"x":"${'x'.repeat(8_000_000)}"`
    for (const text of [
      `{${fill},"boardId":"shop"}`,
      `{"a":{"boardId":"shop"},${fill}}`,
      `{"a":["boardId",":","shop"],${fill}}`,
      `{"a":"\\"boardId\\":\\"shop\\"",${fill}}`,
      `{"boardId":"../shop",${fill}}`,
      `{"boardId":"Shop",${fill}}`,
      `{"boardId":7,${fill}}`,
      `["boardId":"shop",${fill}]`,
      `"boardId":"shop",${fill}`,
    ]) {
      const s = setup()
      await s.keep(text)
      expect(existsSync(join(s.home, 'copies')), text.slice(0, 40)).toBe(false)
    }
    const s = setup()
    await s.keep(` {"a":1, "boardId" : "shop",${fill}}`)
    expect(existsSync(s.latest)).toBe(true)
  })
})

describe('a copy that fails', () => {
  it('never rejects, leaves the copies as they were, and is logged once', async () => {
    const s = setup()
    const one = layer({ notes: withIds('note-aaaaaa') })
    await s.keep(one)
    s.at.now += MINUTE
    const rename = vi.mocked(fsPromises.rename).getMockImplementation()!
    vi.mocked(fsPromises.rename).mockRejectedValue(Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' }))
    try {
      for (let n = 0; n < 3; n++) await s.keep(layer())
    } finally {
      vi.mocked(fsPromises.rename).mockImplementation(rename)
    }
    expect(s.texts()).toEqual([one])
    expect(s.names()).toEqual([`${s.key}.folder.json`, `${s.key}.latest.json`])
    expect(s.said).toHaveLength(1)
    expect(s.said[0]).toContain('ENOSPC')
    await s.keep(layer())
    expect(s.texts()).toEqual([one, layer()])
  })

  it('on a full disk does not touch the latest copy first', async () => {
    const s = setup()
    const one = layer({ notes: withIds('note-aaaaaa') })
    await s.keep(one)
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      const handle = await open(...args)
      if (String(args[0]).endsWith('.tmp')) vi.spyOn(handle, 'writeFile').mockRejectedValue(new Error('ENOSPC'))
      return handle
    })
    try {
      await s.keep(layer())
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
    }
    expect(s.names()).toEqual([`${s.key}.folder.json`, `${s.key}.latest.json`])
    expect(s.texts()).toEqual([one])
  })

  it('does not replace the latest copy when that cannot be kept first', async () => {
    const s = setup()
    const one = layer({ notes: withIds('note-aaaaaa') })
    await s.keep(one)
    const rename = vi.mocked(fsPromises.rename).getMockImplementation()!
    vi.mocked(fsPromises.rename).mockImplementation(async (from, to) => {
      if (/\.\d{6}\./.test(String(to))) throw Object.assign(new Error('EPERM'), { code: 'EPERM' })
      return rename(from, to)
    })
    try {
      await s.keep(layer())
    } finally {
      vi.mocked(fsPromises.rename).mockImplementation(rename)
    }
    expect(s.texts()).toEqual([one])
  })

  it('names no text of a note in the log', async () => {
    const s = setup()
    writeFileSync(s.home, 'a file where the folder should be')
    await s.keep(layer({ notes: [{ id: 'note-aaaaaa', text: 'my secret' }] }))
    expect(s.said).toHaveLength(1)
    expect(s.said[0]).not.toContain('my secret')
    expect(await s.store.list(s.root, BOARD)).toEqual([])
  })

  it('by a log that fails is no failure either', async () => {
    const home = fresh()
    writeFileSync(home, '')
    const store = copyStore(home, {
      log: () => {
        throw new Error('no log')
      },
    })
    await store.keep(scratch, Buffer.from(layer()))
  })

  it('does not hold the caller for ever, and holds the copies behind it in order', async () => {
    const s = setup()
    const store = copyStore(s.home, { now: () => s.at.now, log: (text) => s.said.push(text), waitMs: 50 })
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    let free = () => {}
    const held = new Promise<void>((resolve) => (free = resolve))
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      await held
      return open(...args)
    })
    const texts = ['note-aaaaaa', 'note-bbbbbb', 'note-cccccc'].map((id) => layer({ notes: withIds(id) }))
    await Promise.all(texts.map((text) => store.keep(s.root, Buffer.from(text))))
    expect(s.names()).toEqual([])
    await expect(store.list(`${s.root}-other`, BOARD)).rejects.toThrow('busy')
    vi.mocked(fsPromises.open).mockImplementation(open)
    vi.mocked(fsPromises.open).mockClear()
    free()
    await vi.waitFor(() => expect(s.texts()).toEqual(texts))
    // A question that was given up is not asked later: only the second and the third copy look at the path file.
    await store.read(BOARD, '0'.repeat(32))
    expect(
      vi
        .mocked(fsPromises.open)
        .mock.calls.map(([path]) => String(path))
        .filter((path) => path.endsWith('.folder.json')),
    ).toHaveLength(2)
  })

  it('does not stop the next ones', async () => {
    if (!posix || process.getuid?.() === 0) return
    const s = setup()
    await s.keep(NOTED)
    chmodSync(s.dir, 0o000)
    await expect(s.store.list(s.root, BOARD)).rejects.toThrow('EACCES')
    chmodSync(s.dir, 0o700)
    await s.keep(layer({ notes: withIds('note-bbbbbb') }))
    expect(await s.store.list(s.root, BOARD)).toHaveLength(2)
  })

  it('holds no more than 64 MB of text behind a hung disk, and drops the oldest', async () => {
    const s = setup()
    const store = copyStore(s.home, { now: () => s.at.now, log: (text) => s.said.push(text), waitMs: 10 })
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    let free = () => {}
    const held = new Promise<void>((resolve) => (free = resolve))
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      await held
      return open(...args)
    })
    const big = (n: number) => layer({ notes: [{ id: `note-aaaa${10 + n}`, text: 'x'.repeat(15_000_000) }] })
    for (let n = 0; n < 7; n++) await store.keep(s.root, Buffer.from(big(n)))
    vi.mocked(fsPromises.open).mockImplementation(open)
    free()
    await store.list(s.root, BOARD).catch(() => undefined)
    // The first one runs, and of the six that wait the two oldest go: four of 15 MB fit.
    const ids = () => s.texts().map((text) => /note-aaaa\d+/.exec(text)?.[0])
    await vi.waitFor(() => expect(ids()).toEqual(['note-aaaa10', 'note-aaaa13', 'note-aaaa14', 'note-aaaa15', 'note-aaaa16']), { timeout: 10_000 })
    expect(s.said).toHaveLength(1)
  })
})

describe('what is not a copy of this user', () => {
  it('a link in place of the latest copy is replaced, never followed and never kept', async () => {
    const s = setup()
    const secret = fresh('secret')
    writeFileSync(secret, layer({ notes: withIds('note-secret') }))
    await s.keep(NOTED)
    unlinkSync(s.latest)
    symlinkSync(secret, s.latest)
    expect(await s.store.list(s.root, BOARD)).toEqual([])
    await s.keep(layer({ notes: withIds('note-aaaaaa') }))
    expect(lstatSync(s.latest).isSymbolicLink()).toBe(false)
    expect(s.dated()).toEqual([])
    expect(readFileSync(secret, 'utf8')).toBe(layer({ notes: withIds('note-secret') }))
  })

  it('a folder in place of the latest copy or of the path file is moved aside with all that is in it, and does not stop the copies', async () => {
    for (const name of ['latest', 'folder']) {
      const s = setup()
      await s.keep(NOTED)
      s.at.now += MINUTE
      const file = join(s.dir, `${s.key}.${name}.json`)
      rmSync(file)
      mkdirSync(file)
      writeFileSync(join(file, 'mine.txt'), 'mine')
      const text = layer({ notes: withIds('note-aaaaaa', 'note-bbbbbb') })
      await s.keep(text)
      expect(s.said, name).toEqual([])
      expect(readFileSync(s.latest, 'utf8'), name).toBe(text)
      expect(JSON.parse(readFileSync(join(s.dir, `${s.key}.folder.json`), 'utf8')), name).toEqual({ path: s.root })
      const [aside, ...more] = s.names().filter((entry) => entry.endsWith('.aside'))
      expect(more, name).toEqual([])
      expect(readFileSync(join(s.dir, aside!, 'mine.txt'), 'utf8'), name).toBe('mine')
      expect(await s.store.list(s.root, BOARD), name).toMatchObject([{ items: 2 }, ...(name === 'folder' ? [{ items: 1 }] : [])])
    }
  })

  it('a folder in place of the latest copy stays where it is when the text cannot be written', async () => {
    const s = setup()
    await s.keep(NOTED)
    rmSync(s.latest)
    mkdirSync(s.latest)
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      if (String(args[0]).endsWith('.tmp')) throw new Error('ENOSPC')
      return open(...args)
    })
    try {
      await s.keep(layer())
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
    }
    expect(s.names()).toEqual([`${s.key}.folder.json`, `${s.key}.latest.json`])
  })

  it.runIf(posix)('a path file that others can write to names no folder', async () => {
    const s = setup()
    const other = fresh('project')
    await s.keep(NOTED, other)
    expect(await s.store.list(s.root, BOARD)).toHaveLength(1)
    chmodSync(join(s.dir, `${keyOf(other)}.folder.json`), 0o622)
    expect(await s.store.list(s.root, BOARD)).toEqual([])
  })

  it.runIf(posix)('a copy that others can write to is not read, also when it changes after the first look', async () => {
    const s = setup()
    await s.keep(NOTED)
    const [copy] = await s.store.list(s.root, BOARD)
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      if (String(args[0]) === s.latest) chmodSync(s.latest, 0o622)
      return open(...args)
    })
    try {
      expect(await s.store.read(BOARD, copy!.id)).toBeUndefined()
      chmodSync(s.latest, 0o600)
      expect(await s.store.list(s.root, BOARD)).toEqual([])
    } finally {
      vi.mocked(fsPromises.open).mockImplementation(open)
    }
    chmodSync(s.latest, 0o600)
    expect(await s.store.read(BOARD, copy!.id)).toBe(NOTED)
  })

  it('a link, a hard link, a folder and a loose file are not listed and not read', async () => {
    const s = setup()
    const secret = fresh('secret')
    const put: [string, () => void][] = [
      ['link', () => symlinkSync(secret, s.latest)],
      ['hard link', () => linkSync(secret, s.latest)],
      ['folder', () => mkdirSync(s.latest)],
      ...(posix ? ([['loose', () => (writeFileSync(s.latest, 'x'), chmodSync(s.latest, 0o666))]] as [string, () => void][]) : []),
    ]
    for (const [name, make] of put) {
      rmSync(s.home, { recursive: true, force: true })
      writeFileSync(secret, 'SECRET')
      await s.keep(NOTED)
      const { mtime } = statSync(s.latest)
      const [copy] = await s.store.list(s.root, BOARD)
      expect(await s.store.read(BOARD, copy!.id)).toBe(NOTED)
      rmSync(s.latest)
      make()
      // The same time gives the same ID, so only the kind of file is left to refuse.
      if (name !== 'link') utimesSync(s.latest, mtime, mtime)
      else utimesSync(secret, mtime, mtime)
      expect(await s.store.list(s.root, BOARD), name).toEqual([])
      expect(await s.store.read(BOARD, copy!.id), name).toBeUndefined()
    }
  })

  it('a link on the way is refused: the home, the copies, and the folder of the board', async () => {
    for (const part of ['', 'copies', join('copies', BOARD)]) {
      const s = setup()
      await s.keep(NOTED)
      const [copy] = await s.store.list(s.root, BOARD)
      const path = join(s.home, part)
      const elsewhere = fresh('elsewhere')
      cpSync(path, elsewhere, { recursive: true, preserveTimestamps: true })
      rmSync(path, { recursive: true })
      symlinkSync(elsewhere, path)
      const before = readdirSync(elsewhere)
      await s.keep(layer({ notes: withIds('note-bbbbbb') }))
      expect(readdirSync(elsewhere), part).toEqual(before)
      expect(s.said, part).toHaveLength(1)
      expect(await s.store.list(s.root, BOARD), part).toEqual([])
      expect(await s.store.read(BOARD, copy!.id), part).toBeUndefined()
    }
  })

  it.runIf(posix)('a folder that others can write to is not read', async () => {
    for (const part of ['', 'copies', join('copies', BOARD)]) {
      const s = setup()
      await s.keep(NOTED)
      const [copy] = await s.store.list(s.root, BOARD)
      chmodSync(join(s.home, part), 0o777)
      expect(await s.store.list(s.root, BOARD), part).toEqual([])
      expect(await s.store.read(BOARD, copy!.id), part).toBeUndefined()
    }
  })

  it.runIf(posix)('a copy of another user is not read', async () => {
    const s = setup()
    await s.keep(NOTED)
    vi.spyOn(process as Required<Pick<typeof process, 'getuid'>>, 'getuid').mockReturnValue((process.getuid?.() ?? 0) + 1)
    expect(await s.store.list(s.root, BOARD)).toEqual([])
    vi.restoreAllMocks()
    // The folders are of this user, and only the file is of another.
    const own = process.getuid!()
    const getuid = vi.spyOn(process as Required<Pick<typeof process, 'getuid'>>, 'getuid').mockReturnValue(own + 1)
    for (let n = 0; n < 3; n++) getuid.mockReturnValueOnce(own)
    expect(await s.store.list(s.root, BOARD)).toEqual([])
    expect(getuid).toHaveBeenCalledTimes(4)
  })

  it('temporary files that a crash left go when they are old, and a young one stays', async () => {
    const s = setup()
    await s.keep(layer())
    const old = join(s.dir, `${s.key}.latest.json.${'0'.repeat(16)}.tmp`)
    const young = join(s.dir, `${s.key}.latest.json.${'1'.repeat(16)}.tmp`)
    writeFileSync(old, 'x')
    writeFileSync(young, 'x')
    utimesSync(old, new Date(0), new Date(0))
    await s.keep(layer({ notes: withIds('note-aaaaaa') }))
    expect(existsSync(old)).toBe(false)
    expect(existsSync(young)).toBe(true)
  })
})

describe('the list', () => {
  it('has the copies of this folder, newest first and 5 at most, and the text of each', async () => {
    const s = setup()
    const step = (n: number) => layer({ notes: withIds(`note-aaaa${10 + n}`) })
    for (let n = 0; n < 8; n++) {
      await s.keep(step(n))
      s.at.now += MINUTE
    }
    const copies = await s.store.list(s.root, BOARD)
    expect(copies).toEqual(
      [7, 6, 5, 4, 3].map((n) => ({
        id: expect.stringMatching(/^[0-9a-f]{32}$/),
        folder: s.root,
        here: true,
        savedAt: new Date(START + n * MINUTE).toISOString(),
        items: 1,
      })),
    )
    expect(await Promise.all(copies.map((copy) => s.store.read(BOARD, copy.id)))).toEqual([7, 6, 5, 4, 3].map(step))
  })

  it('has the latest copy of each other folder with the same board, and none of another board', async () => {
    const s = setup()
    const others = [fresh('project'), fresh('project')]
    const text = (id: string) => layer({ notes: withIds(id) })
    await s.keep(text('note-old'), others[0])
    s.at.now += MINUTE
    await s.keep(text('note-new'), others[0])
    s.at.now += MINUTE
    await s.keep(text('note-two'), others[1])
    s.at.now += MINUTE
    await s.keep(text('note-here'))
    await s.keep(layer({ notes: withIds('note-x') }, 'other-board'))
    const copies = await s.store.list(s.root, BOARD)
    expect(copies.map(({ folder, here }) => [folder, here])).toEqual([
      [s.root, true],
      [others[1], false],
      [others[0], false],
    ])
    expect(await Promise.all(copies.map((copy) => s.store.read(BOARD, copy.id)))).toEqual([text('note-here'), text('note-two'), text('note-new')])
    expect(await s.store.read('other-board', copies[0]!.id)).toBeUndefined()
    expect(await s.store.list(s.root, 'nothing')).toEqual([])
  })

  it('has the other folders by time, whatever their names', async () => {
    const s = setup()
    const others = Array.from({ length: 12 }, () => fresh('project'))
    for (const other of others) {
      await s.keep(NOTED, other)
      s.at.now += MINUTE
    }
    expect((await s.store.list(s.root, BOARD)).map((copy) => copy.folder)).toEqual(others.toReversed())
  })

  it('has the exact time of every save', async () => {
    const s = setup()
    for (let n = 0; n < 60; n++) {
      s.at.now += 7
      await s.keep(layer({ notes: withIds(`note-aaaa${10 + n}`) }))
      expect((await s.store.list(s.root, BOARD))[0]).toMatchObject({ savedAt: new Date(s.at.now).toISOString() })
    }
  })

  it('offers no copy without an item: the empty layers that a page writes hide nothing, and a layer of card positions is not one', async () => {
    const s = setup()
    const other = fresh('project')
    const text = layer({ notes: withIds(...Array.from({ length: 40 }, (_, n) => `note-aaaa${10 + n}`)) })
    const empty = (n: number) => layer({ positions: { a: { x: n, y: n } }, answers: [{ id: 'note-aaaaaa' }] } as Work)
    for (const folder of [s.root, other]) {
      await s.keep(text, folder)
      for (let n = 0; n < 8; n++) {
        s.at.now += 11 * MINUTE
        await s.keep(empty(n), folder)
      }
    }
    const copies = await s.store.list(s.root, BOARD)
    expect(copies).toMatchObject([
      { folder: s.root, here: true, items: 40, savedAt: new Date(START).toISOString() },
      { folder: other, here: false, items: 40 },
    ])
    for (const { id } of copies) expect(await s.store.read(BOARD, id)).toBe(text)
  })

  it('counts the items of all six lists, each ID once', async () => {
    const s = setup()
    const work: Work = {
      notes: withIds('note-aaaaaa', 'note-bbbbbb'),
      links: withIds('link-aaaaaa'),
      marks: withIds('mark-aaaaaa', 'mark-bbbbbb'),
      proposals: withIds('part-aaaaaa'),
      reconnects: withIds('edit-aaaaaa'),
      archive: [
        { type: 'note', item: { id: 'note-cccccc' } },
        { type: 'note', item: { id: 'note-aaaaaa' } },
      ],
    }
    await s.keep(layer(work))
    expect(await s.store.list(s.root, BOARD)).toMatchObject([{ items: 8 }])
  })

  it('skips a copy that cannot be read, and offers the one before it', async () => {
    const bad = ['', '{', 'null', '[]', '7', layer({ notes: 'x' }), layer({ notes: withIds('note-aaaaaa'), marks: [{}] }), 'x'.repeat(100)]
    const good = layer({ notes: withIds('note-aaaaaa', 'note-bbbbbb') })
    for (const text of bad) {
      for (const here of [true, false]) {
        const s = setup()
        const folder = here ? s.root : fresh('project')
        await s.keep(good, folder)
        s.at.now += MINUTE
        await s.keep(NOTED, folder)
        writeFileSync(join(s.dir, `${keyOf(folder)}.latest.json`), text)
        expect(await s.store.list(s.root, BOARD), text).toMatchObject([{ folder, here, items: 2, savedAt: new Date(START).toISOString() }])
      }
    }
  })

  it('has the copy with the most items of this folder as one of the five, and on a tie the newer one', async () => {
    const s = setup()
    const of = (count: number, name: string) => layer({ notes: withIds(...Array.from({ length: count }, (_, n) => `note-${name}${100 + n}`)) })
    const put = async (count: number, name: string) => {
      s.at.now += MINUTE
      await s.keep(of(count, name))
      return new Date(s.at.now).toISOString()
    }
    await put(40, 'first')
    const most = await put(40, 'second')
    await put(39, 'third')
    const newest: string[] = []
    for (const name of ['a', 'b', 'c', 'd']) newest.unshift(await put(1, name))
    const list = async () => (await s.store.list(s.root, BOARD)).map(({ items, savedAt }) => [items, savedAt])
    const ones = () => newest.map((time) => [1, time])
    expect(await list()).toEqual([...ones(), [40, most]])
    newest.unshift(await put(1, 'e'))
    newest.pop()
    expect(await list()).toEqual([...ones(), [40, most]])
    // One among the newest has as many: the five newest are enough.
    const tie = await put(40, 'f')
    expect((await list())[0]).toEqual([40, tie])
    expect((await list()).map(([items]) => items)).toEqual([40, 1, 1, 1, 1])
    // It stays, also as the fifth of them.
    for (const name of ['g', 'h', 'i', 'j']) await put(1, name)
    expect((await list()).map(([items]) => items)).toEqual([1, 1, 1, 1, 40])
    expect((await list())[4]).toEqual([40, tie])
  })

  it('has one copy of another folder: the newest that holds something, not the one with the most', async () => {
    const s = setup()
    const other = fresh('project')
    await s.keep(layer({ notes: withIds('note-aaaaaa', 'note-bbbbbb') }), other)
    s.at.now += MINUTE
    await s.keep(NOTED, other)
    expect(await s.store.list(s.root, BOARD)).toMatchObject([{ folder: other, items: 1 }])
  })

  it('reads one copy at a time, and lets the server do other work between two', async () => {
    const s = setup()
    for (let n = 0; n < 12; n++) await s.keep(layer({ notes: withIds(`note-aaaa${10 + n}`) }))
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    let isOpen = 0
    let most = 0
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      const handle = await open(...args)
      most = Math.max(most, ++isOpen)
      const close = handle.close.bind(handle)
      vi.spyOn(handle, 'close').mockImplementation(async () => (isOpen--, await close()))
      return handle
    })
    let turns = 0
    let counting = true
    const count = () => {
      turns++
      if (counting) setImmediate(count)
    }
    setImmediate(count)
    const parse = JSON.parse
    const parsedAt: number[] = []
    vi.spyOn(JSON, 'parse').mockImplementation((...args: Parameters<typeof JSON.parse>) => {
      parsedAt.push(turns)
      return parse(...args) as unknown
    })
    try {
      await s.store.list(s.root, BOARD)
    } finally {
      counting = false
      vi.mocked(fsPromises.open).mockImplementation(open)
    }
    expect(parsedAt).toHaveLength(12)
    expect(new Set(parsedAt).size).toBe(12)
    expect(most).toBe(1)
  })

  it.each<[string, (s: ReturnType<typeof setup>) => string]>([
    ['this folder', (s) => s.root],
    ['another folder', () => fresh('project')],
  ])('of %s: stops to read when the caller was told that it is late, so the copies behind it do not wait', async (_, folder) => {
    const s = setup()
    const at = folder(s)
    // None of them is offered, so a list looks at all of them.
    for (let n = 0; n < 12; n++) await s.keep(layer({ notes: n % 2 }), at)
    const store = copyStore(s.home, { now: () => s.at.now, waitMs: 50 })
    const open = vi.mocked(fsPromises.open).getMockImplementation()!
    let free = () => {}
    const held = new Promise<void>((resolve) => (free = resolve))
    let reached = () => {}
    const started = new Promise<void>((resolve) => (reached = resolve))
    vi.mocked(fsPromises.open).mockClear()
    vi.mocked(fsPromises.open).mockImplementation(async (...args) => {
      reached()
      await held
      return open(...args)
    })
    // The limit of the caller runs on a clock that the test moves, so how fast the machine is decides nothing. The read that comes
    // after the list has a limit of its own, and the list that was held ends first, however long that takes.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const late = expect(store.list(s.root, BOARD)).rejects.toThrow('busy')
      await started
      await vi.advanceTimersByTimeAsync(50)
      await late
      free()
      vi.mocked(fsPromises.open).mockImplementation(open)
      await store.read(BOARD, '0'.repeat(32))
    } finally {
      vi.useRealTimers()
    }
    expect(vi.mocked(fsPromises.open)).toHaveBeenCalledTimes(1)
  })

  it('has the copies of a folder that is gone, with its old path', async () => {
    const s = setup()
    const gone = fresh('project')
    mkdirSync(gone)
    await s.keep(layer({ notes: withIds('note-aaaaaa') }), gone)
    rmSync(gone, { recursive: true })
    expect(await s.store.list(s.root, BOARD)).toMatchObject([{ folder: gone, here: false }])
  })

  it('has the newest dated copy of another folder whose latest copy is missing', async () => {
    const s = setup()
    const other = fresh('project')
    for (const id of ['note-aaaaaa', 'note-bbbbbb', 'note-cccccc']) await s.keep(layer({ notes: withIds(id) }), other)
    rmSync(join(s.dir, `${keyOf(other)}.latest.json`))
    const [copy, ...more] = await s.store.list(s.root, BOARD)
    expect(more).toEqual([])
    expect(await s.store.read(BOARD, copy!.id)).toContain('note-bbbbbb')
  })

  it('names a folder only when the path file is true: its hash is the key', async () => {
    const s = setup()
    const other = fresh('project')
    await s.keep(NOTED, other)
    const file = join(s.dir, `${keyOf(other)}.folder.json`)
    for (const text of ['', '{', 'null', '{}', '{"path":7}', JSON.stringify({ path: '/etc' }), `{"__proto__":${JSON.stringify({ path: other })}}`]) {
      writeFileSync(file, text, { mode: 0o600 })
      expect(await s.store.list(s.root, BOARD), text).toEqual([])
    }
    const relative = keyOf('relative/path')
    writeFileSync(join(s.dir, `${relative}.folder.json`), JSON.stringify({ path: 'relative/path' }), { mode: 0o600 })
    writeFileSync(join(s.dir, `${relative}.latest.json`), NOTED, { mode: 0o600 })
    expect(await s.store.list(s.root, BOARD)).toEqual([])
    // The next save in that folder writes it again, also when the text is the same.
    await s.keep(NOTED, other)
    expect(await s.store.list(s.root, BOARD)).toMatchObject([{ folder: other }])
  })

  it('gives an ID that still works when the copy became a dated one, so an offer is not answered with other work', async () => {
    const s = setup()
    const notes = layer({ notes: withIds('note-aaaaaa') })
    await s.keep(layer())
    s.at.now += MINUTE
    await s.keep(notes)
    const [offered] = await s.store.list(s.root, BOARD)
    s.at.now += MINUTE
    await s.keep(layer({ notes: withIds('note-bbbbbb') }))
    expect(await s.store.read(BOARD, offered!.id)).toBe(notes)
  })

  it('does not know a made-up ID, an ID of another form, or a board ID of another form', async () => {
    const s = setup()
    await s.keep(NOTED)
    const [copy] = await s.store.list(s.root, BOARD)
    for (const id of [randomBytes(16).toString('hex'), '', '..', copy!.id.toUpperCase(), `${copy!.id}0`, `${s.key}.latest.json`]) {
      expect(await s.store.read(BOARD, id), id).toBeUndefined()
    }
    for (const board of ['..', '', '.', `../copies/${BOARD}`, `${BOARD}/`, 'SHOP']) {
      expect(await s.store.list(s.root, board), board).toEqual([])
      expect(await s.store.read(board, copy!.id), board).toBeUndefined()
    }
  })

  it('waits for the copies that run, so it has the save before it', async () => {
    const s = setup()
    void s.keep(layer({ notes: withIds('note-aaaaaa') }))
    expect(await s.store.list(s.root, BOARD)).toHaveLength(1)
  })

  it('makes nothing: no home and no folder', async () => {
    const s = setup()
    expect(await s.store.list(s.root, BOARD)).toEqual([])
    expect(existsSync(s.home)).toBe(false)
  })
})

describe('serve.mjs', () => {
  const PAGE = '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="connect-src &#39;none&#39;"></head><body></body></html>'

  function stage() {
    const folder = fresh('app')
    mkdirSync(join(folder, 'dist'), { recursive: true })
    writeFileSync(join(folder, 'dist', 'index.html'), PAGE)
    writeFileSync(join(folder, 'package.json'), '{"version":"9.9.9","type":"module"}')
    for (const file of ['serve.mjs', 'bridge.mjs', 'home.mjs', 'tickets.mjs', 'lifecycle.mjs', 'copies.mjs']) {
      cpSync(join(process.cwd(), 'scripts/release', file), join(folder, file))
    }
    return folder
  }

  async function start(home: string, args: string[] = []) {
    const child = spawn(process.execPath, ['serve.mjs', '0', ...args], {
      cwd: stage(),
      env: { ...process.env, ANATOMY_HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    running.add(child)
    const exited = new Promise<number | null>((resolve) =>
      child.once('close', (code) => {
        running.delete(child)
        resolve(code)
      }),
    )
    let out = ''
    const port = await new Promise<number>((resolve, reject) => {
      const hear = (chunk: Buffer) => {
        out += chunk.toString()
        const found = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out)
        if (found) resolve(Number(found[1]))
      }
      child.stdout.on('data', hear)
      child.stderr.on('data', hear)
      void exited.then(() => reject(new Error(out)))
    })
    const ask = (method: string, path: string, body?: string, headers: Record<string, string> = {}) =>
      new Promise<{ status: number; text: string }>((resolve, reject) => {
        const req = request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
          let text = ''
          res.on('data', (chunk: Buffer) => (text += chunk.toString()))
          res.on('end', () => resolve({ status: res.statusCode ?? 0, text }))
        })
        req.on('error', reject)
        req.end(body)
      })
    const token = /name="anatomy-bridge" content="([0-9a-f]{64})"/.exec((await ask('GET', '/')).text)![1]!
    const bridge = (method: string, path: string, body?: string) => ask(method, `/__anatomy/bridge${path}`, body, { 'x-anatomy-bridge': token })
    return { child, exited, ask, bridge }
  }

  function project() {
    const dir = fresh('project')
    mkdirSync(join(dir, '.anatomy'), { recursive: true })
    writeFileSync(join(dir, '.anatomy', 'board.json'), JSON.stringify({ id: BOARD }))
    return dir
  }

  it('keeps a copy of each save and lists it, and a stop right after the answer waits for the copy', async () => {
    const home = fresh()
    const dir = project()
    const server = await start(home, ['--background'])
    const { root } = JSON.parse((await server.bridge('POST', '/open', JSON.stringify({ path: dir }))).text) as { root: string }
    expect((await server.bridge('PUT', `/file?root=${root}&name=layer.json`, NOTED)).status).toBe(204)
    const { copies } = JSON.parse((await server.bridge('GET', `/copies?root=${root}&board=${BOARD}`)).text) as { copies: { id: string }[] }
    expect(copies).toMatchObject([{ folder: dir, here: true }])
    expect((await server.bridge('GET', `/copy?root=${root}&board=${BOARD}&id=${copies[0]!.id}`)).text).toBe(NOTED)
    const text = layer({ notes: [{ id: 'note-aaaaaa', text: 'x'.repeat(5_000_000) }] })
    const { stopKey } = (await readState(home))!
    expect((await server.bridge('PUT', `/file?root=${root}&name=layer.json`, text)).status).toBe(204)
    expect((await server.ask('POST', '/__anatomy/stop', undefined, { 'x-anatomy-stop': stopKey })).status).toBe(204)
    expect(await server.exited).toBe(0)
    expect(readFileSync(join(home, 'copies', BOARD, `${keyOf(dir)}.latest.json`), 'utf8')).toBe(text)
  })

  for (const args of [['--background'], []]) {
    it(`saves when no copy can be made, and says it once in server.log (${args[0] ?? 'in a terminal'})`, async () => {
      const home = fresh()
      const dir = project()
      const server = await start(home, args)
      writeFileSync(join(home, 'copies'), 'a file where the folder should be')
      const { root } = JSON.parse((await server.bridge('POST', '/open', JSON.stringify({ path: dir }))).text) as { root: string }
      for (const id of ['note-aaaaaa', 'note-bbbbbb']) {
        const text = layer({ notes: withIds(id) })
        expect((await server.bridge('PUT', `/file?root=${root}&name=layer.json`, text)).status).toBe(204)
        expect(readFileSync(join(dir, '.anatomy', 'layer.json'), 'utf8')).toBe(text)
      }
      expect(JSON.parse((await server.bridge('GET', `/copies?root=${root}&board=${BOARD}`)).text)).toEqual({ copies: [] })
      server.child.kill()
      await server.exited
      const log = readFileSync(join(home, 'server.log'), 'utf8')
      expect(
        log
          .trim()
          .split('\n')
          .filter((line) => line.includes('safety copy')),
      ).toHaveLength(1)
      expect(log).not.toContain('text of note')
    })
  }
})
