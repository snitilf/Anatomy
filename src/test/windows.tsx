import 'fake-indexeddb/auto'
import { act, cleanup, render } from '@testing-library/react'
import { IDBFactory } from 'fake-indexeddb'
import { createHash } from 'node:crypto'
import { afterEach, beforeAll, beforeEach, vi } from 'vitest'
import refundRaw from '../../e2e/fixtures/refund-approval.board.json?raw'
import { AppStoreContext, createAppStore } from '../app/store'
import { WorkspaceProvider } from '../app/workspace'
import { useWorkspace, type WorkspaceApi } from '../app/workspaceContext'
import type { Layer } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { FILES, versionOfText, type FileVersion, type Folder } from '../workspace/folder'
import { createMemoryFolder, memoryFolderAccess, type MemoryFile } from './memoryFolder'
import { createSaveLog, type Announcement, type SaveLog } from '../workspace/saveLog'

/*
 * Pages of one folder, for tests. Each window is a whole page with its own store, and all of them read and write one set of
 * files. Only the timers are fake, so a test decides when a window looks and saves. What a window asks of the folder takes as long
 * as the test says, and can fail.
 */

export const board = refundBoard()
export const [card, card2] = board.components
export { refundRaw }
export const POLL = 2000
export const CONFIRM = 250
export const SAVE = 400
/** A change of another window is on the page after this long, at the latest. */
export const SEEN = SAVE + POLL + CONFIRM + 100

