import { describe, expect, it, vi } from 'vitest'
import type { FileVersion } from './folder'
import { createSaveLog, folderKey, windowSaves, type Announcement, type Place, type SaveLog } from './saveLog'

const v = (n: number) => n.toString(16).padStart(64, '0') as FileVersion
const KEY = 'folder-1'

describe('the saves of the windows', () => {
  it('explain a version that a row of saves leads to, and nothing else', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    log.announce(KEY, v(1), v(2))
    log.announce(KEY, v(2), v(3))
    expect(log.explains(KEY, place, v(1), v(3))).toBe(true)
    expect(log.explains(KEY, place, v(1), v(2))).toBe(false)
    expect(log.explains(KEY, place, v(2), v(3))).toBe(true)
    expect(log.explains(KEY, place, v(1), v(9))).toBe(false)
  })

  it('do not explain a version that is a version of the windows, put back after later saves', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    log.announce(KEY, v(1), v(2))
    log.announce(KEY, v(2), v(3))
    // A program put v2 back. The row of the windows ends at v3.
    expect(log.explains(KEY, place, v(1), v(2))).toBe(false)
    expect(log.explains(KEY, place, v(2), v(2))).toBe(false)
  })

  it('skip the save that gave the page its version, which can come late', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    log.announce(KEY, v(0), v(1))
    log.announce(KEY, v(1), v(2))
    expect(log.explains(KEY, place, v(1), v(2))).toBe(true)
  })

  it('take a save that several windows tell for one write once', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    // Three windows open a folder with no layer.json and each tells the same first save.
    log.announce(KEY, null, v(1))
    log.receive({ key: KEY, from: null, to: v(1) })
    log.receive({ key: KEY, from: null, to: v(1) })
    log.announce(KEY, v(1), v(2))
    expect(log.explains(KEY, place, v(1), v(2))).toBe(true)
    expect(log.place(KEY).at - place.at).toBe(2)
  })

  it('take two saves that end in the same version once, also when they replaced different versions', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    log.announce(KEY, v(1), v(2))
    // Another window wrote the same bytes over the version that it knew.
    log.receive({ key: KEY, from: v(0), to: v(2) })
    log.announce(KEY, v(2), v(3))
    expect(log.explains(KEY, place, v(1), v(3))).toBe(true)
    expect(log.explains(KEY, place, v(2), v(3))).toBe(true)
  })

  it('explain nothing when no save came after the place, when the row is broken, or when a save is missing', () => {
    const log = createSaveLog()
    log.announce(KEY, v(0), v(1))
    const place = log.place(KEY)
    expect(log.explains(KEY, place, v(1), v(2))).toBe(false)
    log.announce(KEY, v(1), v(2))
    log.announce(KEY, v(3), v(4))
    expect(log.explains(KEY, place, v(1), v(4))).toBe(false)
    expect(log.explains(KEY, place, v(1), v(2))).toBe(false)
  })

  it('have a log for each folder', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    log.place('folder-2')
    log.announce('folder-2', v(1), v(2))
    expect(log.explains(KEY, place, v(1), v(2))).toBe(false)
    expect(log.explains('folder-2', log.place('folder-2'), v(1), v(2))).toBe(false)
  })

  it('count every save of every window of the folder, also those of a version that repeats', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    // v1 is saved again and again: add and undo.
    for (const [from, to] of [
      [1, 2],
      [2, 1],
      [1, 2],
      [2, 1],
    ] as const)
      log.announce(KEY, v(from), v(to))
    expect(log.explains(KEY, place, v(1), v(1))).toBe(true)
    // A program put v2 back after the last save: the row ends at v1.
    expect(log.explains(KEY, place, v(1), v(2))).toBe(false)
  })

  it('tell the other windows, and take what they tell, once', () => {
    const sent: Announcement[] = []
    const one = createSaveLog((message) => sent.push(message))
    const two = createSaveLog()
    const place = two.place(KEY)
    one.announce(KEY, v(1), v(2))
    expect(sent).toEqual([{ key: KEY, from: v(1), to: v(2) }])
    two.receive(sent[0])
    expect(two.explains(KEY, place, v(1), v(2))).toBe(true)
  })

  it('drop what is not an announcement', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    const bad = [
      undefined,
      null,
      'x',
      42,
      {},
      { key: KEY },
      { key: KEY, from: v(1) },
      { key: KEY, from: v(1), to: 'nope' },
      { key: KEY, from: 'nope', to: v(2) },
      { key: '', from: v(1), to: v(2) },
      { key: 'x'.repeat(513), from: v(1), to: v(2) },
      { key: 7, from: v(1), to: v(2) },
      { key: KEY, from: v(1), to: 'A'.repeat(64) },
    ]
    for (const message of bad) log.receive(message)
    expect(log.explains(KEY, place, v(1), v(2))).toBe(false)
    log.receive({ key: KEY, from: null, to: v(2) })
    expect(log.explains(KEY, place, null, v(2))).toBe(true)
  })

  it('keep 256 saves of a folder, and do not explain from a place that was dropped', () => {
    const log = createSaveLog()
    const place = log.place(KEY)
    for (let n = 0; n < 300; n++) log.announce(KEY, v(n), v(n + 1))
    expect(log.explains(KEY, place, v(0), v(300))).toBe(false)
    const late = log.place(KEY)
    expect(late.at).toBe(300)
    for (let n = 300; n < 310; n++) log.announce(KEY, v(n), v(n + 1))
    // The counter is absolute: a place after the first 44 that were dropped still counts.
    expect(log.explains(KEY, late, v(300), v(310))).toBe(true)
    const old: Place = { epoch: late.epoch, at: 43 }
    expect(log.explains(KEY, old, v(43), v(310))).toBe(false)
    // A place from before the dropped saves says nothing of them, also when the last saves lead from what the page knows.
    expect(log.explains(KEY, { epoch: late.epoch, at: 0 }, v(309), v(310))).toBe(false)
  })

  it('keep 16 folders, and a folder that was dropped has no place that fits again', () => {
    const log = createSaveLog()
    const place = log.place('first')
    for (let n = 0; n < 16; n++) log.place(`other-${n}`)
    log.announce('first', v(1), v(2))
    expect(log.explains('first', place, v(1), v(2))).toBe(false)
  })

  it('give a place only to the log that made it', () => {
    const one = createSaveLog()
    const two = createSaveLog()
    const place = one.place(KEY)
    two.place(KEY)
    two.announce(KEY, v(1), v(2))
    expect(two.explains(KEY, place, v(1), v(2))).toBe(false)
  })

  it('stand in for the channel with a log of the page, and work with no channel at all', () => {
    const place = windowSaves.place(KEY)
    windowSaves.announce(KEY, v(1), v(2))
    expect(windowSaves.explains(KEY, place, v(1), v(2))).toBe(true)
  })

  it('take the name of a folder from the server, else its path, else its name', () => {
    expect(folderKey({ name: 'shop', path: '/a/shop', key: 'k1' })).toBe('k1')
    expect(folderKey({ name: 'shop', path: '/a/shop' })).toBe('/a/shop')
    expect(folderKey({ name: 'shop' })).toBe('shop')
    expect(folderKey({ name: 'x'.repeat(1000) })).toHaveLength(512)
  })

  it('tell the other windows over a channel of the browser, and take what they tell', async () => {
    const channels: FakeChannel[] = []
    class FakeChannel {
      onmessage: ((event: { data: unknown }) => void) | null = null
      readonly name: string
      constructor(name: string) {
        this.name = name
        channels.push(this)
      }
      postMessage(data: unknown) {
        for (const other of channels) if (other !== this && other.name === this.name) other.onmessage?.({ data })
      }
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel)
    vi.resetModules()
    try {
      const first = await import('./saveLog')
      const place = first.windowSaves.place(KEY)
      first.windowSaves.announce(KEY, v(1), v(2))
      expect(channels.map((c) => c.name)).toEqual(['anatomy-saves'])
      // A second page of the same browser is a second channel with the same name.
      const other = new FakeChannel('anatomy-saves')
      const heard: unknown[] = []
      other.onmessage = (event) => heard.push(event.data)
      first.windowSaves.announce(KEY, v(2), v(3))
      expect(heard).toEqual([{ key: KEY, from: v(2), to: v(3) }])
      other.postMessage({ key: KEY, from: v(3), to: v(4) })
      expect(first.windowSaves.explains(KEY, place, v(1), v(4))).toBe(true)
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })
})

