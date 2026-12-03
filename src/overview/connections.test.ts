import { describe, expect, it } from 'vitest'
import { bundleGroups } from '../canvas/bundles'
import { emptyLayer } from '../layer/model'
import { allBoards } from '../layer/testBoards'
import { connectionRows, filterConnections } from './pageModel'

describe('connectionRows', () => {
  it('lists one row per connection and link on every board, with a kind in words', () => {
    for (const board of allBoards()) {
      const rows = connectionRows(board, emptyLayer(board.id))
      expect(rows).toHaveLength(board.relationships.length)
      for (const r of rows) expect(r.kind).toMatch(/^[A-Z]/)
    }
  })

  it('marks the links the user drew as theirs', () => {
    const board = allBoards()[0]!
    const [from, to] = board.components
    const layer = { ...emptyLayer(board.id), links: [{ id: 'link-1', from: from!.id, to: to!.id, label: '' }] }
    const rows = connectionRows(board, layer as never)
    const mine = rows.filter((r) => r.mine)
    expect(mine).toHaveLength(1)
    expect(mine[0]!.kind).toBe('Your link')
    expect(mine[0]!.label).toBe('Link')
  })
})

describe('filterConnections', () => {
  it('keeps exactly the connections of a bundle when narrowed to its pair', () => {
    for (const board of allBoards()) {
      const layer = emptyLayer(board.id)
      const rows = connectionRows(board, layer)
      for (const pair of bundleGroups(board, [], [], [])) {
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
    const board = allBoards().find((b) => bundleGroups(b, [], [], []).some((p) => p.connectionIds.length > 0))!
    const rows = connectionRows(board, emptyLayer(board.id))
    const pair = bundleGroups(board, [], [], []).find((p) => p.connectionIds.length > 0)!
    const inPair = filterConnections(rows, { query: '', mode: 'all' }, { a: pair.a, b: pair.b })
    const none = filterConnections(rows, { query: 'zzzz-no-such-word', mode: 'all' }, { a: pair.a, b: pair.b })
    const word = filterConnections(rows, { query: inPair[0]!.label, mode: 'all' }, { a: pair.a, b: pair.b })
    expect(none).toEqual([])
    expect(word.length).toBeGreaterThan(0)
    expect(word.length).toBeLessThanOrEqual(inPair.length)
  })
})
