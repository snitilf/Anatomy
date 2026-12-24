import { describe, expect, it } from 'vitest'
import { drawMs } from './drawTiming'

describe('drawMs', () => {
  it('gives a short line 240 ms', () => {
    expect(drawMs(0, true)).toBe(240)
  })
  it('grows with the length on screen', () => {
    expect(drawMs(200, true)).toBe(250)
    expect(drawMs(600, true)).toBe(390)
  })
  it('stops at 520 ms for a long line', () => {
    expect(drawMs(2000, true)).toBe(520)
  })

  it('gives every line 240 ms when the map did not glide first', () => {
    expect(drawMs(200, false)).toBe(240)
    expect(drawMs(2000, false)).toBe(240)
  })
})
