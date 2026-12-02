import { describe, expect, it } from 'vitest'
import { leftOutLine, SKIP_REASON_TEXT } from './summary'

describe('leftOutLine', () => {
  it('names the reason for one mark', () => {
    expect(leftOutLine(['touches-nothing'])).toBe('1 item left out. It has no note and touches nothing.')
    expect(leftOutLine(['no-text'])).toBe('1 item left out. It has no text and no note.')
  })

  it('gives one sentence for several marks', () => {
    expect(leftOutLine(['touches-nothing', 'no-text'])).toBe('2 items left out. They say nothing your agent can use.')
  })

  it('has a hover text for each reason, none for a gone connection', () => {
    expect(SKIP_REASON_TEXT['points-at-nothing']).toBe('It has no note and points at nothing.')
    expect(SKIP_REASON_TEXT['connection-gone']).toBe('')
  })
})
