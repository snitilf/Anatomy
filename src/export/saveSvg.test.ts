import { describe, expect, it } from 'vitest'
import { cssColor, svgFileName } from './saveSvg'

describe('cssColor', () => {
  it('reads the colors a browser gives for a computed style', () => {
    expect(cssColor('rgb(41, 41, 41)')).toBe('#292929')
    expect(cssColor('rgba(26, 27, 35, 0.6)')).toBe('rgba(26, 27, 35, 0.6)')
    expect(cssColor('rgb(26 27 35 / 0.5)')).toBe('rgba(26, 27, 35, 0.5)')
    expect(cssColor('color(srgb 0.1 0.2 0.3 / 0.6)')).toBe('rgba(26, 51, 77, 0.6)')
    expect(cssColor('color(srgb 1 1 1)')).toBe('#ffffff')
  })

  it('refuses anything it cannot read, so no foreign text can reach the file', () => {
    expect(() => cssColor('url(https://evil.example/x)')).toThrow()
    expect(() => cssColor('')).toThrow()
  })
})

describe('svgFileName', () => {
  it('names the file after the board title', () => {
    expect(svgFileName({ title: 'How a refund is approved', id: 'refund' })).toBe('how-a-refund-is-approved.svg')
    expect(svgFileName({ title: 'Ünïcode / slash: "q"?', id: 'x' })).toBe('unicode-slash-q.svg')
  })

  it('uses the board id when the title has no letters or digits', () => {
    expect(svgFileName({ title: '???', id: 'refund-flow' })).toBe('refund-flow.svg')
  })
})
