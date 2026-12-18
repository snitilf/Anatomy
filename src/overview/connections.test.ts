import { describe, expect, it } from 'vitest'
import { bundleGroups } from '../canvas/bundles'
import { emptyLayer } from '../layer/model'
import { allBoards } from '../layer/testBoards'
import { connectionRows, filterConnections } from './pageModel'

describe('connectionRows', () => {
  it('lists one row per connection on every board, with a kind in words', () => {
    for (const board of allBoards()) {
      const rows = connectionRows(board, emptyLayer(board.id))
      expect(rows).toHaveLength(board.relationships.length)
      for (const r of rows) expect(r.kind).toMatch(/^[A-Z]/)
    }
  })
})

describe('filterConnections', () => {
  it('keeps exactly the connections of a bundle when narrowed to its pair', () => {
    for (const board of allBoards()) {
      const layer = emptyLayer(board.id)
      const rows = connectionRows(board, layer)
      for (const pair of bundleGroups(board)) {
        const kept = filterConnections(rows, { query: '', mode: 'all' }, { a: pair.a, b: pair.b })
        expect(kept.map((r) => r.id).sort()).toEqual([...pair.connectionIds].sort())
      }
    }
  })

  it('narrows by words from either end, the label, or the kind', () => {
    const board = allBoards()[0]!
    const rows = connectionRows(board, emptyLayer(board.id))
    const first = rows[0]!
    const kept = filterConnections(rows, { query: first.label.toUpperCase(), mode: 'all' })
    expect(kept).toContain(first)
  })

  it('narrows by the pair and by the words together', () => {
    const board = allBoards().find((b) => bundleGroups(b).some((p) => p.connectionIds.length > 0))!
    const rows = connectionRows(board, emptyLayer(board.id))
    const pair = bundleGroups(board).find((p) => p.connectionIds.length > 0)!
    const inPair = filterConnections(rows, { query: '', mode: 'all' }, { a: pair.a, b: pair.b })
    const none = filterConnections(rows, { query: 'zzzz-no-such-word', mode: 'all' }, { a: pair.a, b: pair.b })
    const word = filterConnections(rows, { query: inPair[0]!.label, mode: 'all' }, { a: pair.a, b: pair.b })
    expect(none).toEqual([])
    expect(word.length).toBeGreaterThan(0)
    expect(word.length).toBeLessThanOrEqual(inPair.length)
  })
})
