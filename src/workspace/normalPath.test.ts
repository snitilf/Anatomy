import { describe, expect, it } from 'vitest'
import { normalPath } from './normalPath'

describe('a path with one spelling', () => {
  it.each([
    ['/a/b/', '/a/b'],
    ['/a/b//', '/a/b'],
    ['/a/b', '/a/b'],
    ['/', '/'],
    ['//', '/'],
    ['', ''],
    ['/a/b /', '/a/b '],
  ])('trims %j to %j', (path, trimmed) => {
    expect(normalPath(path)).toBe(trimmed)
  })

  it('keeps a backslash at the end of a path that is not a Windows path, where it is part of a name', () => {
    expect(normalPath('/a/b\\')).toBe('/a/b\\')
    expect(normalPath('/a/b\\/')).toBe('/a/b\\')
    expect(normalPath('/a/b/\\')).toBe('/a/b/\\')
    expect(normalPath('\\')).toBe('\\')
  })

  it('trims both separators of a Windows path, by a drive or by a server', () => {
    expect(normalPath('C:\\work\\shop\\')).toBe('C:\\work\\shop')
    expect(normalPath('C:/work/shop/')).toBe('C:/work/shop')
    expect(normalPath('C:\\')).toBe('C:\\')
    expect(normalPath('C:\\\\')).toBe('C:\\')
    expect(normalPath('\\\\server\\share\\')).toBe('\\\\server\\share')
  })
})