/*
 * A model of the file: windows that save, a program that writes without telling, and a channel that is late, lost, or sends twice.
 * Whenever a log says that a version is explained, no program wrote anything that changed the file since the page learned its version.
 */

function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Write {
  by: 'window' | 'program'
  from: FileVersion | null
  to: FileVersion
}

/**
 * Whether real saves of windows lead from `known` to `found`, each over the text that the one before left. A text is its version, so
 * what a program wrote between them does not matter: a window made `found` out of a text that the page knows. That is deletion by a user.
 */
function windowsLead(writes: readonly Write[], known: FileVersion | null, found: FileVersion): boolean {
  const seen = new Set<FileVersion | null>([known])
  const queue: (FileVersion | null)[] = [known]
  for (let now = queue.shift(); now !== undefined; now = queue.shift()) {
    for (const write of writes) {
      if (write.by !== 'window' || write.from !== now || seen.has(write.to)) continue
      if (write.to === found) return true
      seen.add(write.to)
      queue.push(write.to)
    }
  }
  return false
}

function play(seed: number): { explained: number; doubted: number } {
  const next = random(seed)
  const pick = (n: number) => Math.floor(next() * n)
  /** Few versions, so that a text repeats: the same text comes back after other ones. */
  const alphabet = 2 + pick(5)
  const text = () => v(1 + pick(alphabet))
  const mode = pick(4)
  const timeline: Write[] = []
  let file: FileVersion | null = null
  const inbox: { at: number; to: SaveLog; message: Announcement }[] = []
  let clock = 0
  const logs: SaveLog[] = []
  const makeLog = () => {
    const log: SaveLog = createSaveLog((message) => {
      for (const other of logs) {
        if (other === log) continue
        const copies = mode === 0 ? [0] : mode === 1 ? [pick(30)] : mode === 2 ? (next() < 0.3 ? [] : [pick(30)]) : [0, pick(60)]
        for (const delay of copies) inbox.push({ at: clock + delay, to: other, message })
      }
    })
    logs.push(log)
    return log
  }
  const pages = Array.from({ length: 3 }, () => ({ log: makeLog(), known: null as FileVersion | null, place: undefined as Place | undefined }))
  for (const page of pages) page.place = page.log.place(KEY)
  const deliver = () => {
    for (let i = 0; i < inbox.length; i++) {
      const item = inbox[i]!
      if (item.at > clock) continue
      inbox.splice(i--, 1)
      item.to.receive(item.message)
    }
  }
  let explained = 0
  let doubted = 0
  for (let step = 0; step < 120; step++) {
    clock += pick(4)
    deliver()
    const page = pages[pick(pages.length)]!
    const choice = pick(10)
    if (choice < 4 && page.known === file) {
      // A save: it names the version it replaces, so it only works on the file that the page knows.
      const to = text()
      const place = page.log.place(KEY)
      timeline.push({ by: 'window', from: file, to })
      page.log.announce(KEY, file, to)
      file = to
      page.known = to
      page.place = place
    } else if (choice < 6) {
      timeline.push({ by: 'program', from: file, to: (file = text()) })
    } else {
      // A look: the place first, then the file.
      const place = page.log.place(KEY)
      const found = file
      if (found === null || found === page.known) continue
      const says = page.log.explains(KEY, page.place, page.known, found)
      if (says) {
        explained++
        if (!windowsLead(timeline, page.known, found))
          throw new Error(`seed ${seed}: explained with no save of a window to show for it\n${JSON.stringify({ known: page.known, found, timeline })}`)
      } else doubted++
      page.known = found
      page.place = place
    }
  }
  return { explained, doubted }
}

describe('the model of the file', () => {
  it('never explains a version that no saves of windows lead to, however the windows tell each other', () => {
    let explained = 0
    let doubted = 0
    const seeds = Number(process.env.SAVE_LOG_SEEDS ?? 3000)
    for (let seed = 0; seed < seeds; seed++) {
      const result = play(seed)
      explained += result.explained
      doubted += result.doubted
    }
    // The rule is not an empty one: it explains the saves of the windows.
    expect(explained).toBeGreaterThan(seeds)
    expect(doubted).toBeGreaterThan(0)
  })
})
