import { beforeAll, describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { previewFeedback, solveMap } from '../feedback/build'
import { mergeLayers } from '../layer/merge'
import { emptyLayer, type Layer, type Mark, type Response } from '../layer/model'
import { adoptedNow, roundApproved } from '../layer/round'
import { wasSent } from '../layer/status'
import { serializeLayer } from '../layer/stored'
import { readLayer } from '../layer/upgrade'
import onePartText from '../../e2e/fixtures/one-part.board.json?raw'
import { parseBoard } from '../board/validate'
import { clone } from '../test/testBoards'
import { loadBoardCode } from './boardCode'
import { initialState, reducer, type Action, type AppState } from './state'

/*
 * Random histories of two windows of one folder, with an agent that answers what was sent. Every drawing that was ever made is
 * on the map or in the archive at every moment, in each window and in the file, unless the user deleted it: by Delete, by Delete
 * in the archive, or by the undo of a step that put it on the map. A drawing that a new revision takes off the map was sent as it
 * is, and is listed with the answers of the round.
 */

beforeAll(async () => {
  await loadBoardCode()
})

const SERIES = 1000
const STEPS = 30
const now = new Date('2026-11-28T10:00:00.000Z')
/** The smallest board, so the time of a run goes into the histories and not into laying out parts. */
const parsed = parseBoard(onePartText)
if (!parsed.ok) throw new Error('the board is invalid')
const first = parsed.board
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
const reached = { left: 0, restored: 0, keptOnMap: 0, undone: 0, merged: 0 }

function play(seed: number) {
  const next = random(seed)
  const int = (n: number) => Math.floor(next() * n)
  const one = <T>(list: readonly T[]): T | undefined => list[int(list.length)]
  const log: string[] = []
  const fail = (what: string) => {
    throw new Error(`seed ${seed}: ${what}\n${log.join('\n')}`)
  }

  /** The latest board in the folder, and the feedback the agent answers. */
  let board: Board = first
  let feedback: { id: string; items: string[] } | undefined
  let file = serializeLayer(emptyLayer(first.id))
  /** The file as it reads, kept while it says the same: reading it is most of the time of a run. */
  let last: { text: string; layer: Layer } | undefined
  const fileLayer = () => {
    if (last?.text === file) return last.layer
    const read = readLayer(JSON.parse(file), board)
    last = { text: file, layer: read.ok ? read.layer : fail('the file does not read') }
    return last.layer
  }
  const open = (from: AppState): AppState => reducer(from, { type: 'boardOpened', board, warnings: [], previous: from.board, now })
  const opened = (): Window => {
    const layer = fileLayer()
    return { state: reducer(initialState, { type: 'boardOpened', board, layer, warnings: [], now }), base: layer }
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
  const windows = [opened(), opened()]

  const made = new Set<string>()
  const deleted = new Set<string>()
  /** The drawings each window and the file held after the last step. */
  const held = [new Set<string>(), new Set<string>(), new Set<string>()]
  let count = 0

  for (let step = 0; step < STEPS; step++) {
    const at = int(2)
    const w = windows[at]!
    const layer = w.state.layer!
    const act = (action: Action) => void (w.state = reducer(w.state, action))
    const op = one([
      ...['draw', 'draw', 'draw', 'change', 'send', 'send', 'send', 'answer', 'answer', 'answer', 'revision', 'open', 'open', 'open', 'open'],
      ...['restore', 'restore', 'restore', 'restore', 'keep', 'dismiss', 'delete', 'drop', 'undo', 'redo', 'reload', 'sync', 'sync', 'sync', 'approve'],
    ])!
    log.push(`${step}: ${'AB'[at]} ${op}`)
    let stepBack = false
    if (op === 'draw') {
      const id = `mark-${String(++count).padStart(6, '0')}`
      const note = one([undefined, `words ${count}`])
      const made_ = { id, createdAt: now.toISOString(), ...(note ? { note } : {}) }
      const mark: Mark = one([
        { ...made_, kind: 'ellipse' as const, x: int(400), y: int(400), width: 3000, height: 3000 },
        {
          ...made_,
          kind: 'stroke' as const,
          points: [
            { x: int(400), y: 0 },
            { x: int(400), y: 900 },
          ],
        },
        { ...made_, kind: 'arrow' as const, from: { x: int(400), y: 0.5 }, to: { x: int(400) + 0.5, y: 300 }, note: `goes ${count}` },
      ])!
      act({ type: 'markAdded', mark })
      if (w.state.layer!.marks.some((m) => m.id === id)) made.add(id)
    } else if (op === 'change') {
      const mark = one(layer.marks)
      if (mark) act({ type: 'markChanged', id: mark.id, mark: { ...mark, note: `words ${++count}` } })
    } else if (op === 'send') {
      const { sent, feedback: told } = previewFeedback(w.state.board!, layer, scene)
      const id = `feedback-${String(++count).padStart(6, '0')}`
      feedback = { id, items: told.items.map((i) => i.id) }
      act({ type: 'feedbackSent', sent: { ...sent, feedbackId: id } })
    } else if (op === 'answer' || op === 'revision') {
      const revised = clone(board)
      revised.revision++
      if (op === 'revision' || next() < 0.2) revised.components[0]!.summary = `Summary of revision ${revised.revision}.`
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
      if (entry && w.state.layer!.marks.some((m) => m.id === entry.item.id)) reached.restored++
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
        if (!mark || !wasSent(layer, mark)) fail(`${e.item.id} left the map, and was not sent as it is`)
        if (!shown.has(e.item.id)) fail(`${e.item.id} left the map, and is not listed with the answers`)
        // Only a revision that was approved before this open, here or in the other window, lists it under Done.
        if (roundApproved(current.state.board, after) && !roundApproved(current.state.board, layer)) fail(`${e.item.id} left the map, and is not new`)
      }
      reached.left += gone.length
      reached.keptOnMap += after.marks.filter((m) => after.answers.some((a) => a.id === m.id) && !wasSent(after, m)).length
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
