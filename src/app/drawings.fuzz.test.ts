import { beforeAll, describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { previewFeedback, solveMap } from '../feedback/build'
import { fingerprintItem } from '../layer/fingerprint'
import { mergeLayers } from '../layer/merge'
import { emptyLayer, type Layer, type Mark, type Response } from '../layer/model'
import { adoptedNow, roundApproved } from '../layer/round'
import { serializeLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import { placeCards } from '../layout/cards'
import { clone, refundBoard } from '../test/testBoards'
import { loadBoardCode } from './boardCode'
import { initialState, reducer, type Action, type AppState } from './state'

/*
 * Random histories of two windows of one folder, with an agent that answers what was sent. Every drawing that was ever made is
 * on the map or in the archive at every moment, in each window and in the file, unless the user deleted it: by Delete, by Delete
 * in the archive, or by the undo of a step that put it on the map.
 *
 * A drawing leaves the map for a new answer to the last send, only as the user had it in that send, and it is listed with the
 * answers of the round. The app moves drawings, with a regrouped part or by Tidy layout, and that changes nothing of this. A
 * drawing that was put back stays when the board opens again.
 */

beforeAll(async () => {
  await loadBoardCode()
})

const SERIES = 1000
const STEPS = 30
const now = new Date('2026-11-28T10:00:00.000Z')
/** A small board with groups. Every part has a place, so no run is spent on laying a board out again for each revision. */
const first = refundBoard()
first.components.forEach((c, i) => (c.position = { x: (i % 3) * 400, y: Math.floor(i / 3) * 300 }))
/** The map that drawings are read against when they are sent. It is solved once: what they touch is not what is tested here. */
const scene = solveMap(first, emptyLayer(first.id)).scene

/** mulberry32, so a failing series can be run again. */
function random(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Window {
  state: AppState
  /** The layer that this window and the file last shared. */
  base: Layer
}

const onMap = (l: Layer) => l.marks.map((m) => m.id)
const archived = (l: Layer) => l.archive.map((e) => e.item.id)
const drawingsIn = (l: Layer) => new Set([...onMap(l), ...archived(l)])

/** What the runs did, so a run that stopped reaching a case fails. */
const reached = { left: 0, moved: 0, leftMoved: 0, restored: 0, keptOnMap: 0, undone: 0, merged: 0 }

function play(seed: number) {
  const next = random(seed)
  const int = (n: number) => Math.floor(next() * n)
  const one = <T>(list: readonly T[]): T | undefined => list[int(list.length)]
  const log: string[] = []
  const fail = (what: string) => {
    throw new Error(`seed ${seed}: ${what}\n${log.join('\n')}`)
  }

  /**
   * What the user made of a drawing, by the fingerprint of the mark that holds it. A step of the user makes a new one, and a move
   * by the app hands it on.
   */
  const versions = new Map<string, number>()
  const versionOf = (mark: Mark) => versions.get(fingerprintItem(mark))
  const userMade = (mark: Mark | undefined) => mark && versions.set(fingerprintItem(mark), ++count)
  const moved = new Set<string>()
  /** What the app did to the marks of a layer: each is still what the user made of it. */
  const appMoved = (before: readonly Mark[], after: Layer) => {
    for (const mark of after.marks) {
      const was = before.find((m) => m.id === mark.id)
      if (!was || fingerprintItem(was) === fingerprintItem(mark)) continue
      const version = versionOf(was)
      if (version !== undefined) versions.set(fingerprintItem(mark), version)
      moved.add(mark.id)
      reached.moved++
    }
  }
  /** The version of each drawing that each send held. */
  const wentOut = new Map<string, Map<string, number | undefined>>()
  /** The latest board in the folder, and the feedback the agent answers. */
  let board: Board = first
  const sends: { id: string; items: string[] }[] = []
  /** The next steps of a round that one window is in the middle of. Other steps come between them. */
  let round: { at: number; ops: string[] } = { at: 0, ops: [] }
  let file = serializeLayer(emptyLayer(first.id))
  /** The file as it reads, kept while it says the same: reading it is most of the time of a run. */
  let last: { text: string; layer: Layer } | undefined
  const fileLayer = () => {
    if (last?.text === file) return last.layer
    const read = readLayer(JSON.parse(file), board)
    last = { text: file, layer: read.ok ? read.layer : fail('the file does not read') }
    return last.layer
  }
  const open = (from: AppState): AppState => {
    const to = reducer(from, { type: 'boardOpened', board, warnings: [], previous: from.board, now })
    appMoved(from.layer!.marks, to.layer!)
    return to
  }
  const opened = (): Window => {
    const layer = fileLayer()
    const state = reducer(initialState, { type: 'boardOpened', board, layer, warnings: [], now })
    appMoved(layer.marks, state.layer!)
    return { state, base: layer }
  }
  /** A save, or the read of what the other window saved: the real merge, and what the page does with it. */
  const sync = (w: Window) => {
    const mine = w.state.layer!
    const merged = mergeLayers(w.base, mine, fileLayer())
    if (!merged.ok) return
    file = serializeLayer(merged.layer)
    w.state = reducer(w.state, { type: 'layerMerged', base: mine, theirs: merged.layer, merge: mergeLayers })
    w.base = merged.layer
    reached.merged++
  }
  let count = 0
  const windows = [opened(), opened()]

  const made = new Set<string>()
  const deleted = new Set<string>()
  /** The drawings each window and the file held after the last step. */
  const held = [new Set<string>(), new Set<string>(), new Set<string>()]

  for (let step = 0; step < STEPS; step++) {
    const told = round.ops.length > 0 && next() < 0.7
    const at = told ? round.at : int(2)
    const w = windows[at]!
    const layer = w.state.layer!
    const act = (action: Action) => void (w.state = reducer(w.state, action))
    const op = told
      ? round.ops.shift()!
      : one([
          ...['round', 'round', 'round', 'draw', 'draw', 'change', 'nudge', 'send', 'answer', 'answer', 'revision', 'regroup'],
          ...['open', 'open', 'open', 'card', 'tidy'],
          ...['restore', 'restore', 'restore', 'keep', 'dismiss', 'delete', 'drop', 'undo', 'redo', 'reload', 'sync', 'sync', 'sync', 'approve'],
        ])!
    log.push(`${step}: ${'AB'[at]} ${op}`)
    let stepBack = false
    if (op === 'round') {
      // Draw and send, then maybe something in between, then the answer.
      const between = one([[], ['tidy'], ['card'], ['regroup', 'open'], ['change'], ['change', 'send'], ['send']])!
      round = { at, ops: ['card', 'draw', 'send', ...between, 'answer', 'open', 'restore'] }
    } else if (op === 'draw') {
      const id = `mark-${String(++count).padStart(6, '0')}`
      const note = one([undefined, `words ${count}`])
      const made_ = { id, createdAt: now.toISOString(), ...(note ? { note } : {}) }
      // Over a card, so it goes where the app moves that card.
      const part = one(w.state.board!.components.slice(0, 2))!.id
      const card = placeCards(w.state.board!, layer)[part]!
      const [x, y] = [card.x + int(40), card.y + int(40)]
      const to = { x: x + 100.5, y: y + 0.5 }
      const on = { type: 'component' as const, id: part, at: { x: 0.5, y: 0.5 } }
      const mark: Mark = one<Mark>([
        { ...made_, kind: 'ellipse', x, y, width: 90, height: 60 },
        {
          ...made_,
          kind: 'stroke',
          points: [
            { x, y },
            { x: x + 90, y: y + 30 },
          ],
        },
        { ...made_, kind: 'arrow', from: { x: x + 0.5, y: y + 0.5 }, to, note: `goes ${count}` },
        { ...made_, kind: 'arrow', from: { x, y, on }, to, note: `from ${count}` },
      ])!
      act({ type: 'markAdded', mark })
      const added = w.state.layer!.marks.find((m) => m.id === id)
      userMade(added)
      if (added) made.add(id)
    } else if (op === 'change' || op === 'nudge') {
      // New words, or a move by hand.
      const mark = one(layer.marks)
      if (mark) {
        const along = <P extends { x: number }>(p: P): P => ({ ...p, x: p.x + 7 })
        const next: Mark =
          op === 'change'
            ? { ...mark, note: `words ${++count}` }
            : mark.kind === 'ellipse'
              ? along(mark)
              : mark.kind === 'stroke'
                ? { ...mark, points: mark.points.map(along) }
                : { ...mark, to: along(mark.to) }
        act({ type: 'markChanged', id: mark.id, mark: next })
        const changed = w.state.layer!.marks.find((m) => m.id === mark.id)
        if (changed && fingerprintItem(changed) !== fingerprintItem(mark)) userMade(changed)
      }
    } else if (op === 'card' || op === 'tidy') {
      // A card that the user moves takes the arrows that stick to it, and Tidy layout takes what is drawn over a card.
      const part = one(w.state.board!.components.slice(0, 2))!.id
      const card = placeCards(w.state.board!, layer)[part]!
      act(op === 'tidy' ? { type: 'layoutTidied' } : { type: 'cardsMoved', positions: { [part]: { x: card.x + 200 + int(300), y: card.y + int(300) } } })
      appMoved(layer.marks, w.state.layer!)
    } else if (op === 'send') {
      const { sent, feedback } = previewFeedback(w.state.board!, layer, scene)
      const id = `feedback-${String(++count).padStart(6, '0')}`
      sends.push({ id, items: feedback.items.map((i) => i.id) })
      wentOut.set(id, new Map(layer.marks.flatMap((m) => (sent.items.some((s) => s.id === m.id) ? [[m.id, versionOf(m)] as const] : []))))
      act({ type: 'feedbackSent', sent: { ...sent, feedbackId: id } })
    } else if (op === 'answer' || op === 'revision' || op === 'regroup') {
      const revised = clone(board)
      revised.revision++
      if (op === 'revision' || next() < 0.2) revised.components[0]!.summary = `Summary of revision ${revised.revision}.`
      if (op === 'regroup') {
        const part = one(revised.components.slice(0, 2))!
        part.group = one(revised.groups.filter((g) => g.id !== part.group))!.id
        part.position = { x: part.position!.x + 150 + int(200), y: part.position!.y + int(200) }
      }
      // Now and then the agent still answers the send before the last one.
      const feedback = next() < 0.2 ? sends.at(-2) : sends.at(-1)
      if (op === 'answer' && feedback) {
        // As `apply` does: more answers to the same feedback join the ones before.
        const before = board.responses?.respondsTo === feedback.id ? board.responses.items : []
        const items = feedback.items.filter(() => next() < 0.7)
        const added = items.map((feedbackId) => {
          const status: Response['status'] = one(['adopted', 'declined', 'answered'])!
          return { feedbackId, status, text: `answer ${++count}`, changed: one([[], [first.components[0]!.id]])! }
        })
        revised.responses = { respondsTo: feedback.id, items: [...before.filter((b) => !items.includes(b.feedbackId)), ...added] }
      }
      board = revised
    } else if (op === 'open') {
      w.state = open(w.state)
    } else if (op === 'restore') {
      const entry = one(layer.archive)
      if (entry) act({ type: 'archiveRestored', id: entry.item.id })
      if (entry && w.state.layer!.marks.some((m) => m.id === entry.item.id)) {
        reached.restored++
        appMoved([entry.item as Mark], w.state.layer!)
        // It stays when the board opens again, unless the board answers another send than the one it left with.
        const again = open(w.state).layer!
        if (board.responses?.respondsTo === entry.response.respondsTo && !onMap(again).includes(entry.item.id))
          fail(`${entry.item.id} was put back, and left again`)
      }
    } else if (op === 'keep') {
      const answer = one(layer.answers)
      if (answer) act({ type: 'answerKept', id: answer.id })
    } else if (op === 'dismiss') {
      const answer = one(layer.answers.filter((a) => layer.marks.some((m) => m.id === a.id)))
      if (answer) act({ type: 'itemsArchived', answers: [answer], now })
    } else if (op === 'delete') {
      const mark = one(layer.marks)
      if (mark) {
        deleted.add(mark.id)
        act({ type: 'markDeleted', id: mark.id })
      }
    } else if (op === 'drop') {
      const entry = one(layer.archive)
      if (entry) {
        deleted.add(entry.item.id)
        act({ type: 'archiveDropped', id: entry.item.id })
      }
    } else if (op === 'undo' || op === 'redo') {
      stepBack = true
      act({ type: op })
    } else if (op === 'reload') {
      sync(w)
      windows[at] = opened()
    } else if (op === 'sync') sync(w)
    else act({ type: 'roundApproved' })

    const current = windows[at]!
    const after = current.state.layer!

    if (op === 'open') {
      const was = new Set(archived(layer))
      const gone = after.archive.filter((e) => e.type === 'mark' && !was.has(e.item.id))
      const shown = new Set(adoptedNow(current.state.board!, after).map((e) => e.item.id))
      for (const e of gone) {
        const mark = layer.marks.find((m) => m.id === e.item.id)
        const out = wentOut.get(e.response.respondsTo)?.get(e.item.id)
        if (e.response.respondsTo !== layer.sent?.feedbackId) fail(`${e.item.id} left for an answer to an older send`)
        if (!mark || out === undefined || out !== versionOf(mark)) fail(`${e.item.id} left the map, and was not sent as it is`)
        if (moved.has(e.item.id)) reached.leftMoved++
        if (!shown.has(e.item.id)) fail(`${e.item.id} left the map, and is not listed with the answers`)
        // Only a revision that was approved before this open, here or in the other window, lists it under Done.
        if (roundApproved(current.state.board, after) && !roundApproved(current.state.board, layer)) fail(`${e.item.id} left the map, and is not new`)
      }
      reached.left += gone.length
      // A drawing that the last send held as it is now, with a new answer to that send, has left.
      const { responses } = current.state.board!
      for (const mark of after.marks) {
        const known = layer.answers.find((a) => a.id === mark.id)
        if (!responses?.items.some((r) => r.feedbackId === mark.id) || !onMap(layer).includes(mark.id)) continue
        if (responses.respondsTo !== after.sent?.feedbackId || known?.response.respondsTo === responses.respondsTo) continue
        const out = wentOut.get(responses.respondsTo)?.get(mark.id)
        if (out !== undefined && out === versionOf(mark)) fail(`${mark.id} was sent as it is and answered, and stayed`)
        reached.keptOnMap++
      }
    }

    const holders = [windows[0]!.state.layer!, windows[1]!.state.layer!, fileLayer()]
    holders.forEach((l, i) => {
      const holds = drawingsIn(l)
      for (const id of held[i]!) {
        if (holds.has(id)) continue
        // An undo takes a drawing off the map only: what is in the archive was put there by an answer or by Dismiss.
        if (stepBack && i === at && onMap(layer).includes(id)) {
          deleted.add(id)
          reached.undone++
        }
        if (!deleted.has(id)) fail(`${['A', 'B', 'the file'][i]} lost ${id}`)
      }
      held[i] = holds
    })
    for (const id of made) if (!deleted.has(id) && !holders.some((l) => drawingsIn(l).has(id))) fail(`${id} is nowhere`)
  }

  // Both save until they agree, and the file holds every drawing that the user did not delete.
  for (const w of [...windows, ...windows]) sync(w)
  const holds = drawingsIn(fileLayer())
  for (const id of made) if (!deleted.has(id) && !holds.has(id)) fail(`the file ends without ${id}`)
}

describe('random histories of drawings and answers', () => {
  it('lose no drawing', { timeout: 60_000 }, () => {
    for (let seed = 0; seed < SERIES; seed++) play(seed)
    for (const [what, n] of Object.entries(reached)) expect(n, what).toBeGreaterThan(50)
  })
})
