import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MapDrawing } from './MapDrawing'
import type { PackedOutline } from './outline'

/** An outline of the given size, with one card. */
const outline = (width: number, height: number): PackedOutline => [width, height, 1, 0, 0, [], 60, 20, [8, 8], '']

const viewOf = (width: number, height: number) =>
  render(<MapDrawing outline={outline(width, height)} />)
    .container.querySelector('svg')
    ?.getAttribute('viewBox')

describe('MapDrawing', () => {
  it('draws a map of one part in the middle of the least picture, and does not blow it up', () => {
    expect(viewOf(76, 36)).toBe('-62 -44.5 200 125')
  })

  it('draws a map that is larger than that from its own corner, to its own size', () => {
    expect(viewOf(300, 192)).toBe('0 0 300 192')
  })

  it('widens only the side that is short', () => {
    expect(viewOf(320, 36)).toBe('0 -44.5 320 125')
  })

  it('rounds each corner of a line, at most to the middle of its shorter side', () => {
    const drawn = (line: string) =>
      render(<MapDrawing outline={[280, 170, 1, 0, 0, [], 60, 20, [8, 8], line]} />)
        .container.querySelector('[data-outline-lines]')
        ?.getAttribute('d')
    expect(drawn('M0 0H40V30')).toBe('M0 0L35 0Q40 0 40 5L40 30')
    expect(drawn('M0 0H40V4')).toBe('M0 0L35 0Q40 0 40 2L40 4')
    expect(drawn('M0 0H40')).toBe('M0 0L40 0')
  })

  it('draws the cards over the lines, and draws no lines for a map that has none', () => {
    const shapes = (line: string) =>
      [...render(<MapDrawing outline={[280, 170, 1, 0, 0, [], 60, 20, [8, 8], line]} />).container.querySelectorAll('path')].map((path) =>
        path.getAttributeNames().find((name) => name.startsWith('data-')),
      )
    expect(shapes('M0 0H40')).toEqual(['data-outline-lines', 'data-outline-cards', 'data-outline-bars'])
    expect(shapes('')).toEqual(['data-outline-cards', 'data-outline-bars'])
  })
})
