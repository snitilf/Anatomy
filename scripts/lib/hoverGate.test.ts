import { describe, expect, it } from 'vitest'
import { hoverGate } from './hoverGate.ts'

const gate = (selector: string) => {
  const rule = { selector }
  hoverGate.Once({ walkRules: (each) => each(rule) })
  return rule.selector
}

describe('the gate of hover and press', () => {
  it('holds every hover while things move under a still pointer', () => {
    expect(gate('.a:hover .b, .c:not(:hover)')).toBe('.a:hover:where(:root:not([data-still]) *) .b, .c:not(:hover:where(:root:not([data-still]) *))')
  })

  it('lets a press show for the focus alone and for Enter, and never holds it back', () => {
    expect(gate(".a:active:is(:hover, :where([data-input='key']) :focus-visible)::before")).toBe(
      ".a:is(:active:is(:hover, :where([data-input='key']) :focus), [data-entered])::before",
    )
  })

  it('leaves a scrollbar and every other rule alone', () => {
    expect(gate('::-webkit-scrollbar-thumb:hover')).toBe('::-webkit-scrollbar-thumb:hover')
    expect(gate('.a:focus-visible')).toBe('.a:focus-visible')
  })
})
