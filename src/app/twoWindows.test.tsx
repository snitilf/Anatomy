import 'fake-indexeddb/auto'
import { act, cleanup, render } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { createHash } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { serializeLayer, type Layer, type Mark } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { FILES, parkedFile, type Folder } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess, type MemoryFile } from '../workspace/memoryFolder'
import { AppStoreContext, createAppStore } from './store'
import { WorkspaceProvider } from './workspace'
import { useWorkspace, type WorkspaceApi } from './workspaceContext'

// Two windows on one folder, each with its own page, over one set of files. Only the timers are fake, so a test decides when a
// window looks and saves. What each window asks of the folder takes as long as the test says, and can fail.

const board = refundBoard()
const [card, card2] = board.components
const POLL = 2000
const CONFIRM = 250
const SAVE = 400
/** A change of another window is on the page after this long, at the latest. */
const SEEN = SAVE + POLL + CONFIRM + 100

/** What the test does to everything a window asks of its folder. */
interface Line {
  /** How long an answer takes. */
  delay: () => number
  /** Every write fails: before it is done, or after it, when the window does not hear that it worked. */
  fail?: 'before' | 'after' | undefined
  /** The computer sleeps: nothing happens until it wakes. */
  asleep?: Promise<void> | undefined
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function desk(files: Record<string, string> = { [FILES.board]: refundRaw }) {
  let time = 1000
  const map = new Map<string, MemoryFile>(Object.entries(files).map(([name, text]) => [name, { text, lastModified: ++time }]))
  const disk = createMemoryFolder('shop', map, { clock: () => ++time })
  const writes: string[] = []

  async function open(line: Line = { delay: () => 0 }) {
    const awake = async () => {
      while (line.asleep) await line.asleep
    }
    const through =
      <A extends unknown[], R>(work: (...args: A) => Promise<R>, isWrite = false) =>
      async (...args: A): Promise<R> => {
        const delay = line.delay()
        if (delay > 0) await wait(delay)
        await awake()
        if (isWrite && line.fail === 'before') throw new Error('disk full')
        const result = await work(...args)
        if (isWrite && args[0] === FILES.layer) writes.push(args[1] as string)
        await awake()
        if (isWrite && line.fail === 'after') throw new Error('no answer')
        return result
      }
    const folder: Folder = {
      name: 'shop',
      permission: disk.permission,
      stat: through(disk.stat),
      read: through(disk.read),
      write: through(disk.write, true),
      remove: through(disk.remove, true),
    }
    const { store, dispatch } = createAppStore()
    let api!: WorkspaceApi
    function Spy() {
      api = useWorkspace()
      return null
    }
    const merges = { count: 0 }
    store.subscribe((now, before) => {
      if (now.merged !== before.merged) merges.count++
    })
    const view = render(
      <AppStoreContext.Provider value={{ store, dispatch }}>
        <WorkspaceProvider folderAccess={memoryFolderAccess(folder)}>
          <Spy />
        </WorkspaceProvider>
      </AppStoreContext.Provider>,
    )
    await pass(50)
    act(() => api.openFolder())
    for (let i = 0; i < 100 && !store.getState().layer; i++) await pass(50)
    if (!store.getState().layer) throw new Error('the window did not open the folder')
    const layer = () => store.getState().layer!
    return {
      line,
      store,
      merges,
      layer,
      save: () => api.save,
      notes: () => layer().notes.map((n) => n.text),
      do: (...actions: Parameters<typeof dispatch>[0][]) => act(() => actions.forEach(dispatch)),
      close: () => view.unmount(),
    }
  }

  return {
    disk,
    writes,
    open,
    file: () => (disk.files.has(FILES.layer) ? (JSON.parse(disk.files.get(FILES.layer)!.text) as Layer) : undefined),
    notes: () => (JSON.parse(disk.files.get(FILES.layer)!.text) as Layer).notes.map((n) => n.text),
    copies: () => [...disk.files.keys()].filter((name) => name.startsWith('kept/copy.')),
  }
}

type Window = Awaited<ReturnType<ReturnType<typeof desk>['open']>>

/** Lets this much time go by, and whatever comes due in it. */
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
    // What the timers do not know: the browser database.
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
  })

const now = new Date('2026-01-01T00:00:00.000Z')
let ids = 0
const newNote = (text: string, id = `note-${String(++ids).padStart(6, '0')}`) =>
  ({ type: 'noteAdded', kind: 'note', text, target: { type: 'board' }, id, now }) as const

