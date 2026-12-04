import { afterAll, describe, expect, it } from 'vitest'
import { emptyLayer, type Layer, type Mark } from '../layer/model'
import { FILES, MAX_COPIES } from '../workspace/folder'
import {
  board,
  bus,
  card,
  card2,
  desk,
  newNote,
  nextId,
  now,
  pass,
  random,
  refundRaw,
  SEEN,
  textsOf,
  setUpWindows,
  type Line,
  type Window,
} from '../test/windows'

/*
 * Random histories of three windows of one folder, with a program outside Anatomy that puts an older layer.json back now and then.
 * A note that a user did not take away must be on a page, in the file, or in a kept copy at every moment, and the windows must agree in the end.
 * So must the place and the size that a user gave a card, until a user moves or resizes that card again or tidies the layout, an
 * answer that a user kept while the answer is on a page or in the file, and the revision a user marked seen.
 * In every other seed the kept folder starts full, so the copies of the history make room by removing older ones.
 */
setUpWindows()

/** A fast run in the suite. The long run sets `TWO_WINDOWS_SEEDS`, and `FROM` moves where it starts. */
const SEEDS = Number(process.env.TWO_WINDOWS_SEEDS ?? 12)
const FROM = Number(process.env.FROM ?? 0)

/**
 * What the windows tell each other about their saves. Every seed has one way: at once, late, lost now and then, or twice and late.
 * A message that is late, lost, or out of order may cost a copy of the notes of a page, and must never cost a note.
 */
const CHANNELS = ['at once', 'late', 'lost now and then', 'twice, the second late'] as const
function channelOf(seed: number) {
  const next = random(seed ^ 0x5bd1e995)
  const kind = CHANNELS[seed % CHANNELS.length]!
  const delivery = {
    'at once': () => 0,
    late: () => Math.floor(next() * 3000),
    'lost now and then': () => (next() < 0.3 ? undefined : Math.floor(next() * 1500)),
    'twice, the second late': () => [0, Math.floor(next() * 5000)],
  }[kind]
  return { kind, bus: bus(delivery) }
}

/** What the runs of this file did, for the report of a long one: how many copies of the notes of a page each way of telling made. */
const totals = new Map<string, { seeds: number; copies: number; most: number }>()
/** How many copies the runs that start with a full kept folder removed to make room. */
let pruned = 0
const STEPS = 40
const OUTSIDE = /^Another program changed layer\.json\. Your notes from before are kept as (kept\/copy\.[0-9a-f]{16}\.json)\.$/

/** Where the users put the cards, and how large they made them: one text for each card and value. */
const layoutOf = (layer: Layer | undefined): Set<string> =>
  new Set([
    ...Object.entries(layer?.positions ?? {}).map(([id, { x, y }]) => `at ${id} ${x} ${y}`),
    ...Object.entries(layer?.sizes ?? {}).map(([id, { width, height }]) => `size ${id} ${width} ${height}`),
  ])
/** Each answer in a layer, by the ID of its item and its words. */
const answersOf = (layer: Layer | undefined): string[] => (layer?.answers ?? []).map((a) => `kept ${a.id} ${JSON.stringify(a.response)}`)
/** Each answer that a user kept, with the answer: the mark belongs to that answer and goes with it. */
const keptOf = (layer: Layer | undefined): string[] => {
  const kept = new Set(layer?.kept ?? [])
  return (layer?.answers ?? []).filter((a) => kept.has(a.id)).map((a) => `kept ${a.id} ${JSON.stringify(a.response)}`)
}
/** The work of the users that a history follows. */
const workOf = (layer: Layer | undefined): Set<string> => new Set([...textsOf(layer), ...layoutOf(layer), ...keptOf(layer)])
/** The revision of the board that a layer marks seen, or 0. */
const reviewedOf = (layer: Layer | undefined): number => layer?.reviewed?.revision ?? 0

