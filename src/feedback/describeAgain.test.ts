import { beforeAll, describe, expect, it } from 'vitest'
import { loadBoardCode } from '../app/boardCode'
import { initialState, reducer, type Action, type AppState } from '../app/state'
import type { Board } from '../board/schema'
import type { Layer } from '../layer/model'
import type { Rect } from '../layout/geometry'
import { allBoards, clone } from '../test/testBoards'
import { markedLayer } from '../test/testLayers'
import { must } from '../util/must.ts'
import type { Scene } from '../whiteboard/geometry'
import { describeMarkFor, previewFeedback, solveMap } from './build'

const now = new Date('2026-05-01T10:00:00.000Z')

beforeAll(async () => {
  await loadBoardCode()
})

/** Every drawing as it is read now, and as a map that nothing was read against yet has it. */
function sameAsFresh(board: Board, layer: Layer, scene: Scene, after: string): void {
  const fresh = structuredClone(scene)
  const held = previewFeedback(board, layer, scene)
  expect(held, after).toEqual(previewFeedback(board, layer, fresh))
  for (const mark of layer.marks) expect(describeMarkFor(board, layer, mark, scene), `${mark.id} ${after}`).toEqual(describeMarkFor(board, layer, mark, fresh))
}

/** The next revision: a part has a new name, a part is new, and the last connection is gone. */
function revised(board: Board): Board {
  const next = clone(board)
  next.revision++
  next.components[0]!.label = 'A new name'
  next.components.push({
    ...clone(next.components[1]!),
    id: 'brand-new',
    label: 'Brand new',
  })
  next.relationships.pop()
  return next
}

/** The cards moved by the same way, as a drop does. */
const moved = (rects: Readonly<Record<string, Rect>>, ids: readonly string[], dx: number, dy: number): Action => ({
  type: 'cardsMoved',
  positions: Object.fromEntries(ids.map((id) => [id, { x: must(rects[id]).x + dx, y: must(rects[id]).y + dy }])),
})

describe('what a drawing says after a change is what a map read for the first time says', () => {
  it('holds after every kind of change, one after the other, on every board', () => {
    for (const board of allBoards()) {
      const marked = markedLayer(board)
      const [ring, crossing] = [must(marked.marks[0]), must(marked.marks[2])]
      const part = must(board.components[0]).id
      const group = board.groups[0]?.id
      const together = board.components.filter((c) => (group === undefined ? c.id !== part : c.group === group)).map((c) => c.id)

      let state: AppState = reducer(initialState, {
        type: 'boardOpened',
        board,
        warnings: [],
      })
      // The cards and the drawings of the layer, so that each drawing is on what it was made for.
      state = reducer(state, {
        type: 'cardsMoved',
        positions: marked.positions,
      })
      for (const mark of marked.marks) state = reducer(state, { type: 'markAdded', mark })
      let { scene } = solveMap(must(state.board), must(state.layer))
      sameAsFresh(must(state.board), must(state.layer), scene, 'when it is drawn')

      /** The map is a new object when the board or the place or size of a card changed, as on the screen, and else the one there was. */
      const change = (what: string, action: Action): void => {
        const was = state
        state = reducer(state, action)
        expect(state.layer, `${what} changes something`).not.toBe(was.layer)
        const [layer, before] = [must(state.layer), must(was.layer)]
        const still = state.board === was.board && layer.positions === before.positions && layer.sizes === before.sizes
        // The notes are read once more with the new board and the old map, before the map hands on its lines.
        sameAsFresh(must(state.board), layer, scene, `${what}, before the map`)
        if (!still) ({ scene } = solveMap(must(state.board), layer))
        sameAsFresh(must(state.board), layer, scene, what)
      }
      const said = () => describeMarkFor(must(state.board), must(state.layer), ring, scene)

      const first = said()
      change('after a drop of a card', moved(scene.rects, [part], 900, 700))
      expect(said()).not.toEqual(first)
      change('after an undo', { type: 'undo' })
      expect(said()).toEqual(first)
      change('after a redo', { type: 'redo' })
      expect(said()).not.toEqual(first)
      change('after a drop of a group', moved(scene.rects, together, -500, 300))
      change('after a resize', {
        type: 'cardResized',
        id: part,
        size: { width: 420, height: 260 },
      })
      change('after an edit of a drawing', {
        type: 'markChanged',
        id: crossing.id,
        mark: { ...crossing, note: 'Why here?' },
      })
      change('after a drawing is moved', {
        type: 'markChanged',
        id: ring.id,
        mark: { ...ring, x: 0, y: 0 } as typeof ring,
      })
      change('after a drawing is deleted', {
        type: 'markDeleted',
        id: crossing.id,
      })
      change('after the deletion is undone', { type: 'undo' })
      change('after Tidy layout', { type: 'layoutTidied' })
      change('after a new revision', {
        type: 'boardOpened',
        board: revised(board),
        warnings: [],
      })
      change('after a note', {
        type: 'noteAdded',
        kind: 'note',
        text: 'Why?',
        target: { type: 'board' },
        id: 'note-aaaaaa',
        now,
      })
    }
  })
})
