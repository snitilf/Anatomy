import { describe, expect, it } from 'vitest'
import { allBoards, refundBoard } from '../layer/testBoards'
import { bundleWords } from '../canvas/bundleWords'
import { bundleGroups } from '../canvas/bundles'
import { trailOf } from './crumbs'
import { bundleSelection } from './boardState'

describe('trailOf', () => {
  it('names the group and the part of a selected part', () => {
    const board = refundBoard()
    const part = board.components.find((c) => c.group !== undefined)!
    const place = board.groups.findIndex((g) => g.id === part.group)
    const group = board.groups[place]!
    expect(trailOf(board, { type: 'component', id: part.id })).toEqual({
      group: { id: group.id, label: group.label, hue: (place % 4) + 1 },
      last: { label: part.label, kind: 'part' },
    })
  })

  it('names only the line for a connection', () => {
    const board = refundBoard()
    const line = board.relationships[0]!
    expect(trailOf(board, { type: 'relationship', id: line.id })).toEqual({ last: { label: line.label, kind: 'line' } })
  })

  it('has nothing for the board, a drawing, or something that is gone', () => {
    const board = refundBoard()
    expect(trailOf(board, { type: 'board' })).toBeUndefined()
    expect(trailOf(board, { type: 'mark', id: 'mark-aaaaaa' })).toBeUndefined()
    expect(trailOf(board, { type: 'component', id: 'nope' })).toBeUndefined()
  })

  it('works for every part and connection of every board', () => {
    for (const board of allBoards()) {
      for (const c of board.components) expect(trailOf(board, { type: 'component', id: c.id })?.last.label).toBe(c.label)
      for (const r of board.relationships) expect(trailOf(board, { type: 'relationship', id: r.id })?.last.label).toBe(r.label)
    }
  })

  it('names the pair of a selected bundle, and has nothing when the pair is gone', () => {
    const board = refundBoard()
    const pair = bundleGroups(board)[0]!
    expect(trailOf(board, bundleSelection(pair.a, pair.b))).toEqual({ last: { label: bundleWords(board, pair).title, kind: 'bundle' } })
    expect(trailOf(board, bundleSelection('group:nope', 'group:nada'))).toBeUndefined()
  })
})