/** The copies a full kept folder starts with: all hold the same work, and all are newer than the copies of the history. */
const PRELOADED = 199
const preloaded = (k: number) => `kept/copy.${(0xf000000000000000n + BigInt(k)).toString(16)}.json`
const preloadText = JSON.stringify({
  ...emptyLayer(board.id),
  notes: [
    {
      id: 'note-preloaded',
      kind: 'note',
      text: 'Preloaded',
      target: { type: 'board' },
      targetFingerprint: 'preloaded',
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    },
  ],
})

/** One history of two windows. Throws when a note is lost, when the windows do not agree in the end, or when they do not stop writing. */
async function play(seed: number) {
  const next = random(seed)
  const pick = (n: number) => Math.floor(next() * n)
  const one = <T,>(list: readonly T[]): T | undefined => list[pick(list.length)]
  const channel = channelOf(seed)
  const full = seed % 2 === 1
  const preloads = new Set(full ? Array.from({ length: PRELOADED }, (_, k) => preloaded(k)) : [])
  const d = desk(Object.fromEntries([[FILES.board, refundRaw], ...[...preloads].map((name) => [name, preloadText])]), channel.bus)
  // Newer than any copy of the history, so the copies of the history are the oldest, and go first when newer copies hold their work.
  for (const [k, name] of [...preloads].entries()) d.disk.files.set(name, { text: preloadText, lastModified: 1e13 + k })
  /** Every copy that was in the kept folder after a step. */
  const seen = new Set<string>(preloads)
  const slow = pick(3)
  const lines: Line[] = [0, 1, 2].map(() => ({ delay: () => (slow === 0 ? 0 : pick(slow === 1 ? 40 : 700)) }))
  const windows: Window[] = [await d.open(lines[0]), await d.open(lines[1]), await d.open(lines[2])]
  const wakes: (() => void)[] = [() => {}, () => {}, () => {}]
  let count = 0
  let revision = board.revision
  const log: string[] = []
  const written = new Map<string, number>()
  /** Texts that a user took away in a window that showed them. */
  const takenAway = new Set<string>()
  /** The place or size that each window gave a card last, by `at <id>` or `size <id>`, or `none` when it took it away. */
  const ownLayout = [0, 1, 2].map(() => new Map<string, string>())
  /**
   * Places and sizes that a user gave a card while another window held a change of its own to it, with that change: either of the
   * two may stay, but one of them must.
   */
  const contested = new Map<string, string[]>()
  /** The revision that the last user who marked the changes seen saw, unless another window held a mark of its own not in the file. */
  let needReviewed = 0
  /** The revision that each window marked seen last. */
  const ownReviewed = [0, 0, 0]

  const held = () => {
    const out = new Set<string>()
    const add = (layer: Layer | undefined) => workOf(layer).forEach((t) => out.add(t))
    for (const [name, file] of d.disk.files) if (name === FILES.layer || name.startsWith('kept/copy.')) add(JSON.parse(file.text) as Layer)
    for (const w of windows) {
      add(w.store.getState().layer)
      w.store.getState().toKeep?.forEach(add)
    }
    return out
  }
  /** The layers on the pages: what each shows, and what each waits to keep. */
  const onPages = () => windows.flatMap((w) => [w.store.getState().layer, ...(w.store.getState().toKeep ?? [])])
  /** The highest revision that a page, the file, or a copy marks seen. */
  const reviewedHeld = () =>
    Math.max(reviewedOf(d.file()), ...onPages().map(reviewedOf), ...d.copies().map((name) => reviewedOf(JSON.parse(d.disk.files.get(name)!.text) as Layer)))
  const check = () => {
    const there = held()
    // A kept mark goes with its answer: when a new answer comes, or its item goes. So it counts while its answer is live.
    const live = new Set([d.file(), ...onPages()].flatMap(answersOf))
    const lost = [...written.keys()].filter(
      (t) => !takenAway.has(t) && !there.has(t) && !contested.get(t)?.some((rival) => there.has(rival)) && !(t.startsWith('kept ') && !live.has(t)),
    )
    if (reviewedHeld() < needReviewed) lost.push(`the changes of revision ${needReviewed} marked seen`)
    if (lost.length > 0) throw new Error(`seed ${seed}: lost ${lost.join(', ')} after\n${log.join('\n')}`)
  }
  /** The place and the size of each card in a layer, by `at <id>` or `size <id>`. */
  const cardsOf = (layer: Layer | undefined) => new Map([...layoutOf(layer)].map((t) => [t.split(' ', 2).join(' '), t]))
  const acts = (i: number, action: Parameters<Window['do']>[0]) => {
    const w = windows[i]!
    const was = cardsOf(w.store.getState().layer)
    const before = workOf(w.store.getState().layer)
    const wasReviewed = reviewedOf(w.store.getState().layer)
    w.do(action)
    if (action.type === 'changesDismissed') {
      // Two windows that mark the changes seen at the same time keep the mark of the window that saves last, and the merge makes no
      // copy of the other. So the lower of the two must stay while the other window holds a mark of its own that is not in the file.
      const saved = reviewedOf(d.file())
      const rivals = windows.flatMap((other, j) =>
        j !== i && ownReviewed[j]! > 0 && ownReviewed[j] === reviewedOf(other.layer()) && ownReviewed[j] !== saved && ownReviewed[j] !== wasReviewed
          ? [ownReviewed[j]!]
          : [],
      )
      ownReviewed[i] = reviewedOf(w.store.getState().layer)
      needReviewed = Math.min(ownReviewed[i]!, ...rivals)
    }
    const after = workOf(w.store.getState().layer)
    // Two windows that change one card at the same time keep the change of the window that saves last, and the merge makes no copy
    // of the other. So a new place or size is contested while another window holds a change of its own to that card that is not in
    // the file yet.
    const is = cardsOf(w.store.getState().layer)
    for (const card of new Set([...was.keys(), ...is.keys()])) {
      const value = is.get(card) ?? 'none'
      if ((was.get(card) ?? 'none') === value) continue
      ownLayout[i]!.set(card, value)
      const others = windows.flatMap((other, j) => (j === i ? [] : [[j, cardsOf(other.store.getState().layer).get(card) ?? 'none'] as const]))
      const saved = cardsOf(d.file()).get(card) ?? 'none'
      const rivals = others.flatMap(([j, theirs]) =>
        ownLayout[j]!.get(card) === theirs && theirs !== (was.get(card) ?? 'none') && theirs !== saved && theirs !== 'none' ? [theirs] : [],
      )
      if (rivals.length > 0 && value !== 'none') contested.set(value, rivals)
    }
    for (const t of after) {
      if (!written.has(t)) written.set(t, i)
      // A place or a size that a user gives a card again is the user's work again.
      else if (!before.has(t) && !textsOf(w.store.getState().layer).has(t)) takenAway.delete(t)
    }
    // A user who moves or resizes a card takes away every place or size that any window gave it before, also one that this window
    // never saw: two windows that move one card keep the move of one of them, and the merge makes no copy of the other.
    const changed = Object.keys(action.type === 'cardsMoved' ? action.positions : {}).map((id) => `at ${id} `)
    if (action.type === 'cardResized') changed.push(`size ${action.id} `)
    if (action.type === 'layoutTidied') changed.push('at ', 'size ')
    for (const t of written.keys()) if (!after.has(t) && changed.some((start) => t.startsWith(start))) takenAway.add(t)
    for (const t of before) {
      if (after.has(t)) continue
      takenAway.add(t)
      if (process.env.STRICT && action.type === 'undo' && written.get(t) !== i)
        throw new Error(`seed ${seed}: an undo of ${i} took ${t} of the other\n${log.join('\n')}`)
    }
  }
  const text = (i: number) => `${'ABC'[i]}${++count}`

  /** How often a program put an older file back. */
  let rollbacks = 0
  /** How often a program took layer.json away. */
  let removals = 0
  for (let step = 0; step < STEPS; step++) {
    const i = pick(3)
    const w = windows[i]!
    const { line } = w
    const choice = pick(29)
    const note = one(w.layer().notes)
    const mark = one(w.layer().marks)
    log.push(`${step}: ${'ABC'[i]} ${choice} ${JSON.stringify(w.notes())} file ${JSON.stringify(d.file()?.notes.map((n) => n.text))}`)
    if (line.asleep && (choice < 17 || choice > 19)) {
      if (choice < 4) wakes[i]!()
    } else if (choice <= 3) acts(i, newNote(text(i)))
    else if (choice <= 6 && note) acts(i, { type: 'noteEdited', id: note.id, text: text(i), now })
    else if (choice === 7 && note) acts(i, { type: 'noteDeleted', id: note.id })
    else if (choice === 8) acts(i, { type: 'undo' })
    else if (choice === 9) acts(i, { type: 'redo' })
    else if (choice === 10) acts(i, { type: 'cardsMoved', positions: { [one([card!, card2!])!.id]: { x: pick(500), y: pick(500) } } })
    else if (choice === 11) {
      const id = nextId('mark')
      const sticky: Mark = { id, kind: 'sticky', x: 1, y: 2, width: 200, height: 100, text: text(i), createdAt: now.toISOString() }
      acts(i, { type: 'markAdded', mark: sticky })
    } else if (choice === 12 && mark?.kind === 'sticky') acts(i, { type: 'markChanged', id: mark.id, mark: { ...mark, text: text(i) } })
    else if (choice === 13 && mark) acts(i, { type: 'markDeleted', id: mark.id })
    else if (choice === 14) line.fail = one([undefined, undefined, 'before', 'after'] as const)
    else if (
      choice === 15 &&
      w.save().kind === 'saved' &&
      !w.store.getState().toKeep &&
      d.file() &&
      [...workOf(w.layer())].every((t) => workOf(d.file()).has(t)) &&
      reviewedOf(d.file()) >= reviewedOf(w.layer())
    ) {
      // A reload. Nothing waits to be saved, and nobody deleted the file or put back one that lacks the work of this page.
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
      windows.every((x) => JSON.stringify(windows[0]!.notes()) === JSON.stringify(x.notes()))
    ) {
      const onDisk = textsOf(d.file())
      if (windows.every((x) => [...textsOf(x.layer())].every((t) => onDisk.has(t)) && textsOf(x.layer()).size === onDisk.size)) {
        d.disk.files.delete(FILES.layer)
        removals++
      }
    } else if (choice === 26 && !process.env.NO_ROLLBACK) {
      const older = one(d.writes)
      if (older) {
        await d.disk.write(FILES.layer, older)
        const shown = new Set(windows.flatMap((x) => [...workOf(x.layer())]))
        const there = held()
        // What no page knew, and only the file held, is gone with the file.
        for (const t of written.keys()) if (!shown.has(t) && !there.has(t)) takenAway.add(t)
        if (Math.max(...windows.map((x) => reviewedOf(x.layer()))) < needReviewed) needReviewed = Math.min(needReviewed, reviewedHeld())
        rollbacks++
        log.push('older file')
      }
    } else if (choice === 20) {
      acts(i, { type: 'linkAdded', from: card!.id, to: card2!.id, label: text(i), id: nextId('link'), now })
    } else if (choice === 21) {
      const l = one(w.layer().links)
      if (l) acts(i, { type: 'linkEdited', id: l.id, change: { label: text(i) } })
    } else if (choice === 22) {
      const l = one(w.layer().links)
      if (l) acts(i, { type: 'linkDeleted', id: l.id })
    } else if (choice === 23) {
      acts(i, { type: 'layoutTidied' })
    } else if (choice === 24) {
      acts(i, { type: 'cardResized', id: card!.id, size: { width: 200 + pick(200), height: 100 + pick(100) } })
    } else if (choice === 25) {
      const all = [...w.layer().notes, ...w.layer().links]
      const it = one(all)
      if (it) {
        const next = {
          ...(JSON.parse(refundRaw) as object),
          revision: ++revision,
          responses: {
            respondsTo: 'fb-000001',
            items: [{ feedbackId: it.id, status: one(['adopted', 'declined', 'answered'])!, changed: one([[], [card!.id]])!, text: 'ok' }],
          },
        }
        await d.disk.write(FILES.board, JSON.stringify(next))
      }
    } else if (choice === 27) {
      const answer = one(w.layer().answers.filter((a) => !w.layer().kept.includes(a.id)))
      if (answer) acts(i, { type: 'answerKept', id: answer.id })
    } else if (choice === 28) acts(i, { type: 'changesDismissed' })
    else if (choice === 19) window.dispatchEvent(new Event('focus'))
    check()
    await pass(one([0, 5, 60, 260, 450, 900, 2300])!)
    check()
    d.copies().forEach((name) => seen.add(name))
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
  if (writes > 20) throw new Error(`seed ${seed}: ${writes} writes for the last two notes\n${log.join('\n')}`)
  await pass(60_000)
  if (d.writes.length - before !== writes) throw new Error(`seed ${seed}: still writes after a minute\n${log.join('\n')}`)
  const file = d.file()!
  for (const w of windows) {
    expect(w.save(), `seed ${seed}\n${log.join('\n')}`).toEqual({ kind: 'saved', where: 'folder' })
    expect(JSON.parse(JSON.stringify(w.layer())), `seed ${seed}\n${log.join('\n')}`).toEqual(file)
  }
  // Not a race of its own: the file holds what neither user took away, next to what went to a copy.
  check()
  // A doubt costs a copy, and the same text is kept once, so the copies do not run away: at most one for each step of the history.
  const own = d.copies().filter((name) => !preloads.has(name))
  expect(own.length, `seed ${seed}: copies`).toBeLessThanOrEqual(STEPS)
  // A full folder stays inside its limit: each copy of the history made room by removing an older copy whose work a newer copy holds.
  expect(d.copies().length, `seed ${seed}: copies in a full folder`).toBeLessThanOrEqual(full ? MAX_COPIES : STEPS)
  d.copies().forEach((name) => seen.add(name))
  if (full) pruned += seen.size - d.copies().length
  // The copies that the pages kept because a program changed the file, by the notices that name them.
  const outside = new Set(windows.flatMap((w) => w.said()).flatMap((said) => (OUTSIDE.exec(said) ? [OUTSIDE.exec(said)![1]!] : [])))
  // When every announcement comes at once, nothing is doubted but what a program did (an older file, a file taken away), and a
  // save that nobody was told of (its answer was lost). Each of them costs a page one copy, and a page that finds the save of
  // another window on top of an older file can doubt once more: 2 seeds of 421 (1348 and 1920 of the long run) cost a page twice.
  if (channel.kind === 'at once') {
    const causes = rollbacks + removals + d.unanswered()
    expect(
      outside.size,
      `seed ${seed}: copies of a program, ${rollbacks} rollbacks, ${removals} removals and ${d.unanswered()} saves with no answer\n${log.join('\n')}`,
    ).toBeLessThanOrEqual((causes + 1) * windows.length)
  }
  const total = totals.get(channel.kind) ?? { seeds: 0, copies: 0, most: 0 }
  totals.set(channel.kind, { seeds: total.seeds + 1, copies: total.copies + own.length, most: Math.max(total.most, own.length) })
  for (const w of windows) w.close()
}

afterAll(() => {
  if (process.env.TWO_WINDOWS_SEEDS)
    process.stdout.write(`copies by channel: ${JSON.stringify(Object.fromEntries(totals))}, removed from full folders: ${pruned}\n`)
})

describe('random histories of three windows', () => {
  it.each(Array.from({ length: 6 }, (_, part) => part))(
    'lose no note, agree in the end, and stop writing (%i)',
    { timeout: Math.max(60_000, SEEDS * 2000) },
    async (part) => {
      // A long run with `KEEP_GOING` plays every seed and names each that failed, with what it lost.
      const failed: string[] = []
      for (let seed = part + FROM; seed < SEEDS + FROM; seed += 6) {
        if (!process.env.KEEP_GOING) await play(seed)
        else await play(seed).catch((error: unknown) => failed.push(String(error).split('\n')[0]!))
      }
      expect(failed).toEqual([])
    },
  )

  it('make room in a full kept folder', () => {
    expect(pruned).toBeGreaterThan(0)
  })
})
