import { describe, expect, it } from 'vitest'
import { GROUP_HUES, hueOf, litInk } from './hue'

describe('hueOf', () => {
  it('takes four hues in turn and starts again at the fifth group', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(hueOf)).toEqual([1, 2, 3, 4, 1, 2, 3])
    expect(GROUP_HUES).toBe(4)
  })
})

describe('litInk', () => {
  it('is the line step of the hue, and the text color with no group', () => {
    expect(litInk(2)).toBe('var(--group-line-2)')
    expect(litInk(undefined)).toBe('var(--fg)')
  })
})
