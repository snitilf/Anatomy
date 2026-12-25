import { describe, expect, it } from 'vitest'
import { refundBoard } from '../test/testBoards'
import { markName } from './markWords'
import type { ArrowEnd, Mark } from './model'

const board = refundBoard()
const AT = '2026-11-14T00:00:00.000Z'
const box = { x: 0, y: 0, width: 10, height: 10 }

describe('the words of a mark in a list', () => {
  it('names a mark by what drew it, as the map does', () => {
    const marks: Mark[] = [
      { id: 'mark-aaaaaa', createdAt: AT, kind: 'stroke', points: [{ x: 0, y: 0 }] },
      { id: 'mark-cccccc', createdAt: AT, kind: 'ellipse', ...box },
    ]
    expect(marks.map((m) => markName(m, board))).toEqual(['Drawing', 'Circle'])
  })

  it('names an arrow by what it joins, and by what it has when an end is free', () => {
    const on = (type: 'component' | 'group', id: string) => ({ x: 0, y: 0, on: { type, id, at: { x: 0.5, y: 0.5 } } })
    const free = { x: 0, y: 0 }
    const [part, other] = [board.components[0]!, board.components[1]!]
    const group = board.groups[0]!
    const name = (from: ArrowEnd, to: ArrowEnd, was?: typeof board) => markName({ id: 'mark-eeeeee', createdAt: AT, kind: 'arrow', from, to }, board, was)
    expect(name(on('component', part.id), on('component', other.id))).toBe(`${part.label} to ${other.label}`)
    expect(name(on('component', part.id), on('group', group.id))).toBe(`${part.label} to ${group.label}`)
    expect(name(on('component', part.id), free)).toBe(`Arrow from ${part.label}`)
    expect(name(free, on('component', other.id))).toBe(`Arrow to ${other.label}`)
    expect(name(free, free)).toBe('Arrow')
    // A part that left the board keeps the name it had.
    const was = { ...board, components: [{ ...part, id: 'gone', label: 'Old part' }] }
    expect(name(on('component', 'gone'), on('component', other.id), was)).toBe(`Old part to ${other.label}`)
  })
})
