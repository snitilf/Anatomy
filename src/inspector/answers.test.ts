import { describe, expect, it } from 'vitest'
import { groupTarget } from '../notes/targets'
import { refundBoard } from '../test/testBoards'
import { pickedTarget, targetItems } from './answers'

describe('the things a note can be attached to', () => {
  const board = refundBoard()
  const box = board.groups[0]!

  it('lists each box that has parts, and picking one gives a note on it', () => {
    const withEmpty = { ...board, groups: [...board.groups, { id: 'spare', label: 'Spare' }] }
    const boxes = targetItems(withEmpty).filter((i) => i.group === 'Groups')
    expect(boxes.map((i) => i.label)).toEqual(board.groups.map((g) => g.label))
    expect(pickedTarget(board, boxes[0]!.value)).toEqual(groupTarget(board, box.id))
  })
})
