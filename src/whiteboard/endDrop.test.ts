import { describe, expect, it } from 'vitest'
import { reducer, initialState, type AppState } from '../app/state'
import { emptyLayer, type Layer } from '../layer/model'
import { refundBoard } from '../layer/testBoards'
import { connectionEnds, endDropAction } from './endDrop'
import type { Scene } from './geometry'

const board = refundBoard()
const rel = board.relationships[0]!
const others = board.components.map((c) => c.id).filter((id) => id !== rel.from && id !== rel.to)
const third = others[0]!
const iso = '2026-01-01T00:00:00.000Z'
const make = { id: 'edit-abcdef', now: new Date(iso) }
const scene: Scene = { rects: Object.fromEntries(board.components.map((c, i) => [c.id, { x: i * 300, y: 0, width: 200, height: 100 }])), lines: new Map() }

function opened(layer: Layer = emptyLayer(board.id)): AppState {
  return reducer(initialState, { type: 'boardOpened', board, layer, warnings: [] })
}

const ctx = (layer: Layer) => ({ board, layer, scene, reach: 10 })

describe('dropping the end of a connection', () => {
  it('moves the end to another part', () => {
    const action = endDropAction({ id: rel.id, end: 'to' }, { at: { x: 0, y: 0 }, part: third }, ctx(emptyLayer(board.id)), make)
    expect(action).toMatchObject({ type: 'reconnected', relationshipId: rel.id, end: 'to', part: third })
    const state = reducer(opened(), action!)
    expect(connectionEnds(board, state.layer!, rel.id)).toEqual({ from: rel.from, to: third })
  })

  it('does nothing on empty space, on the same part, or on the part at the other end', () => {
    const layer = emptyLayer(board.id)
    const ref = { id: rel.id, end: 'to' } as const
    expect(endDropAction(ref, { at: { x: 0, y: 0 } }, ctx(layer), make)).toBeUndefined()
    expect(endDropAction(ref, { at: { x: 0, y: 0 }, part: rel.to }, ctx(layer), make)).toBeUndefined()
    expect(endDropAction(ref, { at: { x: 0, y: 0 }, part: rel.from }, ctx(layer), make)).toBeUndefined()
  })

  it('removes the edit when the end goes back to the original part, as one step of undo', () => {
    const moved = reducer(opened(), endDropAction({ id: rel.id, end: 'to' }, { at: { x: 0, y: 0 }, part: third }, ctx(emptyLayer(board.id)), make)!)
    const back = endDropAction({ id: rel.id, end: 'to' }, { at: { x: 0, y: 0 }, part: rel.to }, ctx(moved.layer!), make)
    const state = reducer(moved, back!)
    expect(state.layer!.reconnects).toEqual([])
    expect(reducer(state, { type: 'undo' }).layer!.reconnects).toHaveLength(1)
  })
})
