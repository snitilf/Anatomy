import { describe, expect, it } from 'vitest'
import { refundBoard } from '../layer/testBoards'
import { connectionRows, flowRows } from './flowRows'

describe('the flow block', () => {
  it('lists connections first, then the board inputs and outputs', () => {
    const board = refundBoard()
    const rows = flowRows(board, 'manager-approval')
    const incoming = board.relationships.filter((r) => r.to === 'manager-approval')
    const approval = board.components.find((c) => c.id === 'manager-approval')!
    expect(rows.in.map((r) => r.what)).toEqual([...incoming.map((r) => r.label), ...approval.inputs])
    expect(rows.in[0]).toMatchObject({ part: incoming[0]!.from, select: { type: 'relationship', id: incoming[0]!.id } })
    expect(rows.in.at(-1)).not.toHaveProperty('select')
  })

  it('drops a plain input or output that a connection on the same side already names', () => {
    const board = refundBoard()
    const incoming = board.relationships.find((r) => r.to === 'manager-approval')!
    const approval = board.components.find((c) => c.id === 'manager-approval')!
    approval.inputs = [` ${incoming.label.toUpperCase()} `, 'something only listed']
    const rows = flowRows(board, 'manager-approval')
    const whats = rows.in.map((r) => r.what)
    expect(whats.filter((w) => w.trim().toLowerCase() === incoming.label.toLowerCase())).toHaveLength(1)
    expect(whats).toContain('something only listed')
  })

  it('returns incoming and outgoing connections as one list, incoming first, each with its direction', () => {
    const board = refundBoard()
    const rows = connectionRows(board, 'manager-approval')
    const split = rows.findIndex((r) => r.side === 'out')
    expect(split).toBeGreaterThan(0)
    expect(rows.slice(0, split).every((r) => r.side === 'in')).toBe(true)
    expect(rows.slice(split).every((r) => r.side === 'out')).toBe(true)
    // Plain inputs and outputs with no part at the other end stay out of the connection list.
    expect(rows.every((r) => typeof r.part === 'string')).toBe(true)
  })
})
