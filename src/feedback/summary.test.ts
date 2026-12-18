import { describe, expect, it } from 'vitest'
import { leftOutLine, SKIP_REASON_TEXT } from './summary'

describe('leftOutLine', () => {
  it('names the reason for one mark', () => {
    expect(leftOutLine(['touches-nothing'])).toBe('1 item left out. It has no note and touches nothing.')
  })

  it('gives one sentence for several marks', () => {
    expect(leftOutLine(['touches-nothing', 'touches-nothing'])).toBe('2 items left out. They say nothing your agent can use.')
  })

  it('has a hover text for the reason', () => {
    expect(SKIP_REASON_TEXT['touches-nothing']).toBe('It has no note and touches nothing.')
  })
})
