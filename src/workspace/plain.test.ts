import { describe, expect, it } from 'vitest'
import { plain, plainPath } from './plain'

describe('a folder name as the page shows it', () => {
  it('stays as it is when it has nothing to hide', () => {
    expect(plain('shop')).toBe('shop')
    expect(plain('my shop (2) – ünï 店')).toBe('my shop (2) – ünï 店')
  })

  it('loses the control characters, the line separators and the marks that change the direction of text', () => {
    expect(plain('sh\u202eop')).toBe('shop')
    expect(plain('a\u202ab\u202cc\u2066d\u2069e\u200ef\u200fg')).toBe('abcdefg')
    expect(plain('sh\u0000o\u001bp\u007f\u0085\u2028\u2029\ufeff')).toBe('shop')
    expect(plain('line\nbreak\tand tab')).toBe('linebreakand tab')
    expect(plain('sh\u061cop')).toBe('shop')
  })

  it('names a folder whose whole name is hidden', () => {
    expect(plain('\u202e\u202c')).toBe('Unnamed folder')
    expect(plain('')).toBe('Unnamed folder')
  })

  it('takes a path the same way, and leaves it empty when all of it is hidden', () => {
    expect(plainPath('/code/sh\u202eop')).toBe('/code/shop')
    expect(plainPath('\u202e')).toBe('')
  })
})
