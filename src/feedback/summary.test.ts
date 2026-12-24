import { describe, expect, it } from 'vitest'
import { leftOutLine, SKIP_REASON_TEXT } from './summary'

describe('leftOutLine', () => {
  it('names the reason for one mark', () => {
    expect(leftOutLine(1)).toBe('1 left out. No note, and touches nothing.')
  })

  it('gives one sentence for several marks', () => {
    expect(leftOutLine(2)).toBe('2 left out. No note, and touches nothing.')
  })

  it('has a hover text for the reason', () => {
    expect(SKIP_REASON_TEXT['touches-nothing']).toBe('No note, and touches nothing.')
  })
})
