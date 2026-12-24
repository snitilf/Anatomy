import { expect, it } from 'vitest'
import { leftOutLine } from './summary'

it('says what the drawings that a send leaves out need', () => {
  expect(leftOutLine(1)).toBe('1 drawing needs a note.')
  expect(leftOutLine(2)).toBe('2 drawings need a note.')
})
