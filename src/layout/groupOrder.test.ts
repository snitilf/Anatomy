import { describe, expect, it } from 'vitest'
import type { Board } from '../board/schema'
import { parsedBoard } from '../test/boards'
import { autoLayout } from './autoLayout'

const size = () => ({ width: 240, height: 112 })

/** A chain of three cards in each group. `order` is the order the groups come in the file; `joins` link the groups. */
function board(order: string[], joins: [string, string][]): Board {
  const parts = (g: string) =>
    [1, 2, 3].map((n) => ({ id: `${g}${n}`, label: `${g} ${n}`, summary: 's', group: g, source: { kind: 'agent-explanation' as const } }))
  const link = (from: string, to: string, i: number) => ({ id: `r${i}`, from, to, label: 'passes', source: { kind: 'agent-explanation' as const } })
  const chains = order.flatMap((g, i) => [link(`${g}1`, `${g}2`, i * 2), link(`${g}2`, `${g}3`, i * 2 + 1)])
  const between = joins.map(([a, b], i) => link(`${a}3`, `${b}1`, 100 + i))
  return parsedBoard({ groups: order.map((id) => ({ id, label: id })), components: order.flatMap(parts), relationships: [...chains, ...between] })
}

/** The groups in reading order: top to bottom, and left to right along a row. */
function reading(b: Board): string[] {
  const at = autoLayout(b, size)
  const corner = (g: string) => {
    const spots = b.components.filter((c) => c.group === g).map((c) => at[c.id] as { x: number; y: number })
    return { g, x: Math.min(...spots.map((p) => p.x)), y: Math.min(...spots.map((p) => p.y)) }
  }
  return b.groups
    .map((g) => corner(g.id))
    .sort((p, q) => p.y - q.y || p.x - q.x)
    .map((p) => p.g)
}

describe('the order of the groups on the map', () => {
  const line: [string, string][] = [
    ['a', 'b'],
    ['b', 'c'],
  ]

  it('follows the connections between groups, not the order of the file', () => {
    const inOrder = autoLayout(board(['a', 'b', 'c'], line), size)
    expect(reading(board(['a', 'b', 'c'], line))).toEqual(['a', 'b', 'c'])
    for (const order of [
      ['c', 'b', 'a'],
      ['b', 'c', 'a'],
      ['c', 'a', 'b'],
    ]) {
      expect(reading(board(order, line))).toEqual(['a', 'b', 'c'])
      expect(autoLayout(board(order, line), size)).toEqual(inOrder)
    }
  })

  it('follows the file for groups in a loop, where the connections give no start', () => {
    const ring: [string, string][] = [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'a'],
    ]
    for (const order of [
      ['a', 'b', 'c'],
      ['b', 'c', 'a'],
      ['c', 'a', 'b'],
    ])
      expect(reading(board(order, ring))).toEqual(order)
  })
})
