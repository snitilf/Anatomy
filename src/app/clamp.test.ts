import { describe, expect, it } from 'vitest'
import { isGoalClamped } from './clamp'

describe('isGoalClamped', () => {
  it('shows no Show more unless at least a full line is hidden', () => {
    expect(isGoalClamped(88, 88, 22)).toBe(false)
    expect(isGoalClamped(90, 88, 22)).toBe(false)
    expect(isGoalClamped(99, 88, 22)).toBe(false)
    expect(isGoalClamped(110, 88, 22)).toBe(true)
    expect(isGoalClamped(132, 88, 22)).toBe(true)
    expect(isGoalClamped(110, 88, 0)).toBe(false)
  })
})
