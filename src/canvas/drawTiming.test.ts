import { describe, expect, it } from 'vitest'
import { drawMs } from './drawTiming'

describe('drawMs', () => {
  it('gives a short line 240 ms', () => {
    expect(drawMs(0)).toBe(240)
  })
  it('grows with the length on screen', () => {
    expect(drawMs(200)).toBe(250)
    expect(drawMs(600)).toBe(390)
  })
  it('stops at 520 ms for a long line', () => {
    expect(drawMs(2000)).toBe(520)
  })
})