// The page loads it with the first folder, and the fake timers do not wait for that.
beforeAll(() => import('../workspace/layerFile'))
beforeEach(() => {
  globalThis.indexedDB = new IDBFactory()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  // The real one works in a thread that the fake timers do not wait for.
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_, data) => {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    return new Uint8Array(createHash('sha256').update(bytes).digest()).buffer
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('two windows on one folder', () => {
  it('show the notes of each other without a change of their own, and write nothing for it', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    await pass(SEEN)
    const before = d.writes.length
    a.do(newNote('from A'))
    await pass(SEEN)
    expect(b.notes()).toEqual(['from A'])
    expect(b.save()).toEqual({ kind: 'saved', where: 'folder' })
    expect(b.merges.count).toBe(1)
    expect(d.writes.length - before).toBe(1)
    // The window that wrote it takes nothing in.
    expect(a.merges.count).toBe(0)
    await pass(60_000)
    expect(d.writes.length - before).toBe(1)
    expect(b.merges.count).toBe(1)
  })

  it('both end with both notes when both write at the same moment', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    await pass(SEEN)
    a.do(newNote('from A'))
    b.do(newNote('from B'))
    await pass(SEEN)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes.toSorted()).toEqual(['from A', 'from B'])
    expect(d.copies()).toEqual([])
    expect(d.writes.length).toBeLessThanOrEqual(4)
  })

  it('make no copy when each window moves other cards and one marks the changes seen', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    await pass(SEEN)
    a.do({ type: 'cardsMoved', positions: { [card!.id]: { x: 11, y: 12 } } }, { type: 'changesDismissed' })
    b.do({ type: 'cardsMoved', positions: { [card2!.id]: { x: 21, y: 22 } } })
    await pass(2 * SEEN)
    for (const layer of [a.layer(), b.layer(), d.file()!]) {
      expect(layer.positions).toMatchObject({ [card!.id]: { x: 11, y: 12 }, [card2!.id]: { x: 21, y: 22 } })
      expect(layer.reviewed?.revision).toBe(board.revision)
    }
    expect(d.copies()).toEqual([])
  })

  it('keep the place that loses in a copy when both windows move one card at the same moment', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    await pass(SEEN)
    a.do({ type: 'cardsMoved', positions: { [card!.id]: { x: 11, y: 12 } } })
    b.do({ type: 'cardsMoved', positions: { [card!.id]: { x: 21, y: 22 } } })
    await pass(2 * SEEN)
    expect(a.layer().positions).toEqual(b.layer().positions)
    expect(d.file()!.positions).toEqual(a.layer().positions)
    expect(d.copies()).toHaveLength(1)
    const copy = JSON.parse(d.disk.files.get(d.copies()[0]!)!.text) as Layer
    const places = [copy.positions[card!.id], a.layer().positions[card!.id]]
    expect(places).toContainEqual({ x: 11, y: 12 })
    expect(places).toContainEqual({ x: 21, y: 22 })
  })

  it('a change that waits to be saved goes out together with what came in', async () => {
    const d = desk()
    const line: Line = { delay: () => 0 }
    const [a, b] = [await d.open(), await d.open(line)]
    await pass(SEEN)
    line.fail = 'before'
    b.do(newNote('from B'))
    await pass(1000)
    expect(b.save()).toMatchObject({ kind: 'error' })
    a.do(newNote('from A'))
    await pass(SEEN)
    expect(b.notes()).toContain('from B')
    expect(b.save()).toMatchObject({ kind: 'error' })
    expect(d.notes()).toEqual(['from A'])
    line.fail = undefined
    b.do(newNote('more'))
    await pass(SEEN)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes.toSorted()).toEqual(['from A', 'from B', 'more'])
  })

  it('a change that was taken back again does not go out over what came in', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    await pass(SEEN)
    a.do(newNote('from A'))
    await pass(SAVE + 20)
    expect(d.notes()).toEqual(['from A'])
    b.do(newNote('from B'))
    b.do({ type: 'undo' })
    // B looks now, and is done before its own save is due.
    window.dispatchEvent(new Event('focus'))
    await pass(CONFIRM + 20)
    expect(b.notes()).toEqual(['from A'])
    await pass(SEEN)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes).toEqual(['from A'])
    expect(b.save()).toEqual({ kind: 'saved', where: 'folder' })
  })

  it('a copy that is owed is written when both windows come to the same words', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('v1', 'note-aaaaaa'))
    await pass(SEEN)
    a.do({ type: 'noteEdited', id: 'note-aaaaaa', text: 'v2', now })
    await pass(SAVE + 20)
    b.do({ type: 'presentKept' }, { type: 'noteEdited', id: 'note-aaaaaa', text: 'v2', now })
    window.dispatchEvent(new Event('focus'))
    await pass(CONFIRM + 20)
    await pass(SEEN)
    expect(b.notes()).toEqual(['v2'])
    expect(d.copies().map((name) => (JSON.parse(d.disk.files.get(name)!.text) as Layer).notes.map((n) => n.text))).toEqual([['v1']])
    expect(b.store.getState()).not.toHaveProperty('toKeep')
  })

  it('an undo takes back only the step of its own window, also right after the note of the other came in', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    await pass(SEEN)
    b.do(newNote('from B'))
    await pass(SEEN)
    a.do(newNote('from A'))
    await pass(SEEN)
    expect(b.notes()).toEqual(['from B', 'from A'])
    b.do({ type: 'undo' })
    await pass(SEEN)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes).toEqual(['from A'])
    b.do({ type: 'redo' })
    await pass(SEEN)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes.toSorted()).toEqual(['from A', 'from B'])
  })

  it('a note that one deletes while the other edits it stays in both', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('v1', 'note-aaaaaa'))
    await pass(SEEN)
    a.do({ type: 'noteDeleted', id: 'note-aaaaaa' })
    b.do({ type: 'noteEdited', id: 'note-aaaaaa', text: 'v2', now })
    await pass(2 * SEEN)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes).toEqual(['v2'])
  })

  it('keep the words that lose in a copy when both edit one note, and then agree', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('v1', 'note-aaaaaa'))
    await pass(SEEN)
    a.do({ type: 'noteEdited', id: 'note-aaaaaa', text: 'words of A', now })
    b.do({ type: 'noteEdited', id: 'note-aaaaaa', text: 'words of B', now })
    await pass(2 * SEEN)
    expect(a.notes()).toEqual(b.notes())
    expect(d.notes()).toEqual(a.notes())
    expect(d.copies()).toHaveLength(1)
    const copy = JSON.parse(d.disk.files.get(d.copies()[0]!)!.text) as Layer
    expect([...copy.notes.map((n) => n.text), ...a.notes()].toSorted()).toEqual(['words of A', 'words of B'])
  })

  it('a window that slept for an hour takes in everything, and its own note is not lost', async () => {
    const d = desk()
    const line: Line = { delay: () => 0 }
    const [a, b] = [await d.open(), await d.open(line)]
    a.do(newNote('before'))
    await pass(SEEN)
    b.do(newNote('just before the sleep'))
    let wake = () => {}
    line.asleep = new Promise<void>((resolve) => {
      wake = () => {
        line.asleep = undefined
        resolve()
      }
    })
    for (let i = 0; i < 6; i++) {
      a.do(newNote(`hour ${i}`))
      await pass(600_000)
    }
    expect(b.notes()).toHaveLength(2)
    wake()
    await pass(2 * SEEN)
    expect(b.notes().toSorted()).toEqual(['before', 'hour 0', 'hour 1', 'hour 2', 'hour 3', 'hour 4', 'hour 5', 'just before the sleep'])
    expect(a.notes().toSorted()).toEqual(b.notes().toSorted())
    expect(d.notes().toSorted()).toEqual(b.notes().toSorted())
  })

  it('an outside change during a running save loses nothing', async () => {
    const d = desk()
    const line: Line = { delay: () => 0 }
    const [a, b] = [await d.open(), await d.open(line)]
    await pass(SEEN)
    // Everything that B asks takes longer than its looks are apart.
    line.delay = () => 5000
    b.do(newNote('from B'))
    await pass(SAVE)
    a.do(newNote('from A'))
    await pass(SEEN)
    b.do(newNote('from B, later'))
    await pass(60_000)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes.toSorted()).toEqual(['from A', 'from B', 'from B, later'])
  })

  it('a look that was slow to answer does not undo what was saved meanwhile', async () => {
    const d = desk()
    const line: Line = { delay: () => 0 }
    const [a, b] = [await d.open(), await d.open(line)]
    await pass(SEEN)
    a.do(newNote('from A'))
    await pass(SAVE + 10)
    line.delay = () => 300
    await pass(POLL + 300)
    // The look of B is under way when its user writes.
    b.do(newNote('from B'))
    await pass(60_000)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes.toSorted()).toEqual(['from A', 'from B'])
  })

  it('write a file that was deleted again with the next save, and drop nothing that the other did not see', async () => {
    const d = desk()
    const [a, b] = [await d.open(), await d.open()]
    a.do(newNote('one'))
    await pass(SEEN)
    expect(b.notes()).toEqual(['one'])
    const asleep: Line = b.line
    let wake = () => {}
    asleep.asleep = new Promise<void>((resolve) => {
      wake = () => {
        asleep.asleep = undefined
        resolve()
      }
    })
    a.do(newNote('two'))
    await pass(SEEN)
    d.disk.files.delete(FILES.layer)
    await pass(60_000)
    expect(d.file()).toBeUndefined()
    // B never saw the second note, and it is the one that writes the file again.
    b.do(newNote('three'))
    wake()
    await pass(3 * SEEN)
    for (const notes of [a.notes(), b.notes(), d.notes()]) expect(notes.toSorted()).toEqual(['one', 'three', 'two'])
  })

  it('leave a file of another board alone, and park its layer when the board file follows', async () => {
    const d = desk()
    const a = await d.open()
    a.do(newNote('on the first board'))
    await pass(SEEN)
    // A checkout of another branch: the layer file comes before the board file.
    const other = { ...d.file()!, boardId: 'another-board', notes: [] }
    await d.disk.write(FILES.layer, serializeLayer(other))
    await pass(10_000)
    expect(a.notes()).toEqual(['on the first board'])
    expect(d.file()!.boardId).toBe('another-board')
    await d.disk.write(FILES.board, JSON.stringify({ ...(JSON.parse(refundRaw) as object), id: 'another-board', revision: 9 }))
    await pass(10_000)
    expect(a.store.getState().board!.id).toBe('another-board')
    await d.disk.write(FILES.board, JSON.stringify({ ...(JSON.parse(refundRaw) as object), revision: 10 }))
    await pass(10_000)
    // The notes were in the layer file that the checkout replaced, so the checkout has them, as before this window looked.
    expect(a.store.getState().board!.id).toBe(board.id)
    expect(d.disk.files.has(parkedFile('another-board'))).toBe(true)
  })
})

