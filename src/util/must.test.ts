import { describe, expect, it } from 'vitest'
import { must } from './must.ts'

describe('must', () => {
  it('gives back a value that is there, including the ones that are falsy', () => {
    expect(must(0)).toBe(0)
    expect(must('')).toBe('')
    expect(must(false)).toBe(false)
    const list = [1, 2, 3]
    expect(must(list[1])).toBe(2)
  })

  it('throws with the name of what was expected when the value is missing', () => {
    expect(() => must(undefined, 'the first part')).toThrow('Expected the first part, but there is none.')
    expect(() => must(null)).toThrow(/Expected a value/)
    expect(() => must([][0])).toThrow()
  })
})