/** What the test does to everything a window asks of its folder. */
export interface Line {
  /** How long an answer takes. */
  delay: () => number
  /** Every write fails: before it is done, or after it, when the window does not hear that it worked. */
  fail?: 'before' | 'after' | undefined
  /** Only the writes into the kept folder fail, before they are done. */
  failKept?: boolean | undefined
  /** The computer sleeps: nothing happens until it wakes. */
  asleep?: Promise<void> | undefined
  /** What a read found is not told to the page until this is done. The file is read at once, and can change before the page hears. */
  readAnswer?: Promise<void> | undefined
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** What the windows of one folder tell each other: each window joins and gets the log of its own. */
export interface Bus {
  join(): SaveLog
}

/** How a message gets to one other window. Undefined: it is lost. A number: after that many milliseconds, and 0 is at once. */
export type Delivery = (message: Announcement) => number | undefined | readonly number[]

/** A channel of windows. Each message goes to every other window as `deliver` says, so it can be late, out of order, lost or twice. */
export function bus(deliver: Delivery = () => 0): Bus {
  const logs: SaveLog[] = []
  return {
    join() {
      const log: SaveLog = createSaveLog((message) => {
        for (const other of logs) {
          if (other === log) continue
          const told = deliver(message)
          for (const delay of told === undefined ? [] : typeof told === 'number' ? [told] : told) {
            if (delay <= 0) other.receive(message)
            else setTimeout(() => other.receive(message), delay)
          }
        }
      })
      logs.push(log)
      return log
    },
  }
}

export interface DeskOptions {
  /** The folder is behind a server that keeps a line for `layer.json`, as the bridge does. The windows may be in other browsers. */
  server?: boolean
}

export function desk(files: Record<string, string> = { [FILES.board]: refundRaw }, windows: Bus = bus(), options: DeskOptions = {}) {
  let time = 1000
  let serverLine = { id: 0, version: null as FileVersion | null }
  /** What the server does with each version that it finds: another line when it did not write the file last. */
  const observe = (found: FileVersion | null) => {
    if (serverLine.version !== found) serverLine = { id: serverLine.id + 1, version: found }
    return `line${serverLine.id}`
  }
  const map = new Map<string, MemoryFile>(Object.entries(files).map(([name, text]) => [name, { text, lastModified: ++time }]))
  const disk = createMemoryFolder('shop', map, { clock: () => ++time })
  const writes: string[] = []
  /** The writes of `layer.json` that were done and that no answer told the window of. */
  let unanswered = 0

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
        if (isWrite && line.failKept && String(args[0]).startsWith('kept/')) throw new Error('disk full')
        const result = await work(...args)
        if (isWrite && args[0] === FILES.layer) writes.push(args[1] as string)
        await awake()
        if (isWrite && line.fail === 'after') {
          if (args[0] === FILES.layer) unanswered++
          throw new Error('no answer')
        }
        return result
      }
    const folder: Folder = {
      name: 'shop',
      path: disk.path,
      stat: through(disk.stat),
      read: async (file) => {
        const read = await through(disk.read)(file)
        await line.readAnswer
        if (!options.server || file !== FILES.layer || !read) return read
        return { ...read, line: observe(read.version) }
      },
      write: async (file, text, how) => {
        if (!options.server || file !== FILES.layer) return through(disk.write, true)(file, text, how)
        const there = disk.files.get(FILES.layer)
        observe(there ? await versionOfText(there.text) : null)
        const done = await through(disk.write, true)(file, text, how)
        serverLine.version = done.version
        return { ...done, line: `line${serverLine.id}` }
      },
      remove: through(disk.remove, true),
    }
    const saveLog = windows.join()
    const { store, dispatch } = createAppStore()
    let api!: WorkspaceApi
    const hold = (value: WorkspaceApi) => {
      api = value
    }
    function Spy() {
      hold(useWorkspace())
      return null
    }
    const view = render(
      <AppStoreContext.Provider value={{ store, dispatch }}>
        <WorkspaceProvider folderAccess={memoryFolderAccess(folder)} saveLog={saveLog}>
          <Spy />
        </WorkspaceProvider>
      </AppStoreContext.Provider>,
    )
    /** How often the window took in what another one wrote. */
    const merges = { count: 0 }
    store.subscribe((now, before) => {
      if (now.merged !== before.merged) merges.count++
    })
    for (let i = 0; i < 100 && !store.getState().layer; i++) await pass(50)
    if (!store.getState().layer) throw new Error('the window did not open the folder')
    const layer = () => store.getState().layer!
    return {
      line,
      saveLog,
      store,
      merges,
      layer,
      save: () => api.save,
      /** What the Retry button does. */
      retry: () =>
        act(async () => {
          await api.retrySave()
        }),
      notes: () => layer().notes.map((n) => n.text),
      /** What the page says to the user. */
      said: () => store.getState().warnings.map((warning) => warning.message),
      do: (...actions: Parameters<typeof dispatch>[0][]) => act(() => actions.forEach(dispatch)),
      close: () => view.unmount(),
    }
  }

  return {
    disk,
    writes,
    unanswered: () => unanswered,
    open,
    file: () => (disk.files.has(FILES.layer) ? (JSON.parse(disk.files.get(FILES.layer)!.text) as Layer) : undefined),
    notes: () => (JSON.parse(disk.files.get(FILES.layer)!.text) as Layer).notes.map((n) => n.text),
    copies: () => [...disk.files.keys()].filter((name) => name.startsWith('kept/copy.')),
  }
}

export type Window = Awaited<ReturnType<ReturnType<typeof desk>['open']>>

/** Lets this much time go by, and whatever comes due in it. */
export const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
    // What the timers do not know: the browser database.
    for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve))
    await vi.advanceTimersByTimeAsync(0)
  })

export const now = new Date('2026-01-01T00:00:00.000Z')
let ids = 0
export const nextId = (kind: string) => `${kind}-${String(++ids).padStart(6, '0')}`
export const newNote = (text: string, id = nextId('note')) => ({ type: 'noteAdded', kind: 'note', text, target: { type: 'board' }, id, now }) as const

/** The test file calls this once at its top level. */
export function setUpWindows() {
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
}

/** A generator of numbers from 0 up to 1 that a seed fixes. */
export function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const wordsOf = (item: unknown): string[] => {
  const { text, label, note } = item as { text?: string; label?: string; note?: string }
  return [text, label, note].filter((words): words is string => typeof words === 'string' && words !== '')
}

/** Every words of the user in a layer: notes, what is said about marks, and what the archive holds. */
export const textsOf = (layer: Layer | undefined): Set<string> =>
  new Set([...(layer?.notes ?? []), ...(layer?.marks ?? []), ...(layer?.archive ?? []).map((entry) => entry.item)].flatMap(wordsOf))