// Random histories

function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const textsOf = (layer: Layer | undefined): Set<string> =>
  new Set([...(layer?.notes ?? []).map((n) => n.text), ...(layer?.marks ?? []).flatMap((m) => ('text' in m && m.text ? [m.text] : []))])

const SEEDS = Number(process.env.TWO_WINDOWS_SEEDS ?? 60)
const STEPS = 40

/** One history of two windows. Throws when a note is lost, when the windows do not agree in the end, or when they do not stop writing. */
async function play(seed: number) {
  const next = random(seed)
  const pick = (n: number) => Math.floor(next() * n)
  const one = <T,>(list: readonly T[]): T | undefined => list[pick(list.length)]
  const d = desk()
  const slow = pick(3)
  const lines: Line[] = [0, 1].map(() => ({ delay: () => (slow === 0 ? 0 : pick(slow === 1 ? 40 : 700)) }))
  const windows: Window[] = [await d.open(lines[0]), await d.open(lines[1])]
  const wakes: (() => void)[] = [() => {}, () => {}]
  let count = 0
  let revision = board.revision
  const log: string[] = []
  const written = new Map<string, number>()
  /** Texts that a user took away in a window that showed them. */
  const takenAway = new Set<string>()

  const held = () => {
    const out = new Set<string>()
    const add = (layer: Layer | undefined) => textsOf(layer).forEach((t) => out.add(t))
    for (const [name, file] of d.disk.files) if (name === FILES.layer || name.startsWith('kept/copy.')) add(JSON.parse(file.text) as Layer)
    for (const w of windows) {
      add(w.store.getState().layer)
      w.store.getState().toKeep?.forEach(add)
    }
    return out
  }
  const check = () => {
    const there = held()
    const lost = [...written.keys()].filter((t) => !takenAway.has(t) && !there.has(t))
    if (lost.length > 0) throw new Error(`seed ${seed}: lost ${lost.join(', ')} after\n${log.join('\n')}`)
  }
  const acts = (i: number, action: Parameters<Window['do']>[0]) => {
    const w = windows[i]!
    const before = textsOf(w.store.getState().layer)
    w.do(action)
    const after = textsOf(w.store.getState().layer)
    for (const t of after) if (!written.has(t)) written.set(t, i)
    for (const t of before) {
      if (after.has(t)) continue
      takenAway.add(t)
      if (action.type === 'undo' && written.get(t) !== i) throw new Error(`seed ${seed}: an undo of ${i} took ${t} of the other\n${log.join('\n')}`)
    }
  }
  const text = (i: number) => `${'AB'[i]}${++count}`

  for (let step = 0; step < STEPS; step++) {
    const i = pick(2)
    const w = windows[i]!
    const { line } = w
    const choice = pick(20)
    const note = one(w.layer().notes)
    const mark = one(w.layer().marks)
    log.push(`${step}: ${'AB'[i]} ${choice} ${JSON.stringify(w.notes())} file ${JSON.stringify(d.file()?.notes.map((n) => n.text))}`)
    if (line.asleep && choice < 17) {
      if (choice < 4) wakes[i]!()
    } else if (choice <= 3) acts(i, newNote(text(i)))
    else if (choice <= 6 && note) acts(i, { type: 'noteEdited', id: note.id, text: text(i), now })
    else if (choice === 7 && note) acts(i, { type: 'noteDeleted', id: note.id })
    else if (choice === 8) acts(i, { type: 'undo' })
    else if (choice === 9) acts(i, { type: 'redo' })
    else if (choice === 10) acts(i, { type: 'cardsMoved', positions: { [one([card!, card2!])!.id]: { x: pick(500), y: pick(500) } } })
    else if (choice === 11) {
      const id = `mark-${String(++ids).padStart(6, '0')}`
      const sticky: Mark = { id, kind: 'sticky', x: 1, y: 2, width: 200, height: 100, text: text(i), createdAt: now.toISOString() }
      acts(i, { type: 'markAdded', mark: sticky })
    } else if (choice === 12 && mark?.kind === 'sticky') acts(i, { type: 'markChanged', id: mark.id, mark: { ...mark, text: text(i) } })
    else if (choice === 13 && mark) acts(i, { type: 'markDeleted', id: mark.id })
    else if (choice === 14) line.fail = one([undefined, undefined, 'before', 'after'] as const)
    else if (choice === 15 && w.save().kind === 'saved' && !w.store.getState().toKeep && d.file()) {
      // A reload. Nothing waits to be saved, and nobody deleted the file.
      w.close()
      windows[i] = await d.open(line)
    } else if (choice === 16) {
      line.asleep = new Promise<void>((resolve) => {
        wakes[i] = () => {
          line.asleep = undefined
          resolve()
        }
      })
    } else if (choice === 17) {
      const next = { ...(JSON.parse(refundRaw) as object), revision: ++revision, title: `Revision ${revision}` }
      await d.disk.write(FILES.board, JSON.stringify(next))
    } else if (
      choice === 18 &&
      windows.every((x) => x.save().kind === 'saved') &&
      JSON.stringify(windows[0]!.notes()) === JSON.stringify(windows[1]!.notes())
    ) {
      const onDisk = textsOf(d.file())
      if (windows.every((x) => [...textsOf(x.layer())].every((t) => onDisk.has(t)) && textsOf(x.layer()).size === onDisk.size)) d.disk.files.delete(FILES.layer)
    } else if (choice === 19) window.dispatchEvent(new Event('focus'))
    check()
    await pass(one([0, 5, 60, 260, 450, 900, 2300])!)
    check()
  }

  // Everything works again, and the users do one more thing each, which also writes a file that was deleted.
  log.push('quiet')
  wakes.forEach((wake) => wake())
  lines.forEach((line) => {
    line.fail = undefined
    line.delay = () => 0
  })
  await pass(SEEN)
  windows.forEach((_, i) => acts(i, newNote(text(i))))
  const before = d.writes.length
  await pass(4 * SEEN)
  check()
  const writes = d.writes.length - before
  if (writes > 8) throw new Error(`seed ${seed}: ${writes} writes for the last two notes\n${log.join('\n')}`)
  await pass(60_000)
  if (d.writes.length - before !== writes) throw new Error(`seed ${seed}: still writes after a minute\n${log.join('\n')}`)
  const file = d.file()!
  for (const w of windows) {
    expect(w.save(), `seed ${seed}\n${log.join('\n')}`).toEqual({ kind: 'saved', where: 'folder' })
    expect(JSON.parse(JSON.stringify(w.layer())), `seed ${seed}\n${log.join('\n')}`).toEqual(file)
  }
  // Not a race of its own: the file holds what neither user took away, next to what went to a copy.
  check()
  for (const w of windows) w.close()
}

describe('random histories of two windows', () => {
  it.each(Array.from({ length: 6 }, (_, part) => part))(
    'lose no note, agree in the end, and stop writing (%i)',
    { timeout: Math.max(60_000, SEEDS * 200) },
    async (part) => {
      for (let seed = part; seed < SEEDS; seed += 6) await play(seed)
    },
  )
})
